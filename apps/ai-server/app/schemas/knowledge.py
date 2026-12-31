"""STEP 16 Knowledge AI 내부 계약(NestJS ↔ FastAPI).

- FastAPI는 PostgreSQL에 접근하지 않는다. NestJS가 권한을 확인한 문서·후보만 요청 본문으로 전달한다.
- 응답의 인용문은 원문에서 다시 잘라 낸 글자이고, 위치는 문서 버전 원문 기준이다(페이지는 NestJS가 저장된 위치로 계산).
- 검증에서 탈락한 주장은 문장을 돌려주지 않고 사유만 돌려준다.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import Field, StringConstraints, model_validator

from app.schemas.contracts import ContractModel
from app.schemas.therapy_note import LlmProviderInfo

Sha256Hex = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
ReasonCode = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")]
StorageKey = Annotated[str, Field(pattern=r"^organizations/[0-9a-f-]{36}/files/[0-9a-f-]{36}$", max_length=200)]
RagModelId = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9.-]{1,79}$")]
RequestIdStr = Annotated[str, Field(pattern=r"^[A-Za-z0-9._:-]{8,128}$")]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Question = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=500)]
Offset = Annotated[int, Field(ge=0)]
Rank = Annotated[int, Field(ge=1, le=1000)]
SourceFormat = Literal["PDF", "MARKDOWN", "TXT"]
ChunkStrategyLiteral = Literal["FIXED_TOKEN", "PARAGRAPH", "SECTION"]
RetrievalStrategyLiteral = Literal["DENSE_ONLY", "LEXICAL_ONLY", "HYBRID_RRF", "HYBRID_RRF_RERANK"]
KnowledgeAnswerStatus = Literal[
    "ANSWERED",
    "PARTIAL_ANSWER",
    "INSUFFICIENT_EVIDENCE",
    "CONFLICTING_EVIDENCE",
    "UNSUPPORTED_QUESTION",
    "GENERATION_FAILED",
]
MAX_CANDIDATES = 60


class KnowledgeFileRef(ContractModel):
    bucket: Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")]
    key: StorageKey
    size_bytes: Annotated[int, Field(ge=1)]
    sha256: Sha256Hex
    mime_type: Annotated[str, Field(min_length=3, max_length=127)]


class ChunkingOptions(ContractModel):
    strategy: ChunkStrategyLiteral
    size: Annotated[int, Field(ge=32, le=2048)]
    overlap: Annotated[int, Field(ge=0, le=512)]


class KnowledgeProcessRequest(ContractModel):
    schema_version: Literal["1.0"]
    request_id: RequestIdStr | None = None
    organization_id: UUID
    document_version_id: UUID
    title: Title
    source_format: SourceFormat
    file: KnowledgeFileRef
    # 비우면 서버 기본 설정(retrieval_config.json)
    chunking: ChunkingOptions | None = None
    embedding_model_id: RagModelId


class PageSpan(ContractModel):
    page_number: Annotated[int, Field(ge=1)]
    start: Offset
    end: Offset


class KnowledgeChunkOut(ContractModel):
    index: Annotated[int, Field(ge=0)]
    content: Annotated[str, Field(min_length=1)]
    search_text: Annotated[str, Field(min_length=1)]
    source_start: Offset
    source_end: Offset
    page_start: Annotated[int, Field(ge=1)] | None
    page_end: Annotated[int, Field(ge=1)] | None
    section_path: list[str]
    token_count: Annotated[int, Field(ge=1)]
    content_hash: Sha256Hex


class KnowledgeProcessResponse(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    document_version_id: UUID
    parser_name: str
    parser_version: str
    normalizer_version: str
    chunker_version: str
    chunking: ChunkingOptions
    chunking_config_hash: Sha256Hex
    source_text_sha256: Sha256Hex
    character_count: Annotated[int, Field(ge=1)]
    page_count: Annotated[int, Field(ge=1)] | None
    pages: list[PageSpan]
    section_count: Annotated[int, Field(ge=0)]
    chunks: Annotated[list[KnowledgeChunkOut], Field(min_length=1)]
    warnings: list[ReasonCode]
    timings: dict[str, float]


class KnowledgeEmbeddingRequest(ContractModel):
    schema_version: Literal["1.0"]
    request_id: RequestIdStr | None = None
    model_id: RagModelId
    # 호출자가 기대하는 모델 키(id@revision). 서버 모델과 다르면 거부한다 — 다른 모델의 벡터가 섞이지 않게
    expected_model_key: Annotated[str, Field(max_length=120)] | None = None
    purpose: Literal["QUERY", "PASSAGE"]
    texts: Annotated[
        list[Annotated[str, StringConstraints(min_length=1, max_length=8000)]], Field(min_length=1, max_length=32)
    ]


class KnowledgeEmbeddingResponse(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    model_id: RagModelId
    model_key: str
    dimension: Annotated[int, Field(ge=1)]
    normalized: Literal[True]
    vectors: list[list[float]]
    duration_ms: Annotated[float, Field(ge=0)]


class KnowledgeCandidateIn(ContractModel):
    chunk_id: UUID
    document_id: UUID
    document_version_id: UUID
    title: Title
    section_path: Annotated[list[Annotated[str, Field(max_length=300)]], Field(max_length=10)]
    content: Annotated[str, Field(min_length=1, max_length=20_000)]
    source_start: Offset
    source_end: Offset
    page_start: Annotated[int, Field(ge=1)] | None = None
    page_end: Annotated[int, Field(ge=1)] | None = None
    dense_rank: Rank | None = None
    dense_score: float | None = None
    lexical_rank: Rank | None = None
    lexical_score: float | None = None

    @model_validator(mode="after")
    def _ranked(self) -> Self:
        if self.dense_rank is None and self.lexical_rank is None:
            raise ValueError("candidate must have at least one rank")
        if self.source_end <= self.source_start:
            raise ValueError("source span must not be empty")
        return self


class KnowledgeRankRequest(ContractModel):
    schema_version: Literal["1.0"]
    request_id: RequestIdStr | None = None
    question: Question
    strategy: RetrievalStrategyLiteral | None = None
    embedding_model_key: Annotated[str, Field(max_length=120)] | None = None
    final_top: Annotated[int, Field(ge=1, le=20)] | None = None
    candidates: Annotated[list[KnowledgeCandidateIn], Field(max_length=MAX_CANDIDATES)]

    @model_validator(mode="after")
    def _unique(self) -> Self:
        if len({c.chunk_id for c in self.candidates}) != len(self.candidates):
            raise ValueError("duplicated chunkId")
        return self


class RankedItem(ContractModel):
    chunk_id: UUID
    rank: Rank
    dense_rank: Rank | None
    dense_score: float | None
    lexical_rank: Rank | None
    lexical_score: float | None
    rrf_score: float | None
    fused_rank: Rank | None
    reranker_score: float | None
    source_id: str | None = None
    excluded_reason: ReasonCode | None = None


class RetrievalMetadata(ContractModel):
    requested_strategy: RetrievalStrategyLiteral
    retrieval_strategy: RetrievalStrategyLiteral
    retrieval_config_version: str
    embedding_model_key: str | None
    reranker_model_key: str | None
    dense_candidate_count: Annotated[int, Field(ge=0)]
    lexical_candidate_count: Annotated[int, Field(ge=0)]
    fused_candidate_count: Annotated[int, Field(ge=0)]
    final_context_count: Annotated[int, Field(ge=0)]
    context_token_estimate: Annotated[int, Field(ge=0)]
    fusion_ms: Annotated[float, Field(ge=0)]
    reranking_ms: Annotated[float, Field(ge=0)]
    evidence_weak: bool
    warnings: list[ReasonCode]


class KnowledgeRankResponse(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    items: list[RankedItem]
    retrieval: RetrievalMetadata


class KnowledgeAnswerRequest(KnowledgeRankRequest):
    organization_id: UUID
    question_id: UUID
    llm_model_id: Annotated[str, Field(min_length=1, max_length=80)]
    prompt_version: Annotated[str, Field(pattern=r"^rag-answer-v\d+$")]


class KnowledgeCitationOut(ContractModel):
    source_id: Annotated[str, Field(pattern=r"^S[1-9]\d?$")]
    chunk_id: UUID
    document_id: UUID
    document_version_id: UUID
    integrity: Literal["VERIFIED", "AMBIGUOUS"]
    quote: Annotated[str, Field(min_length=1, max_length=2000)]
    source_start: Offset | None
    source_end: Offset | None

    @model_validator(mode="after")
    def _located(self) -> Self:
        if (self.integrity == "VERIFIED") != (self.source_start is not None and self.source_end is not None):
            raise ValueError("only VERIFIED citations carry offsets")
        return self


class KnowledgeClaimOut(ContractModel):
    claim_id: Annotated[str, Field(pattern=r"^claim-[1-9]\d?$")]
    text: Annotated[str, Field(min_length=1, max_length=400)]
    citations: Annotated[list[KnowledgeCitationOut], Field(min_length=1, max_length=3)]
    text_overlap: Annotated[float, Field(ge=0, le=1)]
    review_flags: list[ReasonCode]


class KnowledgeConflictOut(ContractModel):
    kind: Literal["NUMERIC_MISMATCH"]
    sides: Annotated[list[KnowledgeCitationOut], Field(min_length=2, max_length=2)]


class RejectedClaimOut(ContractModel):
    reasons: Annotated[list[ReasonCode], Field(min_length=1)]


class RagTokenUsage(ContractModel):
    prompt_tokens: Annotated[int, Field(ge=0)] | None
    completion_tokens: Annotated[int, Field(ge=0)] | None


class KnowledgeAnswerResponse(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    question_id: UUID
    pipeline_name: Literal["knowledge-answer-generation"] = "knowledge-answer-generation"
    pipeline_version: str
    status: KnowledgeAnswerStatus
    status_reason: ReasonCode | None
    claims: Annotated[list[KnowledgeClaimOut], Field(max_length=6)]
    conflicts: list[KnowledgeConflictOut]
    limitations: Annotated[list[Annotated[str, Field(max_length=300)]], Field(max_length=3)]
    rejected_claims: list[RejectedClaimOut]
    retrieval: RetrievalMetadata | None
    items: list[RankedItem]
    # LLM을 호출하지 않았으면 null
    provider: LlmProviderInfo | None
    prompt_version: str
    prompt_hash: Sha256Hex
    generation_config: dict[str, Any]
    schema_retry_count: Annotated[int, Field(ge=0)]
    token_usage: RagTokenUsage | None
    timings: dict[str, float]

    @model_validator(mode="after")
    def _consistency(self) -> Self:
        ids = [c.claim_id for c in self.claims]
        if len(set(ids)) != len(ids):
            raise ValueError("claimId must be unique")
        answered = self.status in ("ANSWERED", "PARTIAL_ANSWER", "CONFLICTING_EVIDENCE")
        if answered != bool(self.claims):
            raise ValueError("claims must exist only for answered statuses")
        for c in self.claims:
            if not any(x.integrity == "VERIFIED" for x in c.citations):
                raise ValueError("every claim needs a verified citation")
        return self


class KnowledgeModelState(ContractModel):
    model_id: RagModelId
    model_key: str
    kind: Literal["EMBEDDING", "RERANKER"]
    license: str
    dimension: int | None
    max_sequence_length: int
    installed: bool
    loaded: bool
    active: bool


class KnowledgeModelsResponse(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    enabled: bool
    retrieval_config_version: str
    chunking: ChunkingOptions
    strategy: RetrievalStrategyLiteral
    reranker_enabled: bool
    prompt_version: str
    llm_available: bool
    llm_unavailable_reason: str | None
    llm_model_id: str
    models: list[KnowledgeModelState]


KNOWLEDGE_CONTRACT_MODELS: dict[str, type[ContractModel]] = {
    "KnowledgeProcessRequest": KnowledgeProcessRequest,
    "KnowledgeProcessResponse": KnowledgeProcessResponse,
    "KnowledgeEmbeddingRequest": KnowledgeEmbeddingRequest,
    "KnowledgeEmbeddingResponse": KnowledgeEmbeddingResponse,
    "KnowledgeRankRequest": KnowledgeRankRequest,
    "KnowledgeRankResponse": KnowledgeRankResponse,
    "KnowledgeAnswerRequest": KnowledgeAnswerRequest,
    "KnowledgeAnswerResponse": KnowledgeAnswerResponse,
    "KnowledgeModelsResponse": KnowledgeModelsResponse,
}
