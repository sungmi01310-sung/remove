"""검색 평가 지표(순수 함수). 정답은 Chunk ID가 아니라 원문 구간이라 청킹 설정이 달라도 같은 기준으로 비교한다.

관련도: 2 = 정답 구간을 모두 담은 Chunk, 1 = 절반 이상 담은 Chunk, 0 = 그 외.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

FULL = 0.95
PARTIAL = 0.5


@dataclass(frozen=True)
class Span:
    """version: 문서 버전 ID, [start, end): 추출 원문 위치"""

    version: str
    start: int
    end: int


def coverage(target: Span, parts: Sequence[Span]) -> float:
    """target 중 parts의 합집합이 덮는 비율"""
    pos, covered = target.start, 0
    for p in sorted((p for p in parts if p.version == target.version), key=lambda p: p.start):
        s, e = max(p.start, pos), min(p.end, target.end)
        if e > s:
            covered += e - s
            pos = e
    return covered / max(target.end - target.start, 1)


def grade(chunk: Span, evidence: Sequence[Span]) -> int:
    best = max((coverage(e, [chunk]) for e in evidence), default=0.0)
    return 2 if best >= FULL else 1 if best >= PARTIAL else 0


def precision_at(grades: Sequence[int], k: int) -> float:
    """분모는 항상 K(결과가 K개보다 적으면 빈자리는 오답으로 센다)"""
    return sum(1 for g in grades[:k] if g > 0) / k


def recall_at(ranked: Sequence[Span], evidence: Sequence[Span], k: int) -> float:
    """상위 K개 안에서 찾은 정답 구간 / 전체 정답 구간"""
    return sum(1 for e in evidence if coverage(e, ranked[:k]) >= FULL) / len(evidence)


def reciprocal_rank(grades: Sequence[int]) -> float:
    return next((1 / i for i, g in enumerate(grades, 1) if g > 0), 0.0)


def ndcg_at(grades: Sequence[int], all_grades: Sequence[int], k: int) -> float:
    """all_grades: 검색 대상 전체 Chunk의 관련도(이상적인 순서 계산용)"""

    def dcg(gs: Sequence[int]) -> float:
        return sum((2**g - 1) / math.log2(i + 1) for i, g in enumerate(gs[:k], 1))

    ideal = dcg(sorted(all_grades, reverse=True))
    return dcg(grades) / ideal if ideal else 0.0


def question_metrics(
    ranked: Sequence[Span], evidence: Sequence[Span], corpus: Sequence[Span], ks: Sequence[int]
) -> dict[str, float]:
    if not evidence:
        raise ValueError("evidence is empty")
    grades = [grade(c, evidence) for c in ranked]
    everything = [grade(c, evidence) for c in corpus]
    out = {"mrr": reciprocal_rank(grades)}
    for k in ks:
        r = recall_at(ranked, evidence, k)
        out |= {
            f"precision@{k}": precision_at(grades, k),
            f"recall@{k}": r,
            f"hit@{k}": float(r > 0),
            f"allEvidence@{k}": float(r >= 1),
            f"ndcg@{k}": ndcg_at(grades, everything, k),
        }
    return out


def mean(rows: Sequence[Mapping[str, float]]) -> dict[str, float]:
    if not rows:
        return {}
    return {k: round(sum(r[k] for r in rows) / len(rows), 4) for k in rows[0]}


def percentile(values: Sequence[float], q: float) -> float | None:
    """선형 보간 백분위(q: 0~100)"""
    if not values:
        return None
    v = sorted(values)
    pos = (len(v) - 1) * q / 100
    lo = math.floor(pos)
    hi = min(lo + 1, len(v) - 1)
    return round(v[lo] + (v[hi] - v[lo]) * (pos - lo), 3)
