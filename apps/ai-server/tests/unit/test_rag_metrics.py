"""검색 지표를 손으로 계산한 작은 예제와 비교한다."""

import math

import pytest

from app.rag.evaluation.metrics import (
    Span,
    coverage,
    grade,
    mean,
    ndcg_at,
    percentile,
    precision_at,
    question_metrics,
    recall_at,
    reciprocal_rank,
)

E1, E2 = Span("a", 100, 200), Span("b", 0, 50)


def test_coverage_uses_union_and_version():
    assert coverage(E1, [Span("a", 100, 150), Span("a", 140, 200)]) == 1.0
    assert coverage(E1, [Span("a", 100, 150), Span("a", 100, 150)]) == 0.5
    assert coverage(E1, [Span("other", 100, 200)]) == 0.0


def test_grade():
    ev = [E1, E2]
    assert [grade(Span("a", 0, 300), ev), grade(Span("a", 100, 160), ev), grade(Span("a", 100, 140), ev)] == [2, 1, 0]


def test_precision_denominator_is_k():
    assert precision_at([2, 0], 5) == pytest.approx(0.2)
    assert precision_at([2, 1, 0], 2) == 1.0


def test_recall_distinguishes_partial_and_all_evidence():
    ranked = [Span("a", 90, 210), Span("c", 0, 10), Span("b", 0, 60)]
    assert recall_at(ranked, [E1, E2], 1) == 0.5
    assert recall_at(ranked, [E1, E2], 3) == 1.0
    m = question_metrics(ranked, [E1, E2], ranked, (1, 3))
    assert (m["hit@1"], m["allEvidence@1"], m["allEvidence@3"]) == (1.0, 0.0, 1.0)


def test_mrr():
    assert reciprocal_rank([0, 0, 1]) == pytest.approx(1 / 3)
    assert reciprocal_rank([0, 0]) == 0.0


def test_ndcg_hand_calculated():
    # DCG = 1/log2(2) + 3/log2(4) = 2.5, IDCG = 3/log2(2) + 1/log2(3)
    assert ndcg_at([1, 0, 2], [2, 1, 0, 0], 3) == pytest.approx(2.5 / (3 + 1 / math.log2(3)))
    assert ndcg_at([2, 1], [1, 2], 2) == 1.0
    assert ndcg_at([0], [0], 1) == 0.0


def test_empty_evidence_is_not_counted_as_zero():
    with pytest.raises(ValueError):
        question_metrics([], [], [], (1,))


def test_mean_and_percentile():
    assert mean([{"x": 1.0}, {"x": 0.0}]) == {"x": 0.5}
    assert percentile([1, 2, 3, 4], 50) == 2.5
    assert percentile([5], 95) == 5
    assert percentile([], 50) is None
