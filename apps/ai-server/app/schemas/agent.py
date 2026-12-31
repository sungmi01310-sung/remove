"""STEP 17 AI Copilot 내부 계약(NestJS ↔ FastAPI).

- FastAPI는 임상 테이블에 접근하지 않는다. 기록은 NestJS Gateway가 권한·동의를 확인한 뒤 근거 형태로만 준다.
- 환자·기관·역할은 이 계약에 없다. 모델이 만든 Tool 인자에 넣으면 스키마에서 거부된다.
- capabilityToken은 한 번의 실행 시도에만 유효하며 State·Checkpoint·로그에 남기지 않는다.
"""

from __future__ import annotations

from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import Field, StringConstraints, model_validator

from app.schemas.contracts import ContractModel
from app.schemas.therapy_note import LlmProviderInfo

AgentIntent = Literal[
    "GENERAL_KNOWLEDGE_SEARCH",
    "PATIENT_OVERVIEW",
    "POSTURE_COMPARISON",
    "MOTION_RECORD_SUMMARY",
    "GAIT_COMPARISON",
    "CONSULTATION_SUMMARY",
    "SOAP_SUMMARY",
    "PREPARE_CONSULTATION",
    "DATA_QUALITY_CHECK",
    "COMBINED_REVIEW",
    "UNSUPPORTED_REQUEST",
    "AMBIGUOUS_REQUEST",
]
AgentSkill = Literal["PATIENT_RECORD", "MOTION_ANALYSIS", "CONSULTATION", "KNOWLEDGE_RAG"]
AgentPeriod = Literal["LAST_7_DAYS", "LAST_14_DAYS", "LAST_30_DAYS", "LAST_90_DAYS", "LAST_180_DAYS", "LAST_365_DAYS"]
AgentEvidenceType = Literal[
    "PATIENT_RECORD",
    "POSTURE_MEASUREMENT",
    "MOTION_MEASUREMENT",
    "GAIT_MEASUREMENT",
    "EXERCISE_RECORD",
    "REVIEWED_TRANSCRIPT",
    "CONFIRMED_SOAP",
    "KNOWLEDGE_DOCUMENT",
]
AgentAttribution = Literal[
    "PATIENT_REPORTED", "THERAPIST_OBSERVED", "THERAPIST_DOCUMENTED", "MEASURED_RESULT", "UNKNOWN_SOURCE"
]
AgentOutcome = Literal["ANSWERED", "PARTIAL", "INSUFFICIENT_EVIDENCE", "NEEDS_CLARIFICATION", "UNSUPPORTED"]
AgentOutputType = Literal[
    "PATIENT_OVERVIEW",
    "MEASUREMENT_COMPARISON",
    "CONSULTATION_BRIEF",
    "RECORD_SUMMARY",
    "DATA_QUALITY_REPORT",
    "KNOWLEDGE_REFERENCE",
]
AgentSectionType = Literal[
    "RECORD_OVERVIEW",
    "MEASUREMENT_COMPARISON",
    "MEASUREMENT_HISTORY",
    "EXERCISE_HISTORY",
    "CONSULTATION_RECORD",
    "SOAP_RECORD",
    "KNOWLEDGE",
    "DATA_QUALITY",
    "CHECKLIST",
    "EXPERIMENTAL_REFERENCE",
]
AgentVerification = Literal[
    "SUPPORTED_BY_REFERENCE",
    "REVIEW_REQUIRED",
    "UNSUPPORTED",
    "INVALID_CITATION",
    "NUMERIC_MISMATCH",
    "STALE_SOURCE",
    "SOURCE_ACCESS_REVOKED",
]
AgentErrorCode = Literal[
    "AGENT_MODEL_UNAVAILABLE",
    "AGENT_PLAN_INVALID",
    "AGENT_TOOL_NOT_FOUND",
    "AGENT_TOOL_ARGUMENT_INVALID",
    "AGENT_TOOL_TIMEOUT",
    "AGENT_TOOL_FAILED",
    "AGENT_TOOL_ACCESS_DENIED",
    "AGENT_CONSENT_REVOKED",
    "AGENT_CONTEXT_INVALID",
    "AGENT_EVIDENCE_STALE",
    "AGENT_VALIDATION_FAILED",
    "AGENT_BUDGET_EXCEEDED",
    "AGENT_CHECKPOINT_FAILED",
    "AGENT_CHECKPOINT_INCOMPATIBLE",
    "AGENT_REVIEW_CONFLICT",
    "AGENT_RUN_CANCELLED",
]

