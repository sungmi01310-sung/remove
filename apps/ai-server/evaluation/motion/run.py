"""반복 동작 검출·평활 방법 비교 — 합성 각도 신호(실제 사람 동작 정확도가 아니다).

  python -m evaluation.motion.run --split dev     # One Euro 설정과 방법을 고르는 데만 쓴다
  python -m evaluation.motion.run --split test    # 고른 설정으로 한 번

녹화 하나 = 완전 반복·부분 반복·중간 멈춤 반복을 섞은 θ(t) + 좌표 떨림·튐·프레임 누락. 정답은 θ(t)를 만든 시간표다.
- 반복 시작 = 각도가 움직이기 시작한 시각, 끝 = 시작 자세로 돌아온 시각. 엔진은 시작 구간 경계를 넘는 순간을 쓰므로
  시각 차이에는 정의 차이가 들어 있다(결과에 편향으로 따로 보고).
- 검출 일치 = 완전 반복끼리 시간 구간 IoU ≥ 0.5, 일대일.
- 실시간 표시에 쓸 수 있는 방법은 인과(causal) 방법뿐이다: EMA, One Euro. 나머지는 녹화 후 분석용이다.
"""

from __future__ import annotations

import argparse
import json
import math
import time
from concurrent.futures import ProcessPoolExecutor
from typing import Any

import numpy as np

from app.analysis.exercise import engine as E
from app.analysis.exercise.smoothing import SmoothingOutcome, smooth_segment
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput
from evaluation.common.env import AI_ROOT
from evaluation.common.result import EvalResult, canonical_hash
from evaluation.common.stats import group_bootstrap_ci, latency_summary
from tests.exercise_fixtures import DEFAULT_VIEW, exercise_input, fake_refs, motion_frames
from tests.posture_fixtures import to_frame_arrays

SEEDS = {"dev": range(6000, 6060), "test": range(7000, 7120)}
RANGES = {  # 시작, 완전 반복 목표, 부분 반복 목표
    "ELBOW_FLEXION_EXTENSION": (10.0, (105.0, 130.0), (55.0, 80.0)),
    "KNEE_FLEXION_EXTENSION": (90.0, (2.0, 18.0), (40.0, 55.0)),
    "LATERAL_ARM_RAISE": (10.0, (88.0, 110.0), (47.0, 72.0)),
}
ONE_EURO_GRID = [(mc, b) for mc in (0.5, 1.0, 2.0) for b in (0.005, 0.02, 0.05)]
CAUSAL = {"EMA", "ONE_EURO"}
SELECTED = AI_ROOT / "evaluation" / "motion" / "selected.json"


def one_euro(t: np.ndarray, x: np.ndarray, min_cutoff: float, beta: float, d_cutoff: float = 1.0) -> np.ndarray:
    """One Euro Filter(Casiez 외, CHI 2012). 느릴 때는 떨림을, 빠를 때는 지연을 줄이는 인과 필터."""
    out = x.astype(np.float64, copy=True)
    dx = 0.0
    for i in range(1, x.size):
        dt = (t[i] - t[i - 1]) / 1000
        if dt <= 0:
            out[i] = out[i - 1]
            continue
        a = lambda fc: 1 / (1 + 1 / (2 * math.pi * fc * dt))  # noqa: B023,E731
        ad = a(d_cutoff)
        dx = ad * (x[i] - out[i - 1]) / dt + (1 - ad) * dx
        w = a(min_cutoff + beta * abs(dx))
        out[i] = w * x[i] + (1 - w) * out[i - 1]
    return out


