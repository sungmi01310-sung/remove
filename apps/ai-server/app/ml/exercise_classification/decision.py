"""분류 판정·Window 집계(NumPy). Softmax 점수는 검증된 확률이 아니며 의료적 확신도·운동 정확도가 아니다.

판정 상태(classificationStatus)
    CLASSIFIED            품질·점수·차이·Window 일치 조건을 모두 만족 → 운동 종류 제안(치료사 확인 필요)
    UNCERTAIN             점수 또는 1·2위 차이가 Validation에서 정한 기준 미만 → 확정하지 않음
    UNKNOWN               최고 점수가 하한 미만 — 학습한 어떤 클래스와도 맞지 않을 수 있음(미지원 동작 후보)
    MIXED_MOTION          유효 Window의 예측이 서로 다른 클래스로 크게 나뉨(여러 동작 혼합 가능) → 검토 필요
    INSUFFICIENT_DATA     품질 기준을 통과한 Window 없음(짧은 기록·관측 부족)
    NO_POSE               사람이 거의 검출되지 않음
    UNSUPPORTED_PROTOCOL  실제 기록 FPS가 모델 입력 조건보다 낮음 등
    MODEL_UNAVAILABLE     모델 없음·체크섬 불일치(결과 미생성 — 작업 실패 코드로 반환)
OTHER_MOTION은 학습 데이터에 포함된 기타 동작 클래스이고 UNKNOWN은 사후 판정이다(혼용하지 않음).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.ml.exercise_classification.constants import CLASS_CODES


@dataclass(frozen=True)
class DecisionThresholds:
    """Validation 데이터로 정한 기준(임상 기준 아님). source가 VALIDATION이 아니면 결과에 표시."""

    min_top1_score: float
    min_score_margin: float
    unknown_below_score: float
    min_window_agreement: float = 0.6
    mixed_min_share: float = 0.3
    source: str = "VALIDATION"

    def to_json(self) -> dict:
        return {
            "minTop1Score": self.min_top1_score,
            "minScoreMargin": self.min_score_margin,
            "unknownBelowScore": self.unknown_below_score,
            "minWindowAgreement": self.min_window_agreement,
            "mixedMinShare": self.mixed_min_share,
            "source": self.source,
        }

    @staticmethod
    def from_json(d: dict) -> DecisionThresholds:
        return DecisionThresholds(
            float(d["minTop1Score"]),
            float(d["minScoreMargin"]),
            float(d["unknownBelowScore"]),
            float(d.get("minWindowAgreement", 0.6)),
            float(d.get("mixedMinShare", 0.3)),
            str(d.get("source", "VALIDATION")),
        )


def softmax(logits: NDArray[np.float64], temperature: float = 1.0) -> NDArray[np.float64]:
    z = logits / max(temperature, 1e-6)
    z = z - z.max(axis=-1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(axis=-1, keepdims=True)


def top2(p: NDArray[np.float64]) -> tuple[int, float, int, float]:
    order = np.argsort(-p)
    return int(order[0]), float(p[order[0]]), int(order[1]), float(p[order[1]])


def window_decision(p: NDArray[np.float64], th: DecisionThresholds) -> str:
    i1, s1, _i2, s2 = top2(p)
    if s1 < th.unknown_below_score:
        return "UNKNOWN"
    if s1 < th.min_top1_score or (s1 - s2) < th.min_score_margin:
        return "UNCERTAIN"
    return "CLASSIFIED"


@dataclass
class SessionDecision:
    status: str
    predicted: str | None
    score: float | None
    margin: float | None
    class_scores: dict[str, float]
    top2_class: str | None
    top2_score: float | None
    window_agreement: float | None
    recommended_next_action: str


def aggregate(
    probs: NDArray[np.float64], th: DecisionThresholds, unknown: NDArray[np.bool_] | None = None
) -> SessionDecision:
    """품질 기준 통과 Window 확률 (N, C) → 세션 판정. 규칙(사전 고정): 평균 확률 최고 클래스 + Window 다수 일치.

    unknown(Window별 미학습 동작 표시)이 절반을 넘으면 점수가 높아도 UNKNOWN이다(STEP 20, 사전 고정).
    """
    if probs.shape[0] == 0:
        return SessionDecision("INSUFFICIENT_DATA", None, None, None, {}, None, None, None, "RECORD_MORE_DATA")
    mean = probs.mean(axis=0)
    scores = {c: round(float(mean[i]), 6) for i, c in enumerate(CLASS_CODES)}
    i1, s1, i2, s2 = top2(mean)
    votes = probs.argmax(axis=1)
    share = np.bincount(votes, minlength=len(CLASS_CODES)) / probs.shape[0]
    agreement = float(share[i1])
    sc, mg = round(s1, 6), round(s1 - s2, 6)

    def make(status: str, predicted: str | None, action: str) -> SessionDecision:
        return SessionDecision(
            status, predicted, sc, mg, scores, CLASS_CODES[i2], round(s2, 6), round(agreement, 4), action
        )

    if s1 < th.unknown_below_score or (unknown is not None and float(unknown.mean()) > 0.5):
        return make("UNKNOWN", None, "SELECT_EXERCISE_MANUALLY")
    if probs.shape[0] >= 2 and int((share >= th.mixed_min_share).sum()) >= 2:
        return make("MIXED_MOTION", None, "REVIEW_REQUIRED")
    if s1 < th.min_top1_score or (s1 - s2) < th.min_score_margin or agreement < th.min_window_agreement:
        return make("UNCERTAIN", None, "SELECT_EXERCISE_MANUALLY")
    return make("CLASSIFIED", CLASS_CODES[i1], "CONFIRM_EXERCISE_TYPE")
