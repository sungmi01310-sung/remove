"""모델 메모리 관리(STEP 20): 동시 로드 1회, 사용 중 보호, 상한, 유휴 해제, 실패 후 재시도."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any

import pytest

from app.services.model_resources import ModelCapacityExceeded, ModelResourceManager

MB = 1024 * 1024


class Fake:
    def __init__(self, delay: float = 0, fail: int = 0) -> None:
        self.loads = 0
        self.unloads = 0
        self.delay = delay
        self.fail = fail

    def load(self) -> object:
        self.loads += 1
        time.sleep(self.delay)
        if self.loads <= self.fail:
            raise OSError("disk")
        return object()

    def unload(self) -> None:
        self.unloads += 1


def manager(budget_mb: int = 0, idle: float = 0, clock: Callable[[], float] = time.monotonic) -> ModelResourceManager:
    return ModelResourceManager(budget_mb * MB, idle, clock=clock)


def add(m: ModelResourceManager, key: str, f: Fake, mb: int = 100, installed: bool = True) -> None:
    m.register(key, "TEST", estimate_bytes=mb * MB, installed=lambda: installed, load=f.load, unload=f.unload)


def state(m: ModelResourceManager, key: str) -> dict[str, Any]:
    return next(x for x in m.snapshot()["models"] if x["modelId"] == key)


def test_concurrent_requests_load_once() -> None:
    m, f = manager(), Fake(delay=0.05)
    add(m, "a", f)
    fresh: list[bool] = []

    def use() -> None:
        with m.lease("a") as lease:
            fresh.append(lease.loaded_now)

    ts = [threading.Thread(target=use) for _ in range(8)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert f.loads == 1
    assert fresh.count(True) == 1 and len(fresh) == 8
    assert state(m, "a")["state"] == "READY" and state(m, "a")["inUse"] == 0


def test_model_in_use_is_never_unloaded() -> None:
    now = [0.0]
    m, f = manager(idle=10, clock=lambda: now[0]), Fake()
    add(m, "a", f)
    with m.lease("a"):
        now[0] = 1000
        assert m.sweep() == []
        assert m.unload("a") is False
        assert f.unloads == 0
    assert m.sweep() == []  # 방금 반납했으므로 아직 유휴가 아니다
    now[0] = 1010
    assert m.sweep() == ["a"]
    assert state(m, "a")["state"] == "UNLOADED" and f.unloads == 1


def test_reload_after_unload() -> None:
    m, f = manager(), Fake()
    add(m, "a", f)
    with m.lease("a"):
        pass
    assert m.unload("a")
    with m.lease("a") as lease:
        assert lease.loaded_now and lease.model is not None
    assert f.loads == 2


def test_budget_evicts_least_recently_used_idle_model() -> None:
    now = [0.0]
    m = manager(budget_mb=250, clock=lambda: now[0])
    fs = {k: Fake() for k in "abc"}
    for k, f in fs.items():
        add(m, k, f)
    for k in "aba":  # b가 가장 오래됨
        now[0] += 1
        with m.lease(k):
            pass
    with m.lease("c"):
        pass
    assert [fs[k].unloads for k in "abc"] == [0, 1, 0]
    assert m.snapshot()["usedBytes"] <= 250 * MB


def test_budget_rejects_when_everything_is_in_use() -> None:
    m, a, b = manager(budget_mb=150), Fake(), Fake()
    add(m, "a", a)
    add(m, "b", b)
    with m.lease("a"):
        with pytest.raises(ModelCapacityExceeded), m.lease("b"):
            pass
        assert b.loads == 0 and a.unloads == 0
    with m.lease("b"):  # a를 다 쓴 뒤에는 자리를 만들 수 있다
        assert a.unloads == 1


def test_failed_load_is_reported_and_can_be_retried() -> None:
    m, f = manager(), Fake(fail=1)
    add(m, "a", f)
    with pytest.raises(OSError), m.lease("a"):
        pass
    assert state(m, "a") | {"state": "FAILED", "errorCode": "OSError", "inUse": 0} == state(m, "a")
    with m.lease("a"):
        pass
    assert state(m, "a")["state"] == "READY" and state(m, "a")["errorCode"] is None


def test_missing_files_are_reported_as_not_installed() -> None:
    m = manager()
    add(m, "a", Fake(), installed=False)
    assert state(m, "a")["state"] == "NOT_INSTALLED"


def test_budget_is_checked_again_with_the_measured_size(monkeypatch: pytest.MonkeyPatch) -> None:
    """파일은 100MB인데 실제로 300MB를 쓰는 모델을 올리면, 올린 뒤에 안 쓰는 모델을 내린다."""
    used = [0]
    monkeypatch.setattr("app.services.model_resources._process_bytes", lambda: used[0])
    m = manager(budget_mb=350)
    small, big = Fake(), Fake()

    def load_big() -> object:
        used[0] += 300 * MB
        return big.load()

    add(m, "small", small)
    m.register("big", "TEST", estimate_bytes=100 * MB, installed=lambda: True, load=load_big, unload=big.unload)
    with m.lease("small"):
        pass
    with m.lease("big"):
        assert state(m, "small")["state"] == "UNLOADED"
        assert state(m, "big")["state"] == "READY"
    with m.lease("small") as again:  # 이제 big의 실제 크기를 알기 때문에 먼저 내린다
        assert again.loaded_now
    assert state(m, "big")["state"] == "UNLOADED"
