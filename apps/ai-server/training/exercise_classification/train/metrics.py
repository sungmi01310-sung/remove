"""평가 지표(NumPy + scikit-learn). zero_division=0 정책: Support가 0인 클래스의 Precision/Recall/F1은 0으로 계산하고
evaluatedClasses·missingClasses로 평가 불가 범위를 함께 표시한다(0을 '성능 0'으로 해석하지 않도록)."""

from __future__ import annotations

import numpy as np
from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

from app.ml.exercise_classification.constants import CLASS_CODES
from app.ml.exercise_classification.decision import DecisionThresholds, softmax, window_decision

LABELS = list(range(len(CLASS_CODES)))


def classification_report(y: np.ndarray, pred: np.ndarray) -> dict:
    y = np.asarray(y, dtype=np.int64)
    pred = np.asarray(pred, dtype=np.int64)
    if y.size == 0:
        return {"sampleCount": 0, "status": "NOT_EVALUATED"}
    p, r, f, s = precision_recall_fscore_support(y, pred, labels=LABELS, zero_division=0)
    mp, mr, mf, _ = precision_recall_fscore_support(y, pred, labels=LABELS, average="macro", zero_division=0)
    wp, wr, wf, _ = precision_recall_fscore_support(y, pred, labels=LABELS, average="weighted", zero_division=0)
    cm = confusion_matrix(y, pred, labels=LABELS)
    with np.errstate(invalid="ignore", divide="ignore"):
        cmn = np.where(cm.sum(axis=1, keepdims=True) > 0, cm / cm.sum(axis=1, keepdims=True), 0.0)
    present = [CLASS_CODES[i] for i in LABELS if s[i] > 0]
    return {
        "sampleCount": int(y.size),
        "accuracy": round(float((y == pred).mean()), 6),
        "macroPrecision": round(float(mp), 6),
        "macroRecall": round(float(mr), 6),
        "macroF1": round(float(mf), 6),
        "weightedPrecision": round(float(wp), 6),
        "weightedRecall": round(float(wr), 6),
        "weightedF1": round(float(wf), 6),
        "perClass": {
            CLASS_CODES[i]: {
                "precision": round(float(p[i]), 6),
                "recall": round(float(r[i]), 6),
                "f1": round(float(f[i]), 6),
                "support": int(s[i]),
            }
            for i in LABELS
        },
        "confusionMatrix": {
            "labels": list(CLASS_CODES),
            "rows": "actual",
            "columns": "predicted",
            "counts": cm.tolist(),
            "rowNormalized": np.round(cmn, 6).tolist(),
        },
        "evaluatedClasses": present,
        "missingClasses": [c for c in CLASS_CODES if c not in present],
    }


def nll(probs: np.ndarray, y: np.ndarray) -> float:
    return float(-np.mean(np.log(np.clip(probs[np.arange(y.size), y], 1e-12, 1.0)))) if y.size else float("nan")


def brier(probs: np.ndarray, y: np.ndarray) -> float:
    onehot = np.eye(probs.shape[1])[y]
    return float(np.mean(np.sum((probs - onehot) ** 2, axis=1))) if y.size else float("nan")


def ece(probs: np.ndarray, y: np.ndarray, bins: int = 15) -> tuple[float, list[dict]]:
    """Expected Calibration Error(top-1 신뢰도 구간별 |정확도 − 평균 점수|의 가중 평균)와 Reliability Diagram 데이터."""
    if y.size == 0:
        return float("nan"), []
    conf = probs.max(axis=1)
    pred = probs.argmax(axis=1)
    edges = np.linspace(0, 1, bins + 1)
    total = 0.0
    diagram = []
    for a, b in zip(edges[:-1], edges[1:], strict=True):
        m = (conf > a) & (conf <= b)
        if not m.any():
            continue
        acc = float((pred[m] == y[m]).mean())
        c = float(conf[m].mean())
        total += m.mean() * abs(acc - c)
        diagram.append(
            {
                "binLow": round(float(a), 4),
                "binHigh": round(float(b), 4),
                "count": int(m.sum()),
                "accuracy": round(acc, 6),
                "meanScore": round(c, 6),
            }
        )
    return round(float(total), 6), diagram


def fit_temperature(logits: np.ndarray, y: np.ndarray) -> float:
    """Validation NLL을 최소화하는 Temperature(격자 탐색 0.25~5). Test 데이터로 fit하지 않는다."""
    if y.size == 0:
        return 1.0
    grid = np.exp(np.linspace(np.log(0.25), np.log(5.0), 120))
    losses = [nll(softmax(logits, t), y) for t in grid]
    return float(grid[int(np.argmin(losses))])


def coverage_curve(probs: np.ndarray, y: np.ndarray) -> list[dict]:
    """최고 점수 기준 변화에 따른 수용 비율(Coverage)·수용 예측 정확도."""
    out = []
    conf = probs.max(axis=1)
    pred = probs.argmax(axis=1)
    for thr in np.round(np.arange(0.3, 1.0, 0.05), 2):
        m = conf >= thr
        out.append(
            {
                "threshold": float(thr),
                "coverage": round(float(m.mean()), 6) if y.size else None,
                "acceptedAccuracy": round(float((pred[m] == y[m]).mean()), 6) if m.any() else None,
            }
        )
    return out


