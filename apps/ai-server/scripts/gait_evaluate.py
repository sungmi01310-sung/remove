"""STEP 12 보행 알고리즘 평가 — Synthetic Landmark Sequence(실제 사람 데이터 아님).

  python scripts/gait_evaluate.py --out ../../docs/assets/step12/evaluation
  (그림: scripts/gait_plots.py)

사전에 고정한 평가 규칙(실행 전 결정, 결과를 보고 바꾸지 않음):
- 엔진 설정: registry.DEFAULT_CONFIG(algorithmConfigHash 기록). 이 평가 세트로 임계값을 조정하지 않는다.
- 개발 세트(seed 1000~1019)와 평가 세트(seed 2000~2039)를 분리한다. 개발 세트 결과는 참고용으로 따로 기록한다.
- 매칭 허용 오차 150 ms, 같은 Side·Event Type 일대일 매칭.
- 녹화 시작·끝 500 ms 안의 정답 이벤트는 평가에서 제외(필터 경계 — 모든 방법에 같은 규칙).
- 분석 불가 세션도 평가 수에 포함(Coverage 함께 보고).
정답은 생성기의 실제 접지·이탈 시각(SYNTHETIC_GENERATOR_TRUTH)이며 사람이 영상을 보고 작성한 Ground Truth가 아니다.
"""

from __future__ import annotations

import argparse
import json
import platform
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scipy.signal import find_peaks  # noqa: E402

from app.analysis.exercise.time_series import validate_timestamps  # noqa: E402
from app.analysis.gait.engine import GaitRequest, analyze_gait  # noqa: E402
from app.analysis.gait.evaluation import aggregate_evaluations, evaluate_recording  # noqa: E402
from app.analysis.gait.event_detection import METHODS  # noqa: E402
from app.analysis.gait.landmarks import extract_gait_frames  # noqa: E402
from app.analysis.gait.registry import DEFAULT_CONFIG  # noqa: E402
from app.analysis.gait.signals import build_grid_signal, filter_runs  # noqa: E402
from app.analysis.gait.synthetic import SyntheticGaitConfig, generate  # noqa: E402

TOLERANCE_MS = 150.0
EDGE_EXCLUDE_MS = 500.0
POSE = {"name": "synthetic", "variant": "FULL", "version": "synthetic", "checksum": "0" * 64, "sdk_version": "n/a"}


def recording_config(seed: int, stress: bool = False) -> SyntheticGaitConfig:
    """stress=True: 강한 노이즈·Spike·낮은 FPS·긴 결측·가림(사전 정의한 어려운 조건)."""
    rng = np.random.default_rng(seed)
    direction = "IMAGE_LEFT_TO_RIGHT" if rng.random() < 0.5 else "IMAGE_RIGHT_TO_LEFT"
    view = "LEFT_SIDE" if direction == "IMAGE_RIGHT_TO_LEFT" else "RIGHT_SIDE"
    occl = rng.random() < (0.5 if stress else 0.2)
    miss = rng.random() < (0.6 if stress else 0.2)
    o_start = float(rng.uniform(1500, 5000))
    m_start = float(rng.uniform(1500, 5500))
    return SyntheticGaitConfig(
        seed=seed,
        duration_s=8.0,
        fps=float(rng.choice([12.5, 15.0] if stress else [15.0, 24.0, 30.0])),
        fps_jitter=0.08,
        frame_drop_rate=float(rng.uniform(0, 0.02)),
        direction=direction,
        capture_view=view,
        stride_period_s=float(rng.uniform(0.95, 1.3)),
        stride_jitter=float(rng.uniform(0, 0.08)),
        left_step_fraction=float(rng.uniform(0.46, 0.54)),
        stance_fraction=float(rng.uniform(0.58, 0.64)),
        stride_length_ratio=float(rng.uniform(1.7, 2.2)),
        start_phase=float(rng.uniform(0, 1)),
        noise_px=float(rng.uniform(3.0, 6.0) if stress else rng.uniform(0.5, 3.0)),
        spike_rate=(0.015 if stress else 0.005) if rng.random() < (0.6 if stress else 0.2) else 0.0,
        missing_spans_ms=((m_start, m_start + float(rng.uniform(150, 700))),) if miss else (),
        occlude_side=("LEFT" if rng.random() < 0.5 else "RIGHT") if occl else None,
        occlude_spans_ms=((o_start, o_start + 1500.0),) if occl else (),
        far_side_visibility=float(rng.uniform(0.6, 0.9)),
    )


def request(cfg: SyntheticGaitConfig) -> GaitRequest:
    return GaitRequest(
        f"0de30000-0000-7000-8000-{cfg.seed:012d}",
        cfg.capture_view,
        cfg.direction,
        "OVERGROUND",
        False,
        "SYNTHETIC_TEST",
        "1.0",
        "1.0",
        POSE,
    )


def run_set(seeds: list[int], method: str, stress: bool = False) -> dict[str, Any]:
    evals, times, rejected = [], [], 0
    for s in seeds:
        cfg = recording_config(s, stress)
        g = generate(cfg)
        t0 = time.perf_counter()
        r = analyze_gait(g.frames, request(cfg), input_artifact_hash="0" * 64, method=method, include_time_series=False)
        times.append((time.perf_counter() - t0) * 1000.0)
        t = g.frames.relative_time_ms
        win = (float(t[0]) + EDGE_EXCLUDE_MS, float(t[-1]) - EDGE_EXCLUDE_MS)
        truth = [{"eventType": e["eventType"] + "_PROXY", "side": e["side"], "tMs": e["tMs"]} for e in g.truth]
        ev = evaluate_recording(r, truth, TOLERANCE_MS, window=win)
        ev["seed"] = s
        evals.append(ev)
        rejected += r["eventSummary"]["rejectedCount"]
    agg = aggregate_evaluations(evals, times)
    agg["rejectedEventCount"] = rejected
    agg["processingTimeMsP95"] = float(np.percentile(times, 95))
    return {"method": method, "aggregate": agg, "recordings": evals}