def recording(seed: int) -> dict[str, Any]:
    rng = np.random.default_rng(seed)
    ex = list(RANGES)[seed % 3]
    low, full, part = RANGES[ex]
    knots: list[tuple[float, float]] = [(0.0, low)]  # (시각, 각도) — 사이를 코사인으로 잇는다
    t, truth = float(rng.uniform(600, 1500)), []
    knots.append((t, low))
    for _ in range(int(rng.integers(4, 9))):
        u = rng.random()
        kind = "PARTIAL" if u < 0.2 else ("PAUSED" if u < 0.35 else "FULL")
        peak = float(rng.uniform(*(part if kind == "PARTIAL" else full)))
        up, hold, down = float(rng.uniform(500, 1800)), float(rng.uniform(150, 900)), float(rng.uniform(500, 2000))
        s = t
        if kind == "PAUSED":  # 올라가다 중간에 멈췄다 이어서 올라감 — 그래도 완전 반복 1회
            mid = low + (peak - low) * 0.5
            knots += [(t + up / 2, mid), (t + up / 2 + 700, mid)]
            t += 700
        knots += [(t + up, peak), (t + up + hold, peak), (t + up + hold + down, low)]
        t += up + hold + down
        truth.append({"start": s, "end": t, "peak": peak, "kind": kind})
        t += float(rng.uniform(350, 1500))
        knots.append((t, low))
    fps = float(rng.choice([15.0, 24.0, 30.0]))
    kt, kv = np.array([k[0] for k in knots]), np.array([k[1] for k in knots])

    def theta(x: float) -> float:
        i = int(np.clip(np.searchsorted(kt, x, "right") - 1, 0, kt.size - 2))
        r = min(max((x - kt[i]) / (kt[i + 1] - kt[i]), 0), 1)
        return float(kv[i] + (kv[i + 1] - kv[i]) * (1 - math.cos(math.pi * r)) / 2)

    n = int((t + 800) / 1000 * fps)
    times = (np.arange(n) * 1000 / fps + np.sort(rng.uniform(0, 6, n))).tolist()
    noise = float(rng.choice([0.0, 2.0, 5.0, 9.0]))
    drop = set(np.flatnonzero(rng.random(n) < rng.choice([0.0, 0.03, 0.1])).tolist())
    spike = float(rng.choice([0.0, 0.0, 0.03]))
    true = [theta(x) for x in times]
    sent = [v + (float(rng.choice([-30.0, 30.0])) if rng.random() < spike else 0.0) for v in true]
    return {
        "exercise": ex,
        "times": times,
        "true": true,
        "sent": sent,
        "noise": noise,
        "drop": drop,
        "spike": spike,
        "fps": fps,
        "truth": truth,
        "seed": seed,
    }


def iou(a: tuple[float, float], b: tuple[float, float]) -> float:
    i = max(0.0, min(a[1], b[1]) - max(a[0], b[0]))
    return i / (max(a[1], b[1]) - min(a[0], b[0]))


