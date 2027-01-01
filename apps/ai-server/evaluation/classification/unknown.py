"""Unknown(학습하지 않은 동작) 점수 후보. 모든 점수는 클수록 '모르는 동작'에 가깝다."""

from __future__ import annotations

import numpy as np
from sklearn.metrics import average_precision_score, roc_auc_score

from app.ml.exercise_classification.decision import softmax
from app.ml.exercise_classification.unknown import fit_mahalanobis, fit_prototypes, score

METHODS = ("MAX_SCORE", "MARGIN", "ENTROPY", "ENERGY", "PROTOTYPE", "MAHALANOBIS")


def fit(method: str, emb: np.ndarray, y: np.ndarray) -> dict:
    """거리 방법의 통계는 Train 임베딩으로만 구한다."""
    if method == "PROTOTYPE":
        return fit_prototypes(emb, y)
    if method == "MAHALANOBIS":
        return fit_mahalanobis(emb, y)
    return {"method": method}


def scores(params: dict, logits: np.ndarray, emb: np.ndarray, temperature: float) -> np.ndarray:
    return score(params, logits, emb, temperature)


def threshold_at_known_rejection(known: np.ndarray, rate: float) -> float:
    """DEV의 아는 동작 중 rate만큼만 거절되는 기준."""
    return float(np.quantile(known, 1 - rate))


def detection(known: np.ndarray, unknown: np.ndarray) -> dict:
    y = np.r_[np.zeros(known.size), np.ones(unknown.size)]
    s = np.r_[known, unknown]
    return {
        "auroc": round(float(roc_auc_score(y, s)), 6),
        "auprc": round(float(average_precision_score(y, s)), 6),
        "unknownPrevalence": round(float(y.mean()), 6),
    }


def risk_coverage(known_score: np.ndarray, correct: np.ndarray) -> dict:
    """점수가 낮은(확신이 큰) 순서로 받아들일 때 수용 비율별 오류율과 AURC."""
    order = np.argsort(known_score, kind="stable")
    err = 1 - correct[order].astype(float)
    risk = np.cumsum(err) / np.arange(1, err.size + 1)
    pts = [
        {"coverage": c, "risk": round(float(risk[max(0, int(c * err.size) - 1)]), 6)} for c in (0.5, 0.7, 0.8, 0.9, 1)
    ]
    return {"aurc": round(float(risk.mean()), 6), "points": pts}


__all__ = ["METHODS", "detection", "fit", "risk_coverage", "scores", "softmax", "threshold_at_known_rejection"]