Sha256Hex = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
EvidenceId = Annotated[str, Field(pattern=r"^E[0-9]{3,6}$")]
ToolCallId = Annotated[str, Field(pattern=r"^tc_[0-9a-f]{24}$")]
ReasonCode = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")]
Timestamp = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}T[0-9:.]+(?:Z|[+-]\d{2}:\d{2})$", max_length=40)]
DateOnly = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")]
ToolName = Annotated[str, Field(pattern=r"^[a-z][a-z_]{2,59}$")]
ClaimText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=600)]


class AgentResumeDecision(ContractModel):
    review_id: UUID
    decision: Literal["APPROVE", "REQUEST_CHANGES", "REJECT"]
    draft_version: Annotated[int, Field(ge=1)]
    draft_content_hash: Sha256Hex


class AgentExecuteRequest(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    request_id: Annotated[str, Field(pattern=r"^[A-Za-z0-9._:-]{8,128}$")] | None = None
    mode: Literal["RUN", "RESUME"]
    run_id: UUID
    thread_id: UUID
    attempt_id: UUID
    # repr·검증 오류에 값이 나오지 않게 한다
    capability_token: Annotated[str, Field(min_length=32, max_length=128, repr=False)]
    graph_version: Annotated[str, Field(pattern=r"^\d+\.\d+\.\d+$", max_length=20)]
    resume: AgentResumeDecision | None = None

    @model_validator(mode="after")
    def _resume(self) -> Self:
        if (self.mode == "RESUME") != (self.resume is not None):
            raise ValueError("resume decision is required only for RESUME")
        return self


class AgentDraftRef(ContractModel):
    draft_id: UUID
    version: Annotated[int, Field(ge=1)]
    content_sha256: Sha256Hex
    evidence_snapshot_hash: Sha256Hex


class AgentUsage(ContractModel):
    graph_steps: Annotated[int, Field(ge=0)] = 0
    tool_calls: Annotated[int, Field(ge=0)] = 0
    llm_calls: Annotated[int, Field(ge=0)] = 0
    schema_retries: Annotated[int, Field(ge=0)] = 0
    repairs: Annotated[int, Field(ge=0)] = 0
    prompt_tokens: Annotated[int, Field(ge=0)] | None = None
    completion_tokens: Annotated[int, Field(ge=0)] | None = None
    llm_ms: Annotated[int, Field(ge=0)] = 0


class AgentExecuteResponse(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    run_id: UUID
    thread_id: UUID
    graph_version: str
    status: Literal["WAITING_FOR_REVIEW", "COMPLETED", "PARTIAL", "REJECTED", "FAILED"]
    outcome: AgentOutcome | None
    error_code: AgentErrorCode | None
    intent: AgentIntent | None
    intent_source: Literal["RULE", "LLM", "MEMORY"] | None
    route: Literal["FAST_PATH", "SUPERVISOR"] | None
    draft: AgentDraftRef | None
    usage: AgentUsage
    prompt_hashes: dict[str, Sha256Hex]
    provider: LlmProviderInfo | None

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if (self.status == "FAILED") != (self.error_code is not None):
            raise ValueError("errorCode is required only for FAILED")
        if self.status == "WAITING_FOR_REVIEW" and self.draft is None:
            raise ValueError("a draft is required for review")
        return self


class AgentRunContext(ContractModel):
    run_id: UUID
    thread_id: UUID
    request: Annotated[str, Field(min_length=1, max_length=500)]
    has_patient: bool
    scope_ref: Annotated[str, Field(pattern=r"^[0-9a-f]{16,64}$")]
    today: DateOnly
    include_experimental: bool
    allowed_skills: list[AgentSkill]
    change_request: Annotated[str, Field(max_length=500)] | None
    draft_version: Annotated[int, Field(ge=0)]


class AgentCalculation(ContractModel):
    calculation_id: Annotated[str, Field(max_length=80)]
    previous_value: float
    latest_value: float
    delta: float
    relative_change: float | None
    previous_recorded_at: Timestamp
    comparability: Literal["COMPARABLE", "COMPARISON_LIMITED"]
    reasons: list[ReasonCode]


class AgentEvidence(ContractModel):
    evidence_id: EvidenceId
    type: AgentEvidenceType
    scope_ref: str
    source_id: UUID
    source_version: Annotated[str, Field(max_length=80)]
    recorded_at: Timestamp | None
    quality_status: Annotated[str, Field(max_length=40)] | None
    review_status: Annotated[str, Field(max_length=40)] | None
    attribution: AgentAttribution
    metric_id: Annotated[str, Field(max_length=100)] | None
    label: Annotated[str, Field(max_length=200)]
    value: float | None
    unit: Annotated[str, Field(max_length=40)] | None
    calculation: AgentCalculation | None
    quote: Annotated[str, Field(max_length=2000)] | None
    speaker: Annotated[str, Field(max_length=40)] | None
    segment_index: Annotated[int, Field(ge=0)] | None
    start_ms: Annotated[int, Field(ge=0)] | None
    end_ms: Annotated[int, Field(ge=0)] | None
    document_id: UUID | None
    document_version_id: UUID | None
    chunk_id: UUID | None
    page: Annotated[int, Field(ge=1)] | None
    section_path: list[Annotated[str, Field(max_length=200)]]
    experimental: bool
    limitations: list[ReasonCode]
    content_hash: Sha256Hex


class AgentMissingRecord(ContractModel):
    kind: Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")]
    reason: Literal["NO_RECORD", "NOT_REVIEWED", "ONLY_ONE_RECORD", "NOT_COMPARABLE", "TOOL_FAILED"]
    detail: ReasonCode | None


class AgentToolResult(ContractModel):
    tool_call_id: ToolCallId
    tool_name: ToolName
    evidence: Annotated[list[AgentEvidence], Field(max_length=80)]
    missing: list[AgentMissingRecord]
    excluded: dict[ReasonCode, Annotated[int, Field(ge=0)]]
    limitations: list[ReasonCode]
    replayed: bool


class AgentClaim(ContractModel):
    claim_id: Annotated[str, Field(pattern=r"^C[0-9]{3}$")]
    text: ClaimText
    evidence_ids: Annotated[list[EvidenceId], Field(max_length=12)]
    origin: Literal["RULE", "LLM"]
    verification: AgentVerification
    flags: list[ReasonCode]


class AgentSection(ContractModel):
    type: AgentSectionType
    claims: Annotated[list[AgentClaim], Field(max_length=60)]


class AgentConflict(ContractModel):
    evidence_ids: list[EvidenceId]
    reason: ReasonCode


class AgentToolFailure(ContractModel):
    tool_name: ToolName
    error_code: ReasonCode


class AgentPeriodRange(ContractModel):
    start: DateOnly
    end: DateOnly


class AgentRemovedClaim(ContractModel):
    reasons: list[ReasonCode]


class AgentDraftContent(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    output_type: AgentOutputType
    title: Annotated[str, Field(min_length=1, max_length=120)]
    period: AgentPeriodRange | None
    sections: Annotated[list[AgentSection], Field(max_length=12)]
    missing_records: list[AgentMissingRecord]
    measurement_limitations: list[ReasonCode]
    conflicts: list[AgentConflict]
    tool_failures: list[AgentToolFailure]
    excluded: dict[ReasonCode, Annotated[int, Field(ge=0)]]
    removed_claims: list[AgentRemovedClaim]
    notice: Annotated[str, Field(max_length=300)] | None
    review_required: bool


class AgentTraceSpanIn(ContractModel):
    span_key: Annotated[str, Field(pattern=r"^[A-Za-z0-9:_.-]{3,120}$")]
    parent_key: Annotated[str, Field(max_length=120)] | None = None
    kind: Literal["NODE", "LLM"]
    name: Annotated[str, Field(max_length=60)]
    status: Literal["RUNNING", "COMPLETED", "FAILED", "INTERRUPTED"]
    started_at: Timestamp
    ended_at: Timestamp | None = None
    duration_ms: Annotated[int, Field(ge=0)] | None = None
    result_count: Annotated[int, Field(ge=0)] | None = None
    error_code: ReasonCode | None = None
    model_id: Annotated[str, Field(max_length=80)] | None = None
    prompt_version: Annotated[str, Field(max_length=40)] | None = None
    input_tokens: Annotated[int, Field(ge=0)] | None = None
    output_tokens: Annotated[int, Field(ge=0)] | None = None
    retry_count: Annotated[int, Field(ge=0)] = 0


class AgentThreadsDeleteRequest(ContractModel):
    thread_ids: Annotated[list[UUID], Field(min_length=1, max_length=200)]


class AgentThreadsDeleteResponse(ContractModel):
    deleted: Annotated[int, Field(ge=0)]


class AgentStatusResponse(ContractModel):
    enabled: bool
    graph_version: str
    checkpointer: Literal["READY", "UNAVAILABLE"]
    checkpoint_count: Annotated[int, Field(ge=0)] | None
    llm_available: bool
    llm_model_id: str | None
    reason: ReasonCode | None


# TS 키 동기화 검사 대상(packages/shared-types/src/agent.ts AGENT_CONTRACT_KEYS)
AGENT_CONTRACT_MODELS: dict[str, type[ContractModel]] = {
    "AgentExecuteRequest": AgentExecuteRequest,
    "AgentExecuteResponse": AgentExecuteResponse,
    "AgentRunContext": AgentRunContext,
    "AgentToolResult": AgentToolResult,
    "AgentDraftContent": AgentDraftContent,
    "AgentTraceSpanIn": AgentTraceSpanIn,
}