def filter_comparison(seeds: list[int]) -> list[dict[str, Any]]:
    """Heel Signal에 필터 종류별 같은 Peak 검출(최소 간격·Prominence 고정) → 정답 IC 대비 시각 이동·False Peak·누락."""
    cfg = DEFAULT_CONFIG
    out = []
    for method in ("RAW", "MEDIAN", "EMA", "SAVITZKY_GOLAY", "BUTTERWORTH"):
        errs: list[float] = []
        fp = fn = tp = 0
        for s in seeds:
            sc = recording_config(s)
            g = generate(sc)
            ts = validate_timestamps(g.frames.relative_time_ms)
            gf = extract_gait_frames(g.frames, ts.keep, cfg, 1 if sc.direction == "IMAGE_LEFT_TO_RIGHT" else -1)
            t = gf.t
            lo, hi = float(t[0]) + EDGE_EXCLUDE_MS, float(t[-1]) - EDGE_EXCLUDE_MS
            for side in ("LEFT", "RIGHT"):
                sd = gf.sides[side]
                grid = build_grid_signal(
                    t,
                    sd.heel_rel,
                    sd.heel_valid,
                    max_interp_ms=cfg.max_interpolation_gap_ms,
                    interval_ms=cfg.resample_interval_ms,
                    support_ms=cfg.peak_support_ms,
                    smoothing=cfg.smoothing(),
                )
                y = filter_runs(
                    grid.t, grid.raw, method, cfg.smoothing(), (cfg.butterworth_cutoff_hz, cfg.butterworth_order)
                )
                peaks: list[float] = []
                for a, b in _runs(np.isfinite(y)):
                    idx, _ = find_peaks(
                        y[a:b],
                        distance=int(cfg.min_event_interval_ms / cfg.resample_interval_ms),
                        prominence=cfg.min_peak_prominence,
                    )
                    peaks += [float(grid.t[a + i]) for i in idx]
                peaks = [p for p in peaks if lo <= p <= hi]
                gt = [
                    e["tMs"]
                    for e in g.truth
                    if e["eventType"] == "INITIAL_CONTACT" and e["side"] == side and lo <= e["tMs"] <= hi
                ]
                from app.analysis.gait.evaluation import match_events

                m = match_events(peaks, gt, TOLERANCE_MS)
                tp, fp, fn = tp + m.tp, fp + m.fp, fn + m.fn
                errs += m.errors_ms
        e = np.asarray(errs) if errs else np.empty(0)
        out.append(
            {
                "filter": method,
                "matched": tp,
                "falsePeaks": fp,
                "missingEvents": fn,
                "meanSignedShiftMs": float(e.mean()) if e.size else None,
                "meanAbsoluteErrorMs": float(np.abs(e).mean()) if e.size else None,
                "note": "EMA는 인과 필터(지연) — 오프라인 기본값 아님. BUTTERWORTH는 padlen 미달 run에 Median 대체",
            }
        )
    return out


def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    from app.analysis.gait.signals import finite_runs

    return finite_runs(mask)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    dev = list(range(1000, 1020))
    evaluation = list(range(2000, 2040))
    meta = {
        "dataType": "SYNTHETIC_LANDMARK_SEQUENCE",
        "realHumanParticipants": 0,
        "realRecordings": 0,
        "truthSource": "SYNTHETIC_GENERATOR_TRUTH",
        "developmentSeeds": [dev[0], dev[-1]],
        "evaluationSeeds": [evaluation[0], evaluation[-1]],
        "evaluationRecordingCount": len(evaluation),
        "toleranceMs": TOLERANCE_MS,
        "edgeExcludeMs": EDGE_EXCLUDE_MS,
        "algorithmConfigHash": DEFAULT_CONFIG.config_hash(),
        "environment": {"python": platform.python_version(), "numpy": np.__version__, "platform": platform.platform()},
        "disclaimer": "Synthetic 수학 모델 기반 알고리즘 일관성 검증 — 실제 사람 보행 정확도가 아니다",
    }
    methods = {m: run_set(evaluation, m) for m in METHODS}
    dev_d = run_set(dev, "D_FULL")
    stress_seeds = list(range(3000, 3030))
    stress = {m: run_set(stress_seeds, m, stress=True) for m in METHODS}
    filt = filter_comparison(evaluation[:20])
    summary = {
        **meta,
        "methodComparison": [{"method": m, **v["aggregate"]} for m, v in methods.items()],
        "developmentSetEngineMethod": dev_d["aggregate"],
        "stressSeeds": [stress_seeds[0], stress_seeds[-1]],
        "stressMethodComparison": [{"method": m, **v["aggregate"]} for m, v in stress.items()],
        "filterComparison": filt,
    }
    (a.out / "synthetic-evaluation.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    (a.out / "synthetic-evaluation-recordings-D.json").write_text(
        json.dumps(methods["D_FULL"]["recordings"], indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    for row in summary["methodComparison"] + summary["stressMethodComparison"]:
        ev = row["events"]
        print(
            f"{row['method']:26s} P={ev['precision']:.3f} R={ev['recall']:.3f} F1={ev['f1']:.3f} "
            f"IC|e|={row['initialContactMeanAbsErrorMsMedianOverRecordings']} cov={row['analyzableSessionCoverage']} "
            f"rej={row['rejectedEventCount']} t50={row['processingTimeMsMedian']:.1f}ms"
        )
    for f in filt:
        print(f)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
