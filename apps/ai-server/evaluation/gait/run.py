"""보행 이벤트 평가 — 합성 좌표(실제 사람 보행 정확도가 아니다).

  python -m evaluation.gait.run

실행 전에 정한 규칙:
- 허용 오차 25·50·75·100·150 ms를 모두 보고한다(넓은 값 하나만 고르지 않는다). 같은 쪽·같은 종류끼리 일대일 매칭.
- REFERENCE(seed 2000~2039)는 STEP 12에서 이미 본 세트라 참고용이다. 새 판단은 FRESH(4000~4039)·FRESH_STRESS(5000~5029)로 한다.
- 시각 보정값(고정 offset)은 DEV(1000~1019)의 중앙 편향으로만 정하고 FRESH에 한 번 적용한다.
  실제 보행으로 확인할 수 없으므로 서비스 설정에는 넣지 않는다(합성 생성기의 특성일 수 있다).
"""

from __future__ import annotations

import time
from dataclasses import replace
from typing import Any

import numpy as np

from app.analysis.gait.engine import ALGORITHM_VERSION, analyze_gait
from app.analysis.gait.evaluation import aggregate_evaluations, evaluate_recording
from app.analysis.gait.event_detection import METHODS
from app.analysis.gait.registry import DEFAULT_CONFIG
from app.analysis.gait.synthetic import generate
from evaluation.common.result import EvalResult, canonical_hash
from evaluation.common.stats import latency_summary
from scripts.gait_evaluate import EDGE_EXCLUDE_MS, filter_comparison, recording_config, request

TOLERANCES = (25.0, 50.0, 75.0, 100.0, 150.0)
SETS = {
    "DEV": (range(1000, 1020), False),
    "REFERENCE_STEP12": (range(2000, 2040), False),
    "FRESH": (range(4000, 4040), False),
    "FRESH_STRESS": (range(5000, 5030), True),
}
KINDS = ("INITIAL_CONTACT_PROXY", "FOOT_OFF_PROXY")


def analyze(seeds: range, stress: bool, method: str) -> tuple[list[tuple], list[float]]:
    rows, ms = [], []
    for s in seeds:
        cfg = recording_config(s, stress)
        g = generate(cfg)
        t0 = time.perf_counter()
        r = analyze_gait(g.frames, request(cfg), input_artifact_hash="0" * 64, method=method, include_time_series=False)
        ms.append((time.perf_counter() - t0) * 1000)
        t = g.frames.relative_time_ms
        win = (float(t[0]) + EDGE_EXCLUDE_MS, float(t[-1]) - EDGE_EXCLUDE_MS)
        rows.append((r, [{**e, "eventType": e["eventType"] + "_PROXY"} for e in g.truth], win, cfg.fps))
    return rows, ms


def score(rows: list[tuple], tol: float, offset: dict[str, float] | None = None) -> dict[str, Any]:
    evals = []
    for r, truth, win, _ in rows:
        if offset:
            r = {
                **r,
                "events": [
                    {**e, "timestampMs": e["timestampMs"] - offset[e["eventType"]]} for e in r.get("events", [])
                ],
            }
        evals.append(evaluate_recording(r, truth, tol, window=win))
    a = aggregate_evaluations(evals)
    a.pop("processingTimeMsMedian")
    a["byType"] = {}
    for k in KINDS:
        tp, fp, fn = (
            sum(e["bySideType"][f"{k}:{s}"][c] for e in evals for s in ("LEFT", "RIGHT")) for c in ("tp", "fp", "fn")
        )
        a["byType"][k] = {"tp": tp, "fp": fp, "fn": fn, "f1": 2 * tp / (2 * tp + fp + fn) if tp + fp + fn else None}
    return a


def main() -> None:
    cfg_hash = DEFAULT_CONFIG.config_hash()
    limits = [
        "합성 좌표 생성기 정답이며 사람이 표시한 보행 이벤트가 아니다",
        "실제 사람 보행 정확도는 측정하지 않았다(사용 허가된 데이터 없음)",
    ]
    offset: dict[str, float] = {}
    for name, (seeds, stress) in SETS.items():
        metrics: dict[str, Any] = {}
        lat = None
        for method in METHODS:
            rows, ms = analyze(seeds, stress, method)
            metrics[method] = {f"tol{int(t)}": score(rows, t) for t in TOLERANCES}
            if method != "D_FULL":
                continue
            lat = latency_summary(ms)
            if name == "DEV":
                d = metrics[method]["tol150"]
                offset = {
                    KINDS[0]: d["initialContactSignedBiasMsMedian"],
                    KINDS[1]: d["footOffSignedBiasMsMedian"],
                }
            else:
                metrics["D_FULL_OFFSET_FROM_DEV"] = {f"tol{int(t)}": score(rows, t, offset) for t in TOLERANCES}
            fps = {}
            for lo, hi in ((0, 16), (16, 26), (26, 99)):
                sub = [x for x in rows if lo <= x[3] < hi]
                if sub:
                    fps[f"fps{lo}to{hi}"] = {
                        "recordings": len(sub),
                        "tol50": score(sub, 50.0),
                        "tol150": score(sub, 150.0),
                    }
            metrics["byFps"] = fps
        res = EvalResult(
            "gait",
            f"events-{name.lower()}",
            {
                "datasetId": "synthetic-gait-generator",
                "version": "step12-generator",
                "hash": canonical_hash({"seeds": list(seeds), "stress": stress}),
                "split": name,
                "dataType": "SYNTHETIC",
            },
            {
                "tolerancesMs": TOLERANCES,
                "edgeExcludeMs": EDGE_EXCLUDE_MS,
                "engineConfigHash": cfg_hash,
                "offsetMs": offset,
            },
            metrics,
            len(seeds),
            algorithm_version=ALGORITHM_VERSION,
            seed=seeds[0],
            latency=lat,
            limitations=limits,
        )
        print(res.write().name)
        for m, v in metrics.items():
            if m != "byFps":
                print(
                    f"  {m:26s}",
                    *(f"{k}={x['events']['f1']:.3f}" for k, x in v.items()),
                    "IC bias",
                    v["tol150"]["initialContactSignedBiasMsMedian"],
                    "FO bias",
                    v["tol150"]["footOffSignedBiasMsMedian"],
                )

    # 평활 방법별 접지 시각 이동(같은 Peak 규칙) — DEV만 사용, 설정 선택용
    rows = {
        r["filter"]: {k: v for k, v in r.items() if k not in ("filter", "note")}
        for r in filter_comparison(list(SETS["DEV"][0]))
    }
    EvalResult(
        "gait",
        "filter-timing-dev",
        {
            "datasetId": "synthetic-gait-generator",
            "version": "step12-generator",
            "hash": canonical_hash({"seeds": list(SETS["DEV"][0]), "stress": False}),
            "split": "DEV",
            "dataType": "SYNTHETIC",
        },
        {"engineConfigHash": cfg_hash, "smoothing": replace(DEFAULT_CONFIG).to_snapshot()},
        rows,
        20,
        algorithm_version=ALGORITHM_VERSION,
        limitations=limits,
    ).write()
    for k, v in rows.items():
        print(" ", k, {a: round(b, 2) if isinstance(b, float) else b for a, b in v.items()}, np.nan if not v else "")


if __name__ == "__main__":
    main()
