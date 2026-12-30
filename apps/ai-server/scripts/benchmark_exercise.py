"""STEP 10 운동 동작 분석 벤치마크(실측).

  python scripts/benchmark_exercise.py [--repeat 20] [--warmup 3] [--out ../../docs/assets/step10/benchmark-exercise.json]

- 입력: 합성 팔꿈치 굽힘 반복 좌표(코사인 프로파일, σ=1px 결정적 흔들림, 10 FPS = STEP 08 기록 FPS)를
  STEP 08 배치 형식 gzip chunk(30프레임)로 만든 것. 실제 사람·MediaPipe 좌표가 아니다.
- 프레임 수: 100 / 300 / 1000 / 6000(= 서버 최대 프레임 수, 10 FPS × 600초).
- 단계: gzip 해제+파싱 / 관절 각도(NumPy 벡터화 vs Python 루프 — 결과 동일성 먼저 확인) / 엔진 전체(단계별 시간은 엔진 stageTimingsMs 중앙값).
- DTW: 길이 50/100/300/600(= maxSequenceLength), 반대각선 벡터화 vs 순수 Python 이중 루프(결과 동일성 먼저 확인).
- 메모리: tracemalloc peak(파이썬 할당 기준 — NumPy 버퍼 포함, 프로세스 RSS 아님).
- 측정값을 그대로 기록한다(개선율을 만들어 내지 않음). Queue·E2E 시간은 CI 파이프라인 E2E에서 따로 기록한다.
"""

from __future__ import annotations

import argparse
import json
import platform
import statistics
import sys
import time
import tracemalloc
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.analysis.exercise.dtw import accumulated_cost, accumulated_cost_loop, band_mask, cost_matrix, dtw  # noqa: E402
from app.analysis.exercise.engine import analyze_exercise_motion  # noqa: E402
from app.analysis.exercise.joint_angles import loop_interior_angle, v_interior_angle  # noqa: E402
from app.analysis.posture.config import DEFAULT_CONFIG  # noqa: E402
from app.preprocessing.coordinate_transform import normalized_to_cartesian  # noqa: E402
from app.preprocessing.landmark_reader import gunzip_limited, parse_batches  # noqa: E402
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput  # noqa: E402
from tests.exercise_fixtures import exercise_input, fake_refs, motion_frames, rep_profile  # noqa: E402
from tests.posture_fixtures import gz_chunks  # noqa: E402

EX = "ELBOW_FLEXION_EXTENSION"
FPS = 10.0


def timed(fn, repeat: int, warmup: int) -> dict[str, float]:  # type: ignore[no-untyped-def]
    for _ in range(warmup):
        fn()
    xs = []
    for _ in range(repeat):
        t0 = time.perf_counter()
        fn()
        xs.append((time.perf_counter() - t0) * 1000)
    s = sorted(xs)
    return {
        "mean_ms": round(statistics.fmean(xs), 4),
        "median_ms": round(statistics.median(xs), 4),
        "p95_ms": round(s[max(0, int(np.ceil(0.95 * len(s))) - 1)], 4),
        "max_ms": round(s[-1], 4),
    }


def peak_kib(fn) -> float:  # type: ignore[no-untyped-def]
    tracemalloc.start()
    fn()
    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    return round(peak / 1024, 1)


