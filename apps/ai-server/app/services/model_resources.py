"""모델 메모리 관리(STEP 20). 이 프로세스에 올리는 Whisper·임베딩·리랭커·운동 분류 모델의 로드와 해제를 맡는다.

- 상태: NOT_INSTALLED, INSTALLED(파일만 있음), LOADING, READY, FAILED, UNLOADED(올렸다가 내림)
- 같은 모델을 동시에 요청해도 로드는 한 번만 한다(나머지는 그 결과를 기다린다).
- 사용 중인 모델은 내리지 않는다(lease가 살아 있는 동안 보호).
- 메모리 상한이 있으면 로드 전에 오래 안 쓴 모델부터 내린다.
  그래도 모자라면 로드하지 않고 503(재시도 가능)으로 거절한다.
- Ollama의 LLM은 다른 프로세스가 관리하므로(keep_alive) 여기에 넣지 않는다.
"""

from __future__ import annotations

import gc
import logging
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Literal

logger = logging.getLogger("app.models")
State = Literal["NOT_INSTALLED", "INSTALLED", "LOADING", "READY", "FAILED", "UNLOADED"]


class ModelCapacityExceeded(Exception):
    """메모리 상한 때문에 지금은 올릴 수 없음(다른 모델이 사용 중). 재시도 가능."""


@dataclass
class _Entry:
    key: str
    kind: str
    estimate: int  # 로드 전 어림값(모델 파일 크기). 로드 후에는 실제 늘어난 상주 메모리로 바꾼다
    installed: Callable[[], bool]
    load: Callable[[], Any]
    unload: Callable[[], None]
    state: State = "INSTALLED"
    in_use: int = 0
    last_used: float = 0.0
    loads: int = 0
    unloads: int = 0
    load_ms: float | None = None
    bytes: int = 0
    error: str | None = None
    ready: threading.Condition = field(default_factory=threading.Condition)


@dataclass(frozen=True)
class Lease:
    model: Any
    loaded_now: bool


def _process_bytes() -> int:
    try:
        import psutil
    except ImportError:
        return 0
    info = psutil.Process().memory_info()
    # Windows는 메모리가 모자라면 rss를 줄여 보고하므로 확보한 양(private)을 쓴다. Linux에는 rss만 있다
    return int(getattr(info, "private", info.rss))