def select_thresholds(probs: np.ndarray, y: np.ndarray, target_accepted_accuracy: float = 0.95) -> DecisionThresholds:
    """Validation 확률로 판정 기준 선택: 수용 예측 정확도 ≥ 목표를 만족하는 최소 점수·차이 조합 중 Coverage 최대.
    목표를 만족하는 조합이 없으면 가장 보수적인 조합(0.9/0.3)을 쓰고 source에 표시한다. 임상 기준이 아니다."""
    best = None
    pred = probs.argmax(axis=1)
    s_sorted = np.sort(probs, axis=1)
    top1, margin = s_sorted[:, -1], s_sorted[:, -1] - s_sorted[:, -2]
    for t in np.round(np.arange(0.4, 0.96, 0.05), 2):
        for mg in np.round(np.arange(0.0, 0.51, 0.05), 2):
            m = (top1 >= t) & (margin >= mg)
            if not m.any():
                continue
            acc = float((pred[m] == y[m]).mean())
            cov = float(m.mean())
            if acc >= target_accepted_accuracy and (best is None or cov > best[2] + 1e-12):
                best = (float(t), float(mg), cov, acc)
    if best is None:
        return DecisionThresholds(0.9, 0.3, 0.4, source="VALIDATION_TARGET_NOT_MET_CONSERVATIVE_DEFAULT")
    return DecisionThresholds(best[0], best[1], unknown_below_score=min(0.4, best[0]), source="VALIDATION")


def accepted_stats(probs: np.ndarray, y: np.ndarray, th: DecisionThresholds) -> dict:
    dec = [window_decision(p, th) for p in probs]
    acc_m = np.asarray([d == "CLASSIFIED" for d in dec])
    pred = probs.argmax(axis=1) if y.size else np.zeros(0, dtype=int)
    return {
        "acceptedCoverage": round(float(acc_m.mean()), 6) if y.size else None,
        "acceptedAccuracy": round(float((pred[acc_m] == y[acc_m]).mean()), 6) if acc_m.any() else None,
        "knownMotionRejectionRate": round(float(1 - acc_m.mean()), 6) if y.size else None,
        "decisionCounts": {k: int(sum(1 for d in dec if d == k)) for k in ("CLASSIFIED", "UNCERTAIN", "UNKNOWN")},
    }


def unknown_stats(probs: np.ndarray, th: DecisionThresholds) -> dict:
    """학습에 없는 미지원 동작 Window: 운동·정지 클래스로 '확정'되면 오수용(False Acceptance)."""
    if probs.shape[0] == 0:
        return {"status": "NOT_EVALUATED", "windowCount": 0}
    dec = [window_decision(p, th) for p in probs]
    pred = probs.argmax(axis=1)
    other = CLASS_CODES.index("OTHER_MOTION")
    classified = np.asarray([d == "CLASSIFIED" for d in dec])
    fa = classified & (pred != other)
    return {
        "status": "EVALUATED",
        "windowCount": int(probs.shape[0]),
        "falseAcceptanceRate": round(float(fa.mean()), 6),
        "acceptedAsOtherMotionRate": round(float((classified & (pred == other)).mean()), 6),
        "rejectedRate": round(float((~classified).mean()), 6),
        "predictedDistribution": {CLASS_CODES[i]: int((pred == i).sum()) for i in range(len(CLASS_CODES))},
        "decisionCounts": {k: int(sum(1 for d in dec if d == k)) for k in ("CLASSIFIED", "UNCERTAIN", "UNKNOWN")},
    }


def recording_level(probs: np.ndarray, y: np.ndarray, meta: list[dict]) -> dict:
    """사전 고정 규칙: 같은 Recording의 품질 통과 Window 확률을 평균 → 최고 클래스."""
    groups: dict[str, list[int]] = {}
    for i, m in enumerate(meta):
        if not m.get("augmented"):
            groups.setdefault(m["recordingId"], []).append(i)
    ys, ps = [], []
    for idx in groups.values():
        ys.append(int(y[idx[0]]))
        ps.append(int(probs[idx].mean(axis=0).argmax()))
    rep = classification_report(np.asarray(ys), np.asarray(ps))
    rep["recordingCount"] = len(groups)
    return rep


def group_level(probs: np.ndarray, y: np.ndarray, meta: list[dict], key: str) -> dict:
    pred = probs.argmax(axis=1)
    out: dict[str, dict] = {}
    for g in sorted({m[key] for m in meta}):
        idx = [i for i, m in enumerate(meta) if m[key] == g]
        out[str(g)] = {
            "windowCount": len(idx),
            "accuracy": round(float((pred[idx] == y[idx]).mean()), 6),
            "macroF1": classification_report(y[idx], pred[idx])["macroF1"],
        }
    vals = [v["accuracy"] for v in out.values()]
    return {
        "groups": out,
        "accuracyMin": min(vals) if vals else None,
        "accuracyMax": max(vals) if vals else None,
        "accuracyStd": round(float(np.std(vals)), 6) if vals else None,
    }
