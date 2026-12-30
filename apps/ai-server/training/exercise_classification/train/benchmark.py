"""추론 벤치마크(실제 패키지 가중치 + 실제 전처리). CPU만 측정한다(GPU 미사용 환경에서 GPU 수치를 기록하지 않음).

- Cold start: 패키지 검증 + 가중치 로드 + Warm-up(1회)
- 세션 요청: 합성 Recording(20초) → Feature·Sequence(전처리) → Forward → 후처리(판정·집계), p50/p95
- 배치 Forward: batch 1/8/16/32, 처리량(windows/s)
- 구조 비교: LSTM vs 1D CNN(같은 Feature 차원) Forward 시간·파라미터 수·직렬화 크기 — 계산 시간은 가중치 값과 무관하므로
  같은 구성의 새 모델로 측정한다(입력은 고정 seed 난수)
Warm-up·반복 횟수를 결과에 기록한다.
"""

from __future__ import annotations

import io
import json
import platform
import statistics
import time
from pathlib import Path

import numpy as np
import torch

from app.ml.exercise_classification.models import build_model, parameter_count
from app.ml.exercise_classification.package import resolve_model
from app.ml.exercise_classification.predictor import Predictor
from training.exercise_classification.data import synthetic
from training.exercise_classification.data.manifest import finish_recording
from training.exercise_classification.data.recordings import to_frame_arrays

AI_ROOT = Path(__file__).resolve().parents[3]


def _stats(xs: list[float]) -> dict:
    s = sorted(xs)
    return {
        "p50Ms": round(statistics.median(s), 4),
        "p95Ms": round(s[max(0, int(np.ceil(0.95 * len(s))) - 1)], 4),
        "meanMs": round(statistics.fmean(s), 4),
        "maxMs": round(s[-1], 4),
    }


def run_benchmark(model_id: str, repeats: int, warmup: int, out: Path | None) -> dict:
    torch.set_num_threads(2)
    reg = AI_ROOT / "models" / "exercise_classification" / "registry.json"
    t0 = time.perf_counter()
    pkg = resolve_model(reg, model_id, allow_experimental=True)
    verify_ms = (time.perf_counter() - t0) * 1000
    pred = Predictor(pkg, "cpu", threads=2)
    t1 = time.perf_counter()
    lm = pred.load()
    cold_ms = verify_ms + (time.perf_counter() - t1) * 1000

    rng = np.random.default_rng(5)
    prof = synthetic.make_profile("BENCH", rng)
    raw = synthetic.generate_recording(
        rng, prof, "ELBOW_FLEXION_EXTENSION", "ELBOW_FLEXION", "BENCH-1", view="FRONT", duration_s=20.0
    )
    rec = finish_recording(
        raw,
        "BENCH",
        "SYNTHETIC",
        "BENCH",
        ("SYNTHETIC_GENERATOR", synthetic.GENERATOR_VERSION),
        None,
        "SYNTHETIC_GENERATED",
        0,
    )
    frames = to_frame_arrays(rec)
    for _ in range(warmup):
        pred.predict(frames)
    total, prep, fwd, post = [], [], [], []
    for _ in range(repeats):
        s = time.perf_counter()
        r = pred.predict(frames)
        total.append((time.perf_counter() - s) * 1000)
        prep.append(r["timingsMs"]["preprocessing"])
        fwd.append(r["timingsMs"]["forward"])
        post.append(r["timingsMs"]["postprocessing"])
    t = int(pkg.preprocessing["sequence"]["windowSize"])
    f = int(pkg.model_config["inputSize"])
    batch_rows = []
    for b in (1, 8, 16, 32):
        x = np.random.default_rng(b).standard_normal((b, t, f)).astype(np.float32)
        for _ in range(warmup):
            pred.logits(x)
        xs = []
        for _ in range(repeats):
            s = time.perf_counter()
            pred.logits(x)
            xs.append((time.perf_counter() - s) * 1000)
        st = _stats(xs)
        batch_rows.append({"batch": b, **st, "throughputWindowsPerS": round(b / (st["p50Ms"] / 1000), 1)})
    arch_rows = []
    for cfg in (
        {
            "architecture": "LSTM",
            "architectureVersion": "1.0.0",
            "inputSize": f,
            "numClasses": 5,
            "projectionSize": 64,
            "hiddenSize": 64,
            "numLayers": 2,
            "dropout": 0.2,
        },
        {
            "architecture": "CNN1D",
            "architectureVersion": "1.0.0",
            "inputSize": f,
            "numClasses": 5,
            "channels": [64, 128],
            "kernelSize": 5,
            "dropout": 0.2,
        },
    ):
        torch.manual_seed(0)
        m = build_model(cfg).eval()
        buf = io.BytesIO()
        torch.save(m.state_dict(), buf)
        for b in (1, 32):
            x = torch.from_numpy(np.random.default_rng(1).standard_normal((b, t, f)).astype(np.float32))
            with torch.inference_mode():
                for _ in range(warmup):
                    m(x)
                xs = []
                for _ in range(repeats):
                    s = time.perf_counter()
                    m(x)
                    xs.append((time.perf_counter() - s) * 1000)
            arch_rows.append(
                {
                    "architecture": cfg["architecture"],
                    "batch": b,
                    "parameterCount": parameter_count(m),
                    "stateDictBytes": buf.getbuffer().nbytes,
                    **_stats(xs),
                }
            )
    result = {
        "modelId": model_id,
        "device": lm.device,
        "environment": {
            "python": platform.python_version(),
            "torch": torch.__version__,
            "platform": platform.platform(),
            "processor": platform.processor(),
            "torchThreads": torch.get_num_threads(),
        },
        "repeats": repeats,
        "warmup": warmup,
        "coldStartMs": round(cold_ms, 3),
        "modelLoadMs": lm.load_ms,
        "warmupMs": lm.warmup_ms,
        "weightsBytes": (pkg.directory / "weights.pt").stat().st_size,
        "session": {
            "frames": frames.count,
            "durationS": 20.0,
            "windows": len(r["windowPredictions"]),
            "total": _stats(total),
            "preprocessing": _stats(prep),
            "forward": _stats(fwd),
            "postprocessing": _stats(post),
        },
        "batchForward": batch_rows,
        "architectureComparison": arch_rows,
        "gpu": "NOT_MEASURED (CUDA 미사용)",
    }
    if out:
        out.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return result