class ModelResourceManager:
    def __init__(
        self,
        budget_bytes: int = 0,
        idle_seconds: float = 0,
        on_event: Callable[[str, str, float], None] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._budget = budget_bytes  # 0 = 상한 없음
        self._idle = idle_seconds  # 0 = 자동으로 내리지 않음
        self._on_event = on_event or (lambda *_: None)
        self._clock = clock
        self._entries: dict[str, _Entry] = {}
        self._lock = threading.RLock()  # 항목 표와 메모리 계산
        self._load_lock = (
            threading.Lock()
        )  # 서로 다른 모델도 한 번에 하나씩 올린다(메모리 측정과 상한 계산이 섞이지 않게)

    def register(
        self,
        key: str,
        kind: str,
        *,
        estimate_bytes: int,
        installed: Callable[[], bool],
        load: Callable[[], Any],
        unload: Callable[[], None],
    ) -> None:
        with self._lock:
            if key not in self._entries:
                self._entries[key] = _Entry(key, kind, estimate_bytes, installed, load, unload)

    @contextmanager
    def lease(self, key: str) -> Iterator[Lease]:
        """모델을 쓰는 동안 잡아 둔다. 필요하면 로드한다."""
        e = self._entries[key]
        with self._lock:
            e.in_use += 1  # 먼저 올려 두어야 로드 직후 다른 로드가 이 모델을 내리지 않는다
        try:
            loaded_now = self._ensure(e)
            yield Lease(e.model, loaded_now)  # type: ignore[attr-defined]
        finally:
            with self._lock:
                e.in_use -= 1
                e.last_used = self._clock()

    def _ensure(self, e: _Entry) -> bool:
        with e.ready:
            while e.state == "LOADING":
                e.ready.wait()
            if e.state == "READY":
                return False
            e.state = "LOADING"
        try:
            with self._load_lock:
                self._make_room(e)
                before, t0 = _process_bytes(), time.perf_counter()
                model = e.load()
                took = time.perf_counter() - t0
                with self._lock:
                    e.model = model  # type: ignore[attr-defined]
                    e.bytes = max(_process_bytes() - before, e.estimate)
                    e.load_ms, e.error = round(took * 1000, 1), None
                    e.loads += 1
                    e.last_used = self._clock()
        except BaseException as exc:
            with e.ready:
                e.state = "UNLOADED" if isinstance(exc, ModelCapacityExceeded) else "FAILED"
                e.error = getattr(exc, "code", None) or type(exc).__name__
                e.ready.notify_all()
            self._on_event("rejected" if isinstance(exc, ModelCapacityExceeded) else "failed", e.key, 0)
            raise
        with e.ready:
            e.state = "READY"
            e.ready.notify_all()
        self._on_event("loaded", e.key, took)
        self._trim(e)
        return True

    def _used(self) -> int:
        return sum(x.bytes for x in self._entries.values() if x.state == "READY")

    def _make_room(self, e: _Entry) -> None:
        if not self._budget:
            return
        need = e.bytes or e.estimate
        with self._lock:
            while self._used() + need > self._budget:
                idle = [x for x in self._entries.values() if x.state == "READY" and not x.in_use]
                victim = min(idle, key=lambda x: x.last_used, default=None)
                if victim is None:
                    raise ModelCapacityExceeded(e.key)
                self._unload(victim, "budget")

    def _trim(self, keep: _Entry) -> None:
        """첫 적재는 파일 크기로 어림하므로 상한을 넘을 수 있다. 잰 값으로 다시 확인해 안 쓰는 모델을 내린다."""
        if not self._budget:
            return
        with self._lock:
            while self._used() > self._budget:
                idle = [x for x in self._entries.values() if x.state == "READY" and not x.in_use and x is not keep]
                victim = min(idle, key=lambda x: x.last_used, default=None)
                if victim is None:
                    self._on_event("over_budget", keep.key, 0)
                    logger.warning("model_over_budget", extra={"event": "MODEL_OVER_BUDGET", "modelId": keep.key})
                    return
                self._unload(victim, "budget")

    def _unload(self, e: _Entry, reason: str) -> bool:
        """self._lock을 잡은 상태에서 부른다. 사용 중이면 내리지 않는다."""
        with e.ready:
            if e.state != "READY" or e.in_use:
                return False
            e.unload()
            e.model = None  # type: ignore[attr-defined]
            e.state = "UNLOADED"
            e.unloads += 1
        gc.collect()
        self._on_event("unloaded_" + reason, e.key, 0)
        logger.info("model_unloaded", extra={"event": "MODEL_UNLOADED", "modelId": e.key, "reason": reason})
        return True

    def unload(self, key: str) -> bool:
        with self._lock:
            return self._unload(self._entries[key], "manual")

    def sweep(self) -> list[str]:
        """오래 쓰지 않은 모델을 내린다(주기 실행)."""
        if not self._idle:
            return []
        with self._lock:
            now = self._clock()
            old = [x for x in self._entries.values() if x.state == "READY" and now - x.last_used >= self._idle]
            return [x.key for x in old if self._unload(x, "idle")]

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            now = self._clock()
            models = []
            for e in self._entries.values():
                state: State = e.state
                if state in ("INSTALLED", "FAILED", "UNLOADED") and not e.installed():
                    state = "NOT_INSTALLED"
                models.append(
                    {
                        "modelId": e.key,
                        "kind": e.kind,
                        "state": state,
                        "inUse": e.in_use,
                        "loadCount": e.loads,
                        "unloadCount": e.unloads,
                        "loadMs": e.load_ms,
                        "residentBytes": e.bytes if state == "READY" else None,
                        "idleSeconds": round(now - e.last_used, 1) if state == "READY" and not e.in_use else None,
                        "errorCode": e.error,
                    }
                )
            return {
                "budgetBytes": self._budget or None,
                "idleUnloadSeconds": self._idle or None,
                "usedBytes": self._used(),
                "models": models,
            }
