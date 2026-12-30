"""보행 이벤트 정량 평가·Ground Truth Annotation 형식(문서 92).

Annotation 파일(remove-gait-annotation/1, JSON):
    {format, recordingId, annotationVersion, annotatorId, reviewerId|null, source, videoSha256|null, frameRateNote,
     events: [{frameIndex, timestampMs, eventType: INITIAL_CONTACT|FOOT_OFF, side: LEFT|RIGHT,
               annotationConfidence: HIGH|MEDIUM|LOW, uncertaintyMs, comment}]}
    source: MANUAL_VIDEO_ANNOTATION(사람이 영상을 독립적으로 보고 작성) | SYNTHETIC_GENERATOR_TRUTH(생성기 정답)
- 알고리즘 Peak 결과를 복사해 Ground Truth로 쓰지 않는다(source=MANUAL_VIDEO_ANNOTATION은 사람이 작성한 파일만).
- 수동 영상 Annotation은 지면 접촉의 '시각적 기준'이며 Force Plate·Foot Switch 기준과 다를 수 있다.
- 가능하면 별도 검토자(reviewerId)가 확인한다 — 없으면 결과에 REVIEW_NOT_PERFORMED를 표시한다.

매칭: 같은 Side·같은 Event Type 안에서, 사전에 고정한 허용 오차(toleranceMs) 이내 쌍을
      |Δt| 오름차순으로 일대일 매칭한다.
      한 GT 이벤트가 여러 예측과 중복 매칭되지 않는다(탐욕 최소 거리 — 허용 오차 안에서는 Hungarian과 동일한 쌍이 되는
      경우가 대부분이며, 평가 규칙으로 고정한다).
지표: Precision·Recall·F1, FP·FN, |Δt| 평균·중앙값, Signed Bias(예측−GT 평균), RMSE,
      걸음 수 절대 오차, Step·Stride Time MAE(같은 순서의 연속 Contact 쌍 기준), Cadence 절대 오차.
분석 불가 세션도 평가 대상 수에 포함한다(쉬운 세션만 골라 정확도를 주장하지 않음).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

ANNOTATION_FORMAT = "remove-gait-annotation/1"
TRUTH_TO_PROXY = {"INITIAL_CONTACT": "INITIAL_CONTACT_PROXY", "FOOT_OFF": "FOOT_OFF_PROXY"}
DEFAULT_TOLERANCE_MS = 150.0


class AnnotationError(ValueError):
    pass


def validate_annotation(a: dict[str, Any]) -> list[dict[str, Any]]:
    """Annotation 파일 검증 → [{eventType(PROXY 이름), side, tMs}]."""
    if a.get("format") != ANNOTATION_FORMAT:
        raise AnnotationError("unsupported annotation format")
    for k in ("recordingId", "annotationVersion", "annotatorId", "source", "events"):
        if k not in a:
            raise AnnotationError(f"missing field {k}")
    if a["source"] not in ("MANUAL_VIDEO_ANNOTATION", "SYNTHETIC_GENERATOR_TRUTH"):
        raise AnnotationError("source must be MANUAL_VIDEO_ANNOTATION or SYNTHETIC_GENERATOR_TRUTH")
    out = []
    for e in a["events"]:
        if e.get("eventType") not in TRUTH_TO_PROXY or e.get("side") not in ("LEFT", "RIGHT"):
            raise AnnotationError("invalid event")
        t = float(e["timestampMs"])
        if not np.isfinite(t) or t < 0:
            raise AnnotationError("invalid timestamp")
        out.append({"eventType": TRUTH_TO_PROXY[e["eventType"]], "side": e["side"], "tMs": t})
    return out


@dataclass
class MatchResult:
    tp: int
    fp: int
    fn: int
    errors_ms: list[float]  # 예측 − GT (매칭 쌍)


def match_events(pred: list[float], truth: list[float], tolerance_ms: float) -> MatchResult:
    pairs = sorted(
        ((abs(p - g), i, j) for i, p in enumerate(pred) for j, g in enumerate(truth) if abs(p - g) <= tolerance_ms)
    )
    used_p: set[int] = set()
    used_g: set[int] = set()
    errs: list[float] = []
    for _, i, j in pairs:
        if i in used_p or j in used_g:
            continue
        used_p.add(i)
        used_g.add(j)
        errs.append(pred[i] - truth[j])
    tp = len(errs)
    return MatchResult(tp, len(pred) - tp, len(truth) - tp, errs)


def _prf(tp: int, fp: int, fn: int) -> dict[str, float | None]:
    p = tp / (tp + fp) if tp + fp else None
    r = tp / (tp + fn) if tp + fn else None
    f = 2 * p * r / (p + r) if p is not None and r is not None and p + r > 0 else (0.0 if p == 0 or r == 0 else None)
    return {"precision": p, "recall": r, "f1": f}


def timing_stats(errs: list[float]) -> dict[str, float | None]:
    if not errs:
        return {"meanAbsoluteErrorMs": None, "medianAbsoluteErrorMs": None, "signedBiasMs": None, "rmseMs": None}
    e = np.asarray(errs)
    return {
        "meanAbsoluteErrorMs": float(np.mean(np.abs(e))),
        "medianAbsoluteErrorMs": float(np.median(np.abs(e))),
        "signedBiasMs": float(np.mean(e)),
        "rmseMs": float(np.sqrt(np.mean(e**2))),
    }


def _intervals(contacts: list[tuple[float, str]], same_side: bool) -> list[float]:
    c = sorted(contacts)
    if same_side:
        out = []
        for side in ("LEFT", "RIGHT"):
            ts = [t for t, s in c if s == side]
            out += list(np.diff(ts))
        return out
    return [b[0] - a[0] for a, b in zip(c[:-1], c[1:], strict=False) if a[1] != b[1]]


def evaluate_recording(
    result: dict[str, Any],
    truth: list[dict[str, Any]],
    tolerance_ms: float = DEFAULT_TOLERANCE_MS,
    window: tuple[float, float] | None = None,
) -> dict[str, Any]:
    """result: 엔진 결과(dict). truth: validate_annotation 결과 또는 Synthetic 정답(같은 형식).

    window가 있으면 그 시간 범위의 GT와 예측을 모두 평가(범위는 호출자가 사전에 고정).
    """
    pred_all = [e for e in result.get("events", []) if e["accepted"]]
    per: dict[str, Any] = {}
    tot = {"tp": 0, "fp": 0, "fn": 0}
    all_err: dict[str, list[float]] = {"INITIAL_CONTACT_PROXY": [], "FOOT_OFF_PROXY": []}
    for et in ("INITIAL_CONTACT_PROXY", "FOOT_OFF_PROXY"):
        for side in ("LEFT", "RIGHT"):
            gt = [g["tMs"] for g in truth if g["eventType"] == et and g["side"] == side]
            if window:
                gt = [t for t in gt if window[0] <= t <= window[1]]
            pr = [p["timestampMs"] for p in pred_all if p["eventType"] == et and p["bodySide"] == side]
            if window:  # 같은 시간 범위를 예측에도 적용(한쪽만 자르면 경계 예측이 FP로 잘못 집계됨)
                pr = [t for t in pr if window[0] <= t <= window[1]]
            m = match_events(pr, gt, tolerance_ms)
            per[f"{et}:{side}"] = {
                "tp": m.tp,
                "fp": m.fp,
                "fn": m.fn,
                **_prf(m.tp, m.fp, m.fn),
                **timing_stats(m.errors_ms),
            }
            tot["tp"] += m.tp
            tot["fp"] += m.fp
            tot["fn"] += m.fn
            all_err[et] += m.errors_ms
    gt_ic = [
        (g["tMs"], g["side"])
        for g in truth
        if g["eventType"] == "INITIAL_CONTACT_PROXY" and (not window or window[0] <= g["tMs"] <= window[1])
    ]
    pr_ic = [
        (p["timestampMs"], p["bodySide"])
        for p in pred_all
        if p["eventType"] == "INITIAL_CONTACT_PROXY" and (not window or window[0] <= p["timestampMs"] <= window[1])
    ]
    # 예측 걸음 수: 엔진이 걸음 수를 확정한 경우에만, 평가 범위(window) 안의 확정 IC 수(GT와 같은 범위)
    step_pred = len(pr_ic) if result.get("stepSummary", {}).get("estimatedStepCount") is not None else None

    def mae(a: list[float], b: list[float]) -> float | None:
        if not a or not b:
            return None
        return float(abs(np.median(a) - np.median(b)))

    gt_step, pr_step = (
        _intervals(gt_ic, False),
        [s["durationMs"] for s in result.get("stepIntervals", []) if s["valid"]],
    )
    gt_stride = _intervals(gt_ic, True)
    pr_stride = [c["durationMs"] for c in result.get("strideSummary", {}).get("cycles", []) if c["strideTimeValid"]]
    gt_cad = 60000.0 / float(np.mean(gt_step)) if gt_step else None
    pr_cad = result.get("cadenceSummary", {}).get("value")
    return {
        "qualityStatus": result.get("qualityStatus"),
        "analyzable": result.get("qualityStatus") in ("VALID", "LIMITED"),
        "toleranceMs": tolerance_ms,
        "events": {**tot, **_prf(tot["tp"], tot["fp"], tot["fn"])},
        "bySideType": per,
        "timingInitialContact": timing_stats(all_err["INITIAL_CONTACT_PROXY"]),
        "timingFootOff": timing_stats(all_err["FOOT_OFF_PROXY"]),
        "stepCount": {
            "truth": len(gt_ic),
            "predicted": step_pred,
            "absoluteError": abs(step_pred - len(gt_ic)) if step_pred is not None else None,
        },
        "stepTimeMedianAbsDiffMs": mae(pr_step, gt_step),
        "strideTimeMedianAbsDiffMs": mae(pr_stride, gt_stride),
        "cadence": {
            "truth": gt_cad,
            "predicted": pr_cad,
            "absoluteError": abs(pr_cad - gt_cad) if pr_cad is not None and gt_cad else None,
        },
        "validCycleCount": sum(1 for c in result.get("strideSummary", {}).get("cycles", []) if c["strideTimeValid"]),
    }


def aggregate_evaluations(evals: list[dict[str, Any]], processing_ms: list[float] | None = None) -> dict[str, Any]:
    n = len(evals)
    analyzable = [e for e in evals if e["analyzable"]]
    tp = sum(e["events"]["tp"] for e in evals)
    fp = sum(e["events"]["fp"] for e in evals)
    fn = sum(e["events"]["fn"] for e in evals)

    def pool(key: str) -> list[float]:
        return [e[key][k] for e in evals for k in ("signedBiasMs",) if e[key][k] is not None]

    ic_abs = [
        e["timingInitialContact"]["meanAbsoluteErrorMs"]
        for e in evals
        if e["timingInitialContact"]["meanAbsoluteErrorMs"] is not None
    ]
    fo_abs = [
        e["timingFootOff"]["meanAbsoluteErrorMs"]
        for e in evals
        if e["timingFootOff"]["meanAbsoluteErrorMs"] is not None
    ]
    step_err = [e["stepCount"]["absoluteError"] for e in evals if e["stepCount"]["absoluteError"] is not None]
    cad_err = [e["cadence"]["absoluteError"] for e in evals if e["cadence"]["absoluteError"] is not None]
    return {
        "recordingCount": n,
        "analyzableRecordingCount": len(analyzable),
        "analyzableSessionCoverage": len(analyzable) / n if n else None,
        "rejectedSessionCount": n - len(analyzable),
        "events": {"tp": tp, "fp": fp, "fn": fn, **_prf(tp, fp, fn)},
        "eventDetectionFailureRate": (sum(1 for e in evals if e["events"]["tp"] == 0) / n) if n else None,
        "initialContactMeanAbsErrorMsMedianOverRecordings": float(np.median(ic_abs)) if ic_abs else None,
        "initialContactSignedBiasMsMedian": float(np.median(pool("timingInitialContact")))
        if pool("timingInitialContact")
        else None,
        "footOffMeanAbsErrorMsMedianOverRecordings": float(np.median(fo_abs)) if fo_abs else None,
        "footOffSignedBiasMsMedian": float(np.median(pool("timingFootOff"))) if pool("timingFootOff") else None,
        "stepCountMeanAbsoluteError": float(np.mean(step_err)) if step_err else None,
        "cadenceMeanAbsoluteError": float(np.mean(cad_err)) if cad_err else None,
        "validCycleCountTotal": sum(e["validCycleCount"] for e in evals),
        "processingTimeMsMedian": float(np.median(processing_ms)) if processing_ms else None,
    }
