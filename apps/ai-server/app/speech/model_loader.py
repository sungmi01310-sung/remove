"""Whisper 모델 로더 — 요청마다 다시 받거나 다시 로드하지 않는다(Lazy Loading + 프로세스 캐시).

- 로드 전 레지스트리 체크섬 검증, 실패 시 SttModelUnavailable(랜덤·다른 모델로 대체하지 않음)
- device: cpu(기본, compute_type int8). cuda는 실제 장치가 있을 때만 허용(없으면 MODEL_DEVICE_UNAVAILABLE)
- cpu_threads로 CPU 사용을 제한해 기존 Geometry·MediaPipe 엔진과 경쟁을 줄인다
- local_files_only: 추론 중 네트워크(Hugging Face Hub) 접근을 하지 않는다
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.speech.exceptions import SttModelUnavailable
from app.speech.model_registry import SttModelSpec, load_manifest, verify_model_files


@dataclass
class LoadedModel:
    spec: SttModelSpec
    model: Any
    device: str
    compute_type: str
    cpu_threads: int
    load_ms: float
    runtime_version: str


_cache: dict[tuple[str, str, str, int], LoadedModel] = {}
_lock = threading.Lock()


def runtime_versions() -> dict[str, str]:
    import ctranslate2
    import faster_whisper

    return {"fasterWhisper": faster_whisper.__version__, "ctranslate2": ctranslate2.__version__}


def get_model(
    model_id: str, models_dir: Path, device: str = "cpu", compute_type: str = "int8", cpu_threads: int = 2
) -> tuple[LoadedModel, bool]:
    """(모델, 이번 호출에서 새로 로드했는지)."""
    specs = load_manifest()
    spec = specs.get(model_id)
    if spec is None:
        raise SttModelUnavailable("MODEL_NOT_REGISTERED", model_id)
    key = (model_id, device, compute_type, cpu_threads)
    with _lock:
        hit = _cache.get(key)
        if hit is not None:
            return hit, False
        path = verify_model_files(spec, models_dir)
        try:
            import ctranslate2
            from faster_whisper import WhisperModel
        except Exception as exc:  # noqa: BLE001 - 런타임 미설치는 모델 사용 불가
            raise SttModelUnavailable("STT_RUNTIME_UNAVAILABLE", type(exc).__name__) from exc
        if device == "cuda" and ctranslate2.get_cuda_device_count() < 1:
            raise SttModelUnavailable("MODEL_DEVICE_UNAVAILABLE", "cuda")
        t0 = time.perf_counter()
        try:
            model = WhisperModel(
                str(path), device=device, compute_type=compute_type, cpu_threads=cpu_threads, local_files_only=True
            )
        except Exception as exc:  # noqa: BLE001
            raise SttModelUnavailable("MODEL_LOAD_FAILED", type(exc).__name__) from exc
        loaded = LoadedModel(
            spec,
            model,
            device,
            compute_type,
            cpu_threads,
            (time.perf_counter() - t0) * 1000,
            runtime_versions()["ctranslate2"],
        )
        _cache[key] = loaded
        return loaded, True


def drop_model(model_id: str) -> None:
    """이 모델을 캐시에서 뺀다. 참조가 사라지면 CTranslate2가 가중치 메모리를 돌려준다."""
    with _lock:
        for key in [k for k in _cache if k[0] == model_id]:
            del _cache[key]


def clear_cache() -> None:
    with _lock:
        _cache.clear()