def run_one(args: tuple[int, dict[str, Any]]) -> dict[str, Any]:
    seed, method = args
    rec = recording(seed)
    side = "LEFT" if seed % 2 else "RIGHT"
    fa = to_frame_arrays(
        motion_frames(
            rec["exercise"],
            side,
            rec["sent"],
            times=rec["times"],
            drop=rec["drop"],
            noise_px=rec["noise"],
            seed=seed,
            view=DEFAULT_VIEW[(rec["exercise"], side)],
        )
    )
    raw = exercise_input(rec["exercise"], side, fake_refs(1))
    inp = ExerciseMotionAnalysisInput.model_validate(raw)
    captured: list[tuple[np.ndarray, np.ndarray]] = []

    def smooth(t, x, cfg):  # type: ignore[no-untyped-def]
        if method["name"] == "ONE_EURO":
            o = SmoothingOutcome(one_euro(t, x, method["minCutoff"], method["beta"]), "ONE_EURO", None)
        else:
            from dataclasses import replace

            o = smooth_segment(t, x, replace(cfg, method=method["name"]))
        captured.append((t, o.values))
        return o

    orig, E.smooth_segment = E.smooth_segment, smooth  # 평가에서만 평활 단계를 바꿔 끼운다
    try:
        t0 = time.perf_counter()
        out = E.analyze_exercise_motion(fa, inp, input_artifact_hash="0" * 64)
        ms = (time.perf_counter() - t0) * 1000
    finally:
        E.smooth_segment = orig
    err, lag_num = [], []
    tt, yy = np.array(rec["times"]), np.array(rec["true"])
    for t, y in captured:
        ref = np.interp(t, tt, yy)
        err.append(y - ref)
        v = np.gradient(ref, t) if t.size > 2 else np.zeros_like(ref)
        lag_num.append((float(-np.sum((y - ref) * v)), float(np.sum(v * v))))
    e = np.concatenate(err) if err else np.empty(0)
    den = sum(x[1] for x in lag_num)
    pred = [(r["startedAtMs"], r["endedAtMs"]) for r in out["repetitions"] if r["status"] == "COMPLETED"]
    gold = [(g["start"], g["end"]) for g in rec["truth"] if g["kind"] != "PARTIAL"]
    pairs = sorted(((iou(p, g), i, j) for i, p in enumerate(pred) for j, g in enumerate(gold)), reverse=True)
    up, ug, match = set(), set(), []
    for v, i, j in pairs:
        if v >= 0.5 and i not in up and j not in ug:
            up.add(i)
            ug.add(j)
            match.append((pred[i][0] - gold[j][0], pred[i][1] - gold[j][1]))
    n_partial = sum(g["kind"] == "PARTIAL" for g in rec["truth"])
    partial_counted = sum(
        any(iou(p, (g["start"], g["end"])) >= 0.5 for p in pred) for g in rec["truth"] if g["kind"] == "PARTIAL"
    )
    determined = out["repetitionSummary"]["countStatus"] == "DETERMINED"
    return {
        "seed": seed,
        "exercise": rec["exercise"],
        "noisePx": rec["noise"],
        "spike": rec["spike"],
        "fps": rec["fps"],
        "tp": len(match),
        "fp": len(pred) - len(match),
        "fn": len(gold) - len(match),
        "gold": len(gold),
        "pred": len(pred),
        "determined": determined,
        "startErr": [m[0] for m in match],
        "endErr": [m[1] for m in match],
        "angleAbs": float(np.abs(e).sum()),
        "angleSq": float((e**2).sum()),
        "angleN": int(e.size),
        "lagMs": sum(x[0] for x in lag_num) / den if den else None,
        "partials": n_partial,
        "partialCounted": partial_counted,
        "ms": ms,
    }