def bench_frames(n: int, repeat: int, warmup: int) -> dict[str, Any]:
    prof = rep_profile(10, 120)
    frames = motion_frames(EX, "LEFT", prof, n=n, fps=FPS, noise_px=1.0, seed=5)
    chunks = gz_chunks(frames)
    lim = DEFAULT_CONFIG.max_chunk_uncompressed_bytes

    def parse():  # type: ignore[no-untyped-def]
        return parse_batches([(s, gunzip_limited(b, lim)) for s, b in chunks], DEFAULT_CONFIG.max_frames)

    fa = parse()
    inp = ExerciseMotionAnalysisInput.model_validate(exercise_input(EX, "LEFT", fake_refs(len(chunks))))
    cart = normalized_to_cartesian(fa.normalized[..., :2], fa.frame_width, fa.frame_height)
    a, b, c = cart[:, 11], cart[:, 13], cart[:, 15]
    min_len = 0.02 * np.minimum(fa.frame_width, fa.frame_height)
    vec, _ = v_interior_angle(a, b, c, min_len)
    loop = loop_interior_angle(a, b, c, min_len)
    np.testing.assert_allclose(vec, loop, rtol=0, atol=1e-9, equal_nan=True)  # 정확성 먼저

    stage_samples: dict[str, list[float]] = {}
    last: dict[str, Any] = {}

    def run_engine() -> None:
        out = analyze_exercise_motion(fa, inp, input_artifact_hash="0" * 64)
        last["out"] = out
        for k, v in out["stageTimingsMs"].items():
            stage_samples.setdefault(k, []).append(v)

    engine_t = timed(run_engine, repeat, warmup)
    out = last["out"]
    vec_t = timed(lambda: v_interior_angle(a, b, c, min_len), repeat, warmup)
    loop_t = timed(lambda: loop_interior_angle(a, b, c, min_len), max(3, repeat // 4), 1)
    return {
        "frames": n,
        "duration_s": round(n / FPS, 1),
        "compressed_bytes": sum(len(x) for _, x in chunks),
        "repetitions_counted": out["repetitionSummary"]["repetitionCount"],
        "quality_status": out["qualityStatus"],
        "decompress_parse": timed(parse, repeat, warmup),
        "joint_angle_numpy_vectorized": vec_t,
        "joint_angle_python_loop": loop_t,
        "joint_angle_loop_over_vectorized_median": round(loop_t["median_ms"] / vec_t["median_ms"], 1),
        "vectorized_equals_loop": True,
        "engine_total": engine_t,
        "engine_stage_median_ms": {k: round(statistics.median(v), 4) for k, v in stage_samples.items()},
        "engine_throughput_frames_per_s": round(n / (engine_t["median_ms"] / 1000), 1),
        "engine_peak_memory_kib": peak_kib(lambda: analyze_exercise_motion(fa, inp, input_artifact_hash="0" * 64)),
    }


def bench_dtw(length: int, repeat: int, warmup: int) -> dict[str, Any]:
    rng = np.random.default_rng(length)
    t = np.linspace(0, np.pi, length)
    ref = 10 + 110 * np.sin(t) ** 2
    obs = 10 + 105 * np.sin(np.linspace(0, np.pi, int(length * 0.9))) ** 2 + rng.normal(0, 1.0, int(length * 0.9))
    allowed = band_mask(ref.size, obs.size, 0.25)
    cost = cost_matrix(ref, obs, 90.0)
    dv = accumulated_cost(cost, allowed)
    dl = accumulated_cost_loop(cost, allowed)
    np.testing.assert_allclose(dv, dl, rtol=0, atol=1e-9)  # 정확성 먼저
    vec_t = timed(lambda: dtw(ref, obs, feature_scale=90.0, window_ratio=0.25, max_length=600), repeat, warmup)
    loop_t = timed(
        lambda: dtw(ref, obs, feature_scale=90.0, window_ratio=0.25, max_length=600, vectorized=False),
        max(3, repeat // 4),
        1,
    )
    return {
        "reference_length": int(ref.size),
        "observed_length": int(obs.size),
        "band_cells": int(allowed.sum()),
        "dtw_vectorized": vec_t,
        "dtw_python_loop": loop_t,
        "loop_over_vectorized_median": round(loop_t["median_ms"] / vec_t["median_ms"], 1),
        "vectorized_equals_loop": True,
        "peak_memory_kib": peak_kib(lambda: dtw(ref, obs, feature_scale=90.0, window_ratio=0.25, max_length=600)),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repeat", type=int, default=20)
    ap.add_argument("--warmup", type=int, default=3)
    ap.add_argument("--out", default=str(ROOT.parents[1] / "docs" / "assets" / "step10" / "benchmark-exercise.json"))
    args = ap.parse_args()
    rows = []
    for n in (100, 300, 1000, DEFAULT_CONFIG.max_frames):
        r = bench_frames(n, args.repeat, args.warmup)
        rows.append(r)
        print(
            f"{n:>5} frames  engine median {r['engine_total']['median_ms']:.2f} ms  "
            f"angle vec {r['joint_angle_numpy_vectorized']['median_ms']:.3f} / loop {r['joint_angle_python_loop']['median_ms']:.2f} ms  "
            f"peak {r['engine_peak_memory_kib']} KiB  reps {r['repetitions_counted']}"
        )
    dtw_rows = []
    for length in (50, 100, 300, 600):
        r = bench_dtw(length, args.repeat, args.warmup)
        dtw_rows.append(r)
        print(
            f"DTW {r['reference_length']}x{r['observed_length']}  vec {r['dtw_vectorized']['median_ms']:.2f} ms  "
            f"loop {r['dtw_python_loop']['median_ms']:.2f} ms  peak {r['peak_memory_kib']} KiB"
        )
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "note": "실측(같은 PC 상대 비교). 합성 팔꿈치 반복 좌표(10 FPS). MediaPipe 추론·Queue·네트워크 시간 미포함.",
        "environment": {
            "python": platform.python_version(),
            "numpy": np.__version__,
            "platform": platform.platform(),
            "processor": platform.processor(),
            "repeat": args.repeat,
            "warmup": args.warmup,
            "loop_repeat": max(3, args.repeat // 4),
        },
        "frames": rows,
        "dtw": dtw_rows,
    }
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"-> {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
