"""평가 지표·판정·집계(손계산 기대값)."""

from __future__ import annotations

import numpy as np
import pytest

pytest.importorskip("sklearn")  # 학습 전용 의존성(requirements-train.txt)

from app.ml.exercise_classification.constants import CLASS_CODES  # noqa: E402
from app.ml.exercise_classification.decision import DecisionThresholds, aggregate, softmax, window_decision  # noqa: E402
from training.exercise_classification.train import metrics as MT  # noqa: E402


def test_report_matches_hand_computation() -> None:
    y = np.array([0, 0, 1, 1, 2, 2, 3, 3])
    p = np.array([0, 1, 1, 1, 2, 0, 3, 3])
    r = MT.classification_report(y, p)
    assert r["accuracy"] == 6 / 8
    # class0: tp1 fp1 fn1 → P=R=F1=0.5 / class1: tp2 fp1 → P=2/3 R=1 F1=0.8 / class2: P=1 R=0.5 F1=2/3 / class3: 1,1,1
    assert r["perClass"]["ELBOW_FLEXION_EXTENSION"] == {"precision": 0.5, "recall": 0.5, "f1": 0.5, "support": 2}
    assert abs(r["perClass"]["KNEE_FLEXION_EXTENSION"]["f1"] - 0.8) < 1e-6
    # OTHER_MOTION은 Support 0 → 0으로 계산하되 missingClasses에 표시
    assert r["missingClasses"] == ["OTHER_MOTION"] and r["perClass"]["OTHER_MOTION"]["support"] == 0
    assert abs(r["macroF1"] - (0.5 + 0.8 + 2 / 3 + 1 + 0) / 5) < 1e-6
    cm = np.array(r["confusionMatrix"]["counts"])
    assert cm[0, 0] == 1 and cm[0, 1] == 1 and cm[2, 0] == 1 and cm.sum() == 8
    assert r["confusionMatrix"]["rowNormalized"][0][0] == 0.5


def test_softmax_temperature_and_ece() -> None:
    logits = np.array([[2.0, 0.0, 0.0, 0.0, 0.0]])
    assert softmax(logits, 1.0)[0, 0] > softmax(logits, 3.0)[0, 0]
    probs = np.array([[0.9, 0.1, 0, 0, 0], [0.6, 0.4, 0, 0, 0]])
    e, diag = MT.ece(probs, np.array([0, 1]))
    assert abs(e - (0.5 * 0.1 + 0.5 * 0.6)) < 1e-6 and len(diag) == 2


def test_temperature_fit_uses_given_split_only() -> None:
    rng = np.random.default_rng(0)
    y = rng.integers(0, 5, 200)
    logits = np.eye(5)[y] * 8.0 + rng.normal(0, 3.0, (200, 5))  # 과신 경향
    t = MT.fit_temperature(logits, y)
    assert t > 1.0 and MT.nll(softmax(logits, t), y) <= MT.nll(softmax(logits, 1.0), y)


def test_threshold_selection_and_unknown_stats() -> None:
    probs = np.array([[0.95, 0.02, 0.01, 0.01, 0.01]] * 8 + [[0.5, 0.45, 0.02, 0.02, 0.01]] * 2)
    y = np.array([0] * 8 + [1] * 2)
    th = MT.select_thresholds(probs, y, 0.95)
    assert th.source == "VALIDATION" and th.min_score_margin >= 0.05  # 1·2위 차이가 작은 Window를 거르는 기준이 선택됨
    acc = MT.accepted_stats(probs, y, th)
    assert acc["acceptedAccuracy"] == 1.0 and acc["acceptedCoverage"] == 0.8
    unk = MT.unknown_stats(np.array([[0.97, 0.01, 0.01, 0.005, 0.005], [0.3, 0.3, 0.2, 0.1, 0.1]]), th)
    assert unk["falseAcceptanceRate"] == 0.5 and unk["rejectedRate"] == 0.5
    assert MT.unknown_stats(np.zeros((0, 5)), th)["status"] == "NOT_EVALUATED"


def test_recording_level_aggregation_is_mean_probability() -> None:
    probs = np.array([[0.6, 0.4, 0, 0, 0], [0.1, 0.9, 0, 0, 0], [0.6, 0.4, 0, 0, 0]])
    y = np.array([1, 1, 1])
    meta = [{"recordingId": "R1", "augmented": False}] * 3
    r = MT.recording_level(probs, y, meta)
    assert r["recordingCount"] == 1 and r["accuracy"] == 1.0  # 평균(0.43, 0.57) → class1


def test_session_decisions() -> None:
    th = DecisionThresholds(0.7, 0.2, 0.35)
    one = np.zeros(5)
    one[0] = 0.9
    one[1:] = 0.025
    assert window_decision(one, th) == "CLASSIFIED"
    d = aggregate(np.stack([one] * 4), th)
    assert (
        d.status == "CLASSIFIED"
        and d.predicted == CLASS_CODES[0]
        and d.recommended_next_action == "CONFIRM_EXERCISE_TYPE"
    )
    flat = np.full(5, 0.2)
    assert aggregate(np.stack([flat] * 3), th).status == "UNKNOWN"
    close = np.array([0.5, 0.42, 0.04, 0.02, 0.02])
    assert aggregate(np.stack([close] * 3), th).status == "UNCERTAIN"
    other = np.zeros(5)
    other[2] = 0.9
    other[[0, 1, 3, 4]] = 0.025
    mixed = aggregate(np.stack([one, one, other, other]), th)
    assert (
        mixed.status == "MIXED_MOTION"
        and mixed.predicted is None
        and mixed.recommended_next_action == "REVIEW_REQUIRED"
    )
    assert aggregate(np.zeros((0, 5)), th).status == "INSUFFICIENT_DATA"
