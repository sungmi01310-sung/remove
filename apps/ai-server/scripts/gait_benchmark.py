"""STEP 12 보행 엔진 성능 벤치마크(측정한 값만 기록).

  python scripts/gait_benchmark.py --out ../../docs/assets/step12/benchmark-gait.json [--repeats 30]

입력: Synthetic Landmark Sequence 30 FPS(프레임 수 100·300·1000·최대 지원 세션=좌표 상한 6000 프레임).
      긴 세션은 10초 측면 보행 Pass를 1초 기록 공백으로 이어 붙인다(화면 안 유지, 구간 분리 경로 포함).
측정: chunk SHA-256 검증, gzip 해제+JSON 파싱, 엔진 단계별 시간(engine.stageTimingsMs), 필터·Autocorrelation·FFT·Peak 검출
      마이크로 벤치마크, 전체 처리 시간 median·p95, tracemalloc Python 할당 peak.
RustFS 다운로드·API End-to-End 지연은 실제 인프라가 필요하므로 CI 파이프라인 E2E(gait-pipeline-timings 아티팩트)에서 측정한다.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import platform
import sys
import time
import tracemalloc
from pathlib import Path

import numpy as np
import scipy

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scipy.signal import find_peaks  # noqa: E402

from app.analysis.gait.engine import GaitRequest, analyze_gait  # noqa: E402
from app.analysis.gait.periodicity import autocorr_period, fft_period  # noqa: E402
from app.analysis.gait.registry import DEFAULT_CONFIG as CFG  # noqa: E402
from app.analysis.gait.signals import smooth_runs  # noqa: E402
from app.analysis.gait.synthetic import SyntheticGaitConfig, generate, to_landmark_batches  # noqa: E402
from app.analysis.posture.config import DEFAULT_CONFIG as LIMITS  # noqa: E402
from app.preprocessing.landmark_reader import parse_batches  # noqa: E402

POSE = {"name": "synthetic", "variant": "FULL", "version": "-", "checksum": "0" * 64, "sdk_version": "-"}
REQ = GaitRequest(
    "0de30000-0000-7000-8000-00000000be00",
    "LEFT_SIDE",
    "IMAGE_LEFT_TO_RIGHT",
    "OVERGROUND",
    False,
    "SYNTHETIC_TEST",
    "1.0",
    "1.0",
    POSE,
)


def stats(xs: list[float]) -> dict[str, float]:
    a = np.asarray(xs)
    return {"medianMs": round(float(np.median(a)), 3), "p95Ms": round(float(np.percentile(a, 95)), 3)}


def bench(frames_n: int, repeats: int) -> dict[str, object]:
    pass_frames = 300
    base = generate(SyntheticGaitConfig(duration_s=10.0, fps=30.0, fps_jitter=0.0))
    g = base
    if frames_n > pass_frames:
        from app.preprocessing.landmark_reader import FrameArrays

        reps = int(np.ceil(frames_n / pass_frames))
        f = base.frames
        k = min(pass_frames, f.count)
        span = float(f.relative_time_ms[k - 1]) + 1000.0  # 1초 기록 공백 → FRAME_GAP 구간 분리
        cat = lambda arr: np.concatenate([arr[:k]] * reps)[:frames_n]  # noqa: E731
        t = np.concatenate([f.relative_time_ms[:k] + i * span for i in range(reps)])[:frames_n]
        g = type(base)(
            frames=FrameArrays(
                relative_time_ms=t,
                frame_index=np.arange(frames_n, dtype=np.int64),
                segment_index=np.zeros(frames_n, dtype=np.int64),
                sequence_number=np.ones(frames_n, dtype=np.int64),
                frame_width=cat(f.frame_width),
                frame_height=cat(f.frame_height),
                detected=cat(f.detected),
                normalized=cat(f.normalized),
                world=cat(f.world),
                visibility_provided=True,
            ),
            truth=[],
            config=base.config,
        )
    else:
        f = base.frames
        g.frames.relative_time_ms = f.relative_time_ms
        from app.preprocessing.landmark_reader import FrameArrays

        g = type(base)(
            frames=FrameArrays(
                relative_time_ms=f.relative_time_ms[:frames_n],
                frame_index=f.frame_index[:frames_n],
                segment_index=f.segment_index[:frames_n],
                sequence_number=f.sequence_number[:frames_n],
                frame_width=f.frame_width[:frames_n],
                frame_height=f.frame_height[:frames_n],
                detected=f.detected[:frames_n],
                normalized=f.normalized[:frames_n],
                world=f.world[:frames_n],
                visibility_provided=True,
            ),
            truth=[],
            config=base.config,
        )
    batches = [gzip.compress(b, mtime=0) for b in to_landmark_batches(g, 90)]
    digests = [hashlib.sha256(b).hexdigest() for b in batches]
    sha_t: list[float] = []
    parse_t: list[float] = []
    total_t: list[float] = []
    stage_lists: dict[str, list[float]] = {}
    peak_alloc = 0
    result = None
    for k in range(repeats):
        t0 = time.perf_counter()
        assert all(hashlib.sha256(b).hexdigest() == d for b, d in zip(batches, digests, strict=True))
        t1 = time.perf_counter()
        frames = parse_batches([(i + 1, gzip.decompress(b)) for i, b in enumerate(batches)], LIMITS.max_frames)
        t2 = time.perf_counter()
        if k == 0:
            tracemalloc.start()
        result = analyze_gait(frames, REQ, input_artifact_hash="0" * 64)
        if k == 0:
            peak_alloc = tracemalloc.get_traced_memory()[1]
            tracemalloc.stop()
            continue  # 첫 실행(tracemalloc 오버헤드·워밍업)은 시간 통계에서 제외
        t3 = time.perf_counter()
        sha_t.append((t1 - t0) * 1000)
        parse_t.append((t2 - t1) * 1000)
        total_t.append((t3 - t0) * 1000)
        for name, v in result["stageTimingsMs"].items():
            stage_lists.setdefault(name, []).append(float(v))
    assert result is not None
    stage = {k: stats(v) for k, v in stage_lists.items() if k != "parseMs"}
    # 마이크로 벤치마크(한 발 뒤꿈치 격자 Signal)
    grid = result["timeSeries"]["grids"][0]
    x = np.array([np.nan if v is None else v for v in grid["leftHeelRaw"]])
    t = grid["startMs"] + np.arange(x.size) * grid["intervalMs"]
    micro: dict[str, list[float]] = {"smoothing": [], "autocorrelation": [], "fft": [], "peakDetection": []}
    for _ in range(repeats):
        a = time.perf_counter()
        y, _ = smooth_runs(t, x, CFG.smoothing())
        b = time.perf_counter()
        autocorr_period(y, CFG.resample_interval_ms, CFG)
        c = time.perf_counter()
        fft_period(y, CFG.resample_interval_ms, CFG)
        d = time.perf_counter()
        fin = np.where(np.isfinite(y), y, 0.0)
        find_peaks(fin, distance=25, prominence=CFG.min_peak_prominence)
        e = time.perf_counter()
        micro["smoothing"].append((b - a) * 1000)
        micro["autocorrelation"].append((c - b) * 1000)
        micro["fft"].append((d - c) * 1000)
        micro["peakDetection"].append((e - d) * 1000)
    return {
        "frames": int(frames.count),
        "gridSamplesLeftHeelSegment0": int(x.size),
        "qualityStatus": result["qualityStatus"],
        "acceptedEvents": result["eventSummary"]["acceptedCount"],
        "checksumVerification": stats(sha_t),
        "gunzipJsonParse": stats(parse_t),
        "engineStages": stage,
        "microSignal": {k: stats(v) for k, v in micro.items()},
        "totalChecksumParseEngine": stats(total_t),
        "pythonPeakAllocMiB": round(peak_alloc / 2**20, 2),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--repeats", type=int, default=30)
    a = ap.parse_args()
    sizes = [100, 300, 1000, LIMITS.max_frames]
    rows = []
    for n in sizes:
        reps = a.repeats if n <= 1000 else max(5, a.repeats // 6)
        row = bench(n, reps)
        row["repeats"] = reps - 1
        rows.append(row)
        print(n, row["totalChecksumParseEngine"], row["qualityStatus"], row["pythonPeakAllocMiB"], "MiB")
    out = {
        "dataType": "SYNTHETIC_LANDMARK_SEQUENCE_30FPS",
        "environment": {
            "platform": platform.platform(),
            "processor": platform.processor(),
            "python": platform.python_version(),
            "numpy": np.__version__,
            "scipy": scipy.__version__,
        },
        "maxSupportedFrames": LIMITS.max_frames,
        "note": "RustFS 다운로드·API End-to-End는 CI 파이프라인 E2E에서 측정(gait-pipeline-timings). tracemalloc은 Python 할당만.",
        "results": rows,
    }
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