def summarize(rows: list[dict[str, Any]], ci: bool = True) -> dict[str, Any]:
    arr = {k: np.array([r[k] for r in rows], dtype=float) for k in ("tp", "fp", "fn", "gold", "pred")}

    def f1(ix: np.ndarray) -> float:
        tp, fp, fn = (arr[k][ix].sum() for k in ("tp", "fp", "fn"))
        return float(2 * tp / (2 * tp + fp + fn)) if tp + fp + fn else float("nan")

    al = np.arange(len(rows))
    tp, fp, fn = (float(arr[k].sum()) for k in ("tp", "fp", "fn"))
    det = [r for r in rows if r["determined"]]
    st, en = np.array([x for r in rows for x in r["startErr"]]), np.array([x for r in rows for x in r["endErr"]])
    n = sum(r["angleN"] for r in rows)
    lag = [r["lagMs"] for r in rows if r["lagMs"] is not None]
    parts = sum(r["partials"] for r in rows)
    return {
        "recordings": len(rows),
        "countDetermined": len(det),
        "trueRepetitions": int(arr["gold"].sum()),
        "precision": tp / (tp + fp) if tp + fp else None,
        "recall": tp / (tp + fn) if tp + fn else None,
        "f1": f1(al),
        **({"f1Ci": group_bootstrap_ci([r["seed"] for r in rows], f1)} if ci else {}),
        "countMae": float(np.mean([abs(r["pred"] - r["gold"]) for r in det])) if det else None,
        "countExactRate": float(np.mean([r["pred"] == r["gold"] for r in det])) if det else None,
        "startMaeMs": float(np.abs(st).mean()) if st.size else None,
        "startBiasMs": float(st.mean()) if st.size else None,
        "endMaeMs": float(np.abs(en).mean()) if en.size else None,
        "endBiasMs": float(en.mean()) if en.size else None,
        "partialRepetitions": parts,
        "partialCountedAsFull": sum(r["partialCounted"] for r in rows),
        "angleMaeDeg": sum(r["angleAbs"] for r in rows) / n if n else None,
        "angleRmseDeg": math.sqrt(sum(r["angleSq"] for r in rows) / n) if n else None,
        "medianLagMs": float(np.median(lag)) if lag else None,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", choices=list(SEEDS), required=True)
    a = ap.parse_args()
    seeds = list(SEEDS[a.split])
    methods: list[dict[str, Any]] = [{"name": m} for m in ("NONE", "MEDIAN", "EMA", "SAVITZKY_GOLAY")]
    grid = a.split == "dev"
    if grid:
        methods += [{"name": "ONE_EURO", "minCutoff": mc, "beta": b} for mc, b in ONE_EURO_GRID]
    else:
        methods.append(json.loads(SELECTED.read_text(encoding="utf-8"))["oneEuro"])
    metrics: dict[str, Any] = {}
    lat = None
    with ProcessPoolExecutor(3) as pool:
        for m in methods:
            rows = list(pool.map(run_one, [(s, m) for s in seeds], chunksize=8))
            key = m["name"] if m["name"] != "ONE_EURO" or not grid else f"ONE_EURO_mc{m['minCutoff']}_b{m['beta']}"
            metrics[key] = {**summarize(rows), "causal": m["name"] in CAUSAL}
            if m["name"] == "SAVITZKY_GOLAY":
                lat = latency_summary([r["ms"] for r in rows])
            metrics[key]["byNoisePx"] = {
                str(x): summarize([r for r in rows if r["noisePx"] == x], False) for x in (0.0, 2.0, 5.0, 9.0)
            }
            metrics[key]["withSpikes"] = summarize([r for r in rows if r["spike"] > 0], False)
            metrics[key]["byExercise"] = {x: summarize([r for r in rows if r["exercise"] == x], False) for x in RANGES}
            s = metrics[key]
            print(
                f"{key:26s} F1 {s['f1']:.3f} {s['f1Ci']['ci95']} cntMAE {s['countMae']:.3f} start {s['startBiasMs']:.0f} end {s['endBiasMs']:.0f}"
                f" angMAE {s['angleMaeDeg']:.2f} lag {s['medianLagMs']:.0f} partial→full {s['partialCountedAsFull']}/{s['partialRepetitions']} spikeF1 {s['withSpikes']['f1']:.3f}"
            )
    if grid:
        best = max(
            (k for k in metrics if k.startswith("ONE_EURO")),
            key=lambda k: (round(metrics[k]["f1"], 3), -metrics[k]["angleMaeDeg"]),
        )
        mc, b = ONE_EURO_GRID[[k for k in metrics if k.startswith("ONE_EURO")].index(best)]
        SELECTED.write_text(
            json.dumps(
                {
                    "rule": "DEV 반복 F1 최고, 같으면 각도 MAE 최저",
                    "oneEuro": {"name": "ONE_EURO", "minCutoff": mc, "beta": b},
                },
                ensure_ascii=False,
                indent=1,
            )
            + "\n",
            encoding="utf-8",
            newline="\n",
        )
        print("selected", best)
    print(
        EvalResult(
            "motion",
            f"repetition-smoothing-{a.split}",
            {
                "datasetId": "synthetic-repetition-generator",
                "version": "step20-v1",
                "hash": canonical_hash({"seeds": seeds, "ranges": RANGES}),
                "split": a.split.upper(),
                "dataType": "SYNTHETIC",
            },
            {"methods": methods, "iou": 0.5, "serviceMethod": "SAVITZKY_GOLAY"},
            metrics,
            len(seeds),
            algorithm_version=E.ALGORITHM_VERSION,
            seed=seeds[0],
            latency=lat,
            limitations=[
                "합성 각도 신호이며 실제 사람의 반복 동작이 아니다",
                "시작·끝 시각 편향에는 정답과 엔진의 시작 정의 차이가 들어 있다",
                "지연시간은 다른 평가가 함께 도는 동안 잰 참고값이다",
            ],
        )
        .write()
        .name
    )


if __name__ == "__main__":
    main()
