"""학습하지 않은 동작 판정(STEP 20). 점수가 기준을 넘는 Window는 운동 종류를 제안하지 않는다.

방법과 기준은 개발용 데이터로만 정해 decision-config.json의 unknownDetector에 저장한다(문서 166).
없으면 이전 모델처럼 점수·차이 기준만 쓴다. 평가와 서비스가 이 파일의 같은 함수를 쓴다.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.ml.exercise_classification.decision import softmax

F = NDArray[np.float64]


def fit_prototypes(emb: F, y: NDArray[np.int64]) -> dict:
    """클래스 중심과 차원별 표준편차. 점수 = 가장 가까운 중심까지의 표준화 거리."""
    emb = emb.astype(np.float64)
    std = np.maximum(emb.std(axis=0), 1e-6)
    return {
        "method": "PROTOTYPE",
        "centers": [(emb[y == c].mean(axis=0) / std).tolist() for c in np.unique(y)],
        "std": std.tolist(),
    }


def fit_mahalanobis(emb: F, y: NDArray[np.int64], shrinkage: float = 0.1) -> dict:
    """클래스 중심 + 공유 공분산(대각 방향으로 축소). 점수 = 가장 가까운 중심까지의 Mahalanobis 거리."""
    emb = emb.astype(np.float64)
    classes = np.unique(y)
    mu = np.stack([emb[y == c].mean(axis=0) for c in classes])
    res = emb - mu[np.searchsorted(classes, y)]
    cov = res.T @ res / max(len(res) - len(classes), 1)
    cov = (1 - shrinkage) * cov + shrinkage * np.trace(cov) / cov.shape[0] * np.eye(cov.shape[0])
    whiten = np.linalg.cholesky(np.linalg.inv(cov)).T  # 거리² = ‖W(x-μ)‖²
    return {"method": "MAHALANOBIS", "centers": (mu @ whiten.T).tolist(), "whiten": whiten.tolist()}


def score(params: dict, logits: F, emb: F, temperature: float) -> F:
    m = params["method"]
    logits, emb = logits.astype(np.float64), emb.astype(np.float64)
    if m in ("PROTOTYPE", "MAHALANOBIS"):
        z = emb / np.asarray(params["std"]) if m == "PROTOTYPE" else emb @ np.asarray(params["whiten"]).T
        d = z[:, None, :] - np.asarray(params["centers"])[None]
        return np.sqrt((d**2).sum(axis=2)).min(axis=1)
    if m == "ENERGY":  # -T·logsumexp(z/T)
        z = logits / temperature
        top = z.max(axis=1)
        return -temperature * (top + np.log(np.exp(z - top[:, None]).sum(axis=1)))
    p = softmax(logits, temperature)
    if m == "MAX_SCORE":
        return 1 - p.max(axis=1)
    if m == "MARGIN":
        s = np.sort(p, axis=1)
        return 1 - (s[:, -1] - s[:, -2])
    if m == "ENTROPY":
        return -(p * np.log(np.clip(p, 1e-12, 1))).sum(axis=1)
    raise ValueError(f"unknown method: {m}")


@dataclass(frozen=True)
class UnknownDetector:
    params: dict
    threshold: float

    @staticmethod
    def from_json(d: dict | None) -> UnknownDetector | None:
        if d is None:
            return None
        if d.get("selectedOn") != "VALIDATION":
            raise ValueError("unknown detector must be selected on validation data")
        return UnknownDetector(d["params"], float(d["threshold"]))

    def flag(self, logits: F, emb: F, temperature: float) -> NDArray[np.bool_]:
        if not len(logits):
            return np.zeros(0, dtype=bool)
        return score(self.params, logits, emb, temperature) > self.threshold
