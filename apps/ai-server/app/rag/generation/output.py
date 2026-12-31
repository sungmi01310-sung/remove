"""파이프라인 상태 → 내부 계약 응답 변환."""

from __future__ import annotations

from uuid import UUID

from app.llm.providers import GenerationConfig, ProviderIdentity
from app.rag.citations.validator import CitationCheck
from app.rag.contexts.builder import BuiltContext, ContextSource
from app.rag.generation.pipeline import PIPELINE_VERSION, AnswerState
from app.rag.generation.prompts import RagPrompt
from app.rag.retrieval.ranking import RankingResult
from app.schemas.knowledge import (
    KnowledgeAnswerResponse,
    KnowledgeCitationOut,
    KnowledgeClaimOut,
    KnowledgeConflictOut,
    RagTokenUsage,
    RankedItem,
    RejectedClaimOut,
    RetrievalMetadata,
)
from app.schemas.therapy_note import LlmProviderInfo


def ranked_items(result: RankingResult, ctx: BuiltContext | None) -> list[RankedItem]:
    sid = {s.candidate.chunk_id: s.source_id for s in ctx.sources} if ctx else {}
    why = {e.chunk_id: e.reason for e in ctx.excluded} if ctx else {}
    return [
        RankedItem(
            chunk_id=UUID(r.candidate.chunk_id),
            rank=r.rank,
            dense_rank=r.candidate.dense_rank,
            dense_score=r.candidate.dense_score,
            lexical_rank=r.candidate.lexical_rank,
            lexical_score=r.candidate.lexical_score,
            rrf_score=r.rrf_score,
            fused_rank=r.fused_rank,
            reranker_score=r.reranker_score,
            source_id=sid.get(r.candidate.chunk_id),
            excluded_reason=why.get(r.candidate.chunk_id),
        )
        for r in result.items
    ]


def retrieval_metadata(
    result: RankingResult,
    ctx: BuiltContext | None,
    config_version: str,
    embedding_key: str | None,
    reranker_key: str | None,
    weak: bool,
) -> RetrievalMetadata:
    return RetrievalMetadata(
        requested_strategy=result.requested_strategy,
        retrieval_strategy=result.executed_strategy,
        retrieval_config_version=config_version,
        embedding_model_key=embedding_key,
        reranker_model_key=reranker_key,
        dense_candidate_count=result.dense_count,
        lexical_candidate_count=result.lexical_count,
        fused_candidate_count=result.fused_count,
        final_context_count=len(ctx.sources) if ctx else 0,
        context_token_estimate=ctx.tokens if ctx else 0,
        fusion_ms=result.fusion_ms,
        reranking_ms=result.rerank_ms,
        evidence_weak=weak,
        warnings=list(result.warnings),
    )


def _citation(c: CitationCheck) -> KnowledgeCitationOut:
    assert c.source is not None  # noqa: S101 - REJECTED가 아니면 항상 출처가 있다
    cand = c.source.candidate
    return KnowledgeCitationOut(
        source_id=c.source_id,
        chunk_id=UUID(cand.chunk_id),
        document_id=UUID(cand.document_id),
        document_version_id=UUID(cand.document_version_id),
        integrity=c.status,  # type: ignore[arg-type]
        quote=c.quote,
        source_start=c.start,
        source_end=c.end,
    )


def _side(src: ContextSource, span: tuple[int, int]) -> KnowledgeCitationOut:
    c = src.candidate
    s, e = span
    return KnowledgeCitationOut(
        source_id=src.source_id,
        chunk_id=UUID(c.chunk_id),
        document_id=UUID(c.document_id),
        document_version_id=UUID(c.document_version_id),
        integrity="VERIFIED",
        quote=c.content[s:e],
        source_start=c.source_start + s,
        source_end=c.source_start + e,
    )


def build_response(
    question_id: UUID,
    state: AnswerState,
    identity: ProviderIdentity | None,
    prompt: RagPrompt,
    gen: GenerationConfig,
    config_version: str,
    embedding_key: str | None,
    reranker_key: str | None,
) -> KnowledgeAnswerResponse:
    ok = [v for v in state.verdicts if v.accepted]
    provider = None
    if identity is not None:
        provider = LlmProviderInfo(
            provider_type=identity.provider_type,  # type: ignore[arg-type]
            model_id=identity.model_id,
            upstream_model=identity.upstream_model,
            model_digest=identity.model_digest,
            runtime_version=identity.runtime_version,
            is_mock=identity.is_mock,
        )
    r = state.ranking
    return KnowledgeAnswerResponse(
        question_id=question_id,
        pipeline_version=PIPELINE_VERSION,
        status=state.status,  # type: ignore[arg-type]
        status_reason=state.reason,
        claims=[
            KnowledgeClaimOut(
                claim_id=f"claim-{i + 1}",
                text=v.text,
                citations=[_citation(c) for c in v.citations if c.status != "REJECTED"],
                text_overlap=v.support_overlap,
                review_flags=v.review_flags,
            )
            for i, v in enumerate(ok)
        ],
        conflicts=[
            KnowledgeConflictOut(kind="NUMERIC_MISMATCH", sides=[_side(c.a, c.a_span), _side(c.b, c.b_span)])
            for c in state.conflicts
        ],
        limitations=state.limitations,
        rejected_claims=[RejectedClaimOut(reasons=v.reject_reasons) for v in state.verdicts if not v.accepted],
        retrieval=retrieval_metadata(
            r, state.context, config_version, embedding_key, reranker_key, state.reason == "RETRIEVAL_SCORE_LOW"
        )
        if r
        else None,
        items=ranked_items(r, state.context) if r else [],
        provider=provider,
        prompt_version=prompt.version,
        prompt_hash=prompt.sha256,
        generation_config=gen.as_dict(),
        schema_retry_count=state.schema_retries,
        token_usage=RagTokenUsage(prompt_tokens=state.prompt_tokens, completion_tokens=state.completion_tokens)
        if state.llm_called
        else None,
        timings={"llmMs": round(state.llm_ms, 1), "totalMs": state.total_ms},
    )
