"""Reciprocal Rank Fusion(순수 함수). 점수 척도가 다른 검색 결과를 순위만으로 결합한다."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass


@dataclass(frozen=True)
class FusedItem:
    chunk_id: str
    score: float
    ranks: dict[str, int]


def reciprocal_rank_fusion(rankings: Mapping[str, Sequence[tuple[str, int]]], k: int = 60) -> list[FusedItem]:
    """RRF(d) = Σ 1 / (k + rank_i(d)). rankings: 엔진 이름 → [(chunkId, 1부터 시작하는 순위)].

    같은 엔진 안의 중복은 가장 좋은 순위 하나만 쓴다. 동점은 (최고 순위, chunkId) 순으로 고정한다.
    """
    if k < 1:
        raise ValueError("k must be >= 1")
    best: dict[str, dict[str, int]] = {}
    for engine, items in rankings.items():
        for cid, rank in items:
            if not isinstance(rank, int) or isinstance(rank, bool) or rank < 1:
                raise ValueError("rank must be an integer >= 1")
            ranks = best.setdefault(cid, {})
            ranks[engine] = min(rank, ranks.get(engine, rank))
    fused = [FusedItem(cid, sum(1.0 / (k + r) for r in ranks.values()), ranks) for cid, ranks in best.items()]
    return sorted(fused, key=lambda f: (-f.score, min(f.ranks.values()), f.chunk_id))
