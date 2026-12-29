"""STEP 09 자세 분석 알고리즘 벤치마크(실측).

  python scripts/benchmark_posture.py [--repeat 50] [--out ../../docs/assets/step09/16-performance-benchmark.json]

- 입력: 합성 정적 자세 좌표(결정적 난수 흔들림 σ=1.5px, 10 FPS)를 STEP 08 배치 형식 gzip chunk(30프레임)로 만든 것.
- 단계별 시간: gzip 해제+JSON 파싱 / 관절·시간 전처리 / 프레임 Metric(NumPy 벡터화 vs Python 루프) / 통계 집계 / 엔진 전체.
- 벡터화와 루프 구현의 결과가 같은지(값·사유) 먼저 확인한 뒤 시간을 잰다. 측정한 값을 그대로 기록한다(개선율을 만들지 않음).
- Queue 대기·End-to-End 시간은 CI 실제 파이프라인 E2E(posture-pipeline-timings.json)에서 따로 기록한다.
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

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.analysis.posture.analyzer import AnalysisMeta, _metric_result, analyze  # noqa: E402
from app.analysis.posture.config import DEFAULT_CONFIG  # noqa: E402
from app.analysis.posture.frame_analyzer import compute_frame_metrics, compute_frame_metrics_loop  # noqa: E402
from app.core.config import Settings  # noqa: E402
from app.engines.posture_analysis import PostureAnalysisEngine, PostureJob  # noqa: E402
from app.preprocessing.frame_validation import landmark_usability  # noqa: E402
from app.preprocessing.landmark_reader import gunzip_limited, parse_batches  # noqa: E402
from app.preprocessing.temporal_quality import temporal_report  # noqa: E402
from app.schemas.posture import PostureAnalysisInput  # noqa: E402
from tests.integration.test_posture_engine import chunk_refs, posture_input  # noqa: E402
from tests.posture_fixtures import BASE_FRONT, gz_chunks, static_session  # noqa: E402

META = AnalysisMeta(
    "00000000-0000-4000-8000-000000000001",
    "FRONT",
    "UNKNOWN",
    True,
    "1.0",
    "SYNTHETIC_TEST",
    "mediapipe-pose-landmarker",
    "FULL",
    "float16/1",
    "a" * 64,
    "1.0",
    "b" * 64,
)


def timed(fn, repeat: int) -> dict[str, float]:  # type: ignore[no-untyped-def]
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


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repeat", type=int, default=50)
    ap.add_argument(
        "--out", default=str(ROOT.parents[1] / "docs" / "assets" / "step09" / "16-performance-benchmark.json")
    )
    args = ap.parse_args()
    cfg = DEFAULT_CONFIG
    pts = dict(BASE_FRONT)
    pts[11], pts[12] = (760, -180), (560, -200)
    rows = []
    for n in (30, 50, 100, 300):
        frames = static_session(pts, n=n, jitter=1.5)
        chunks = gz_chunks(frames)
        raw = [(s, gunzip_limited(b, cfg.max_chunk_uncompressed_bytes)) for s, b in chunks]
        fa = parse_batches(raw, cfg.max_frames)
        usab = landmark_usability(fa, cfg)
        temp = temporal_report(fa, cfg)
        vec = compute_frame_metrics(fa, usab, "FRONT", None, cfg)
        loop = compute_frame_metrics_loop(fa, usab, "FRONT", None, cfg)
        for a, b in zip(vec, loop, strict=True):  # 정확성 먼저
            assert a.reasons == b.reasons
            np.testing.assert_allclose(a.values, b.values, rtol=1e-12, atol=1e-12, equal_nan=True)
        refs, _ = chunk_refs(chunks)
        job = PostureJob(PostureAnalysisInput.model_validate(posture_input(refs)), chunks)
        engine = PostureAnalysisEngine(Settings())
        tracemalloc.start()
        engine.run(job, None)
        _, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        engine_t = timed(lambda job=job, engine=engine: engine.run(job, None), args.repeat)
        rows.append(
            {
                "frames": n,
                "compressed_bytes": sum(len(b) for _, b in chunks),
                "decompress_parse": timed(
                    lambda chunks=chunks: parse_batches(
                        [(s, gunzip_limited(b, cfg.max_chunk_uncompressed_bytes)) for s, b in chunks], cfg.max_frames
                    ),
                    args.repeat,
                ),
                "preprocess_validation_temporal": timed(
                    lambda fa=fa: (landmark_usability(fa, cfg), temporal_report(fa, cfg)), args.repeat
                ),
                "frame_metrics_numpy_vectorized": timed(
                    lambda fa=fa, usab=usab: compute_frame_metrics(fa, usab, "FRONT", None, cfg), args.repeat
                ),
                "frame_metrics_python_loop": timed(
                    lambda fa=fa, usab=usab: compute_frame_metrics_loop(fa, usab, "FRONT", None, cfg), args.repeat
                ),
                "aggregation_statistics": timed(
                    lambda vec=vec, temp=temp: [_metric_result(s, temp.in_window, cfg) for s in vec], args.repeat
                ),
                "analyze_total": timed(lambda fa=fa: analyze(fa, META, cfg), args.repeat),
                "engine_run_total": engine_t,
                "engine_throughput_frames_per_s": round(n / (engine_t["median_ms"] / 1000), 1),
                "engine_peak_memory_kib": round(peak / 1024, 1),
                "vectorized_equals_loop": True,
            }
        )
        print(
            f"{n:>4} frames  engine median {engine_t['median_ms']:.3f} ms  vec {rows[-1]['frame_metrics_numpy_vectorized']['median_ms']:.3f} ms  loop {rows[-1]['frame_metrics_python_loop']['median_ms']:.3f} ms"
        )
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        json.dumps(
            {
                "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
                "note": "실측(같은 PC 상대 비교). 합성 정적 자세 좌표. MediaPipe 추론 시간은 포함하지 않음(STEP 08 별도). 프레임 Metric 단계는 정면 7개 Metric 기준.",
                "environment": {
                    "python": platform.python_version(),
                    "numpy": np.__version__,
                    "platform": platform.platform(),
                    "processor": platform.processor(),
                    "repeat": args.repeat,
                },
                "results": rows,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"-> {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
