"""검색 전략 실행: 서버가 권한을 확인해 넘긴 후보만 순위를 다시 정한다(DB·다른 문서에 접근하지 않음)."""

from __future__ import annotations

import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

from app.rag.errors import RagInputInvalid
from app.rag.reranking.provider import RerankerProvider
from app.rag.retrieval.fusion import reciprocal_rank_fusion

RetrievalStrategy = Literal["DENSE_ONLY", "LEXICAL_ONLY", "HYBRID_RRF", "HYBRID_RRF_RERANK"]


@dataclass(frozen=True)
class Candidate:
    chunk_id: str
    document_id: str
    document_version_id: str
    title: str
    section_path: tuple[str, ...]
    content: str
    source_start: int
    source_end: int
    page_start: int | None = None
    page_end: int | None = None
    dense_rank: int | None = None
    dense_score: float | None = None
    lexical_rank: int | None = None
    lexical_score: float | None = None

    @property
    def passage(self) -> str:
        head = " > ".join([self.title, *self.section_path])
        return f"{head}\n{' '.join(self.content.split())}"


@dataclass(frozen=True)
class RankedCandidate:
    candidate: Candidate
    rank: int
    rrf_score: float | None = None
    fused_rank: int | None = None
    reranker_score: float | None = None


@dataclass
class RankingResult:
    items: list[RankedCandidate]
    requested_strategy: RetrievalStrategy
    executed_strategy: RetrievalStrategy
    dense_count: int
    lexical_count: int
    fused_count: int
    fusion_ms: float
    rerank_ms: float
    warnings: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class RankingConfig:
    strategy: RetrievalStrategy
    rrf_k: int = 60
    fused_top: int = 15
    rerank_top: int = 15
    final_top: int = 5


def rank_candidates(
    query: str, candidates: Sequence[Candidate], cfg: RankingConfig, reranker: RerankerProvider | None
) -> RankingResult:
    by_id = {c.chunk_id: c for c in candidates}
    if len(by_id) != len(candidates):
        raise RagInputInvalid("CANDIDATE_DUPLICATED")
    dense = [(c.chunk_id, c.dense_rank) for c in candidates if c.dense_rank is not None]
    lexical = [(c.chunk_id, c.lexical_rank) for c in candidates if c.lexical_rank is not None]
    t0 = time.perf_counter()
    if cfg.strategy == "DENSE_ONLY":
        rankings = {"dense": dense}
    elif cfg.strategy == "LEXICAL_ONLY":
        rankings = {"lexical": lexical}
    else:
        rankings = {"dense": dense, "lexical": lexical}
    fused = reciprocal_rank_fusion(rankings, cfg.rrf_k)
    fusion_ms = (time.perf_counter() - t0) * 1000
    hybrid = cfg.strategy in ("HYBRID_RRF", "HYBRID_RRF_RERANK")
    rows = [
        RankedCandidate(by_id[f.chunk_id], i + 1, f.score if hybrid else None, i + 1 if hybrid else None)
        for i, f in enumerate(fused[: cfg.fused_top])
    ]
    executed = cfg.strategy
    warnings: list[str] = []
    rerank_ms = 0.0
    if cfg.strategy == "HYBRID_RRF_RERANK":
        if reranker is None:
            # 숨기지 않고 실제로 실행한 전략을 남긴다
            executed = "HYBRID_RRF"
            warnings.append("RERANKER_DISABLED")
        elif rows:
            t0 = time.perf_counter()
            head = rows[: cfg.rerank_top]
            scores = reranker.score(query, [r.candidate.passage for r in head])
            rerank_ms = (time.perf_counter() - t0) * 1000
            order = sorted(range(len(head)), key=lambda i: (-scores[i], head[i].rank))
            rows = [
                RankedCandidate(head[i].candidate, n + 1, head[i].rrf_score, head[i].fused_rank, scores[i])
                for n, i in enumerate(order)
            ]
    return RankingResult(
        rows[: cfg.final_top],
        cfg.strategy,
        executed,
        len(dense),
        len(lexical),
        len(fused),
        round(fusion_ms, 3),
        round(rerank_ms, 1),
        warnings,
    )
