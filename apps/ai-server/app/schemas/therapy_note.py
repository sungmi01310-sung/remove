"""STEP 15 LLM 치료 일지 초안 계약(NOTE_GENERATION — therapy-note-generation 엔진).

설계 원칙(문서 115~117):
- 입력은 치료사가 확정(FINALIZED)한 Reviewed Transcript의 세그먼트(번호·화자 라벨·문장)만이다.
  환자 이름·연락처·이메일·주소·주민번호·로그인 정보·Token은 계약에 없다(extra="forbid").
- 2단계 생성: (1) LLM이 원문 근거(segmentIndex + 원문 인용)가 있는 사실만 구조화 추출
  (2) 서버가 검증(근거·좌우·부정·숫자·의료 판단·모순)을 통과한 사실로 SOAP 초안을 결정적으로 조립.
- 원문에 없는 항목은 NOT_DOCUMENTED(확인 필요)로 남긴다. 통증 점수가 없으면 null(0으로 바꾸지 않음).
- 결과는 항상 초안(draft=true, reviewRequired=true)이며 치료사 검토·확정 전에는 의료 기록이 아니다.
- Mock Provider 결과는 provider.isMock=true이며 실제 모델 버전(digest)을 붙이지 않는다.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import Field, model_validator

from app.schemas.contracts import ContractModel

Sha256 = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Code = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")]
LlmModelId = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9.\-]{1,62}[a-z0-9]$")]
SpeakerLabel = Literal["THERAPIST", "PATIENT", "OTHER", "UNKNOWN"]
FactCategory = Literal[
    "CHIEF_COMPLAINT",
    "SYMPTOM",
    "PAIN",
    "FUNCTIONAL_LIMITATION",
    "DAILY_ACTIVITY",
    "HOME_EXERCISE_ADHERENCE",
    "PATIENT_GOAL",
    "MEDICATION_MENTIONED",
    "EXERCISE_PERFORMED",
    "THERAPIST_OBSERVATION",
    "MEASUREMENT_STATED",
    "THERAPIST_ASSESSMENT_STATED",
    "THERAPIST_INSTRUCTION",
    "FOLLOW_UP",
]
Laterality = Literal["LEFT", "RIGHT", "BILATERAL", "NOT_STATED"]
FactSpeaker = Literal["PATIENT", "THERAPIST", "UNKNOWN"]
SectionStatus = Literal["DOCUMENTED", "NOT_DOCUMENTED"]

MAX_SEGMENTS = 5000
MAX_SEGMENT_TEXT = 4000


class NoteSegmentIn(ContractModel):
    segment_index: Annotated[int, Field(ge=0)]
    speaker_label: SpeakerLabel
    text: Annotated[str, Field(min_length=0, max_length=MAX_SEGMENT_TEXT)]
    start_ms: Annotated[int, Field(ge=0)] | None = None
    end_ms: Annotated[int, Field(ge=0)] | None = None


class NoteGenerationInput(ContractModel):
    """Worker가 확정 전사본에서 만든 최소 입력. inputHash는 AI 서버가 다시 계산해 일치해야 실행한다."""

    consultation_id: UUID
    transcript_id: UUID
    transcript_revision: Annotated[int, Field(ge=0)]
    review_status: Literal["FINALIZED"]
    transcript_language: Literal["ko"]
    model_id: LlmModelId
    prompt_version: Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9.\-]{1,38}[a-z0-9]$")]
    input_hash: Sha256
    segments: Annotated[list[NoteSegmentIn], Field(min_length=1, max_length=MAX_SEGMENTS)]

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        idx = [s.segment_index for s in self.segments]
        if idx != sorted(set(idx)):
            raise ValueError("segmentIndex must be unique and ascending")
        return self


class EvidenceSpan(ContractModel):
    segment_index: Annotated[int, Field(ge=0)]
    quote: Annotated[str, Field(min_length=1, max_length=500)]


class ExtractedFact(ContractModel):
    fact_id: Annotated[str, Field(pattern=r"^F[0-9]{3,4}$")]
    category: FactCategory
    statement: Annotated[str, Field(min_length=1, max_length=500)]
    body_part: Annotated[str, Field(max_length=40)] | None
    laterality: Laterality
    negated: bool
    # 원문에 숫자로 명시된 경우만(0~10). 없으면 null — 0으로 대체하지 않는다.
    pain_score: Annotated[int, Field(ge=0, le=10)] | None
    speaker: FactSpeaker
    evidence: Annotated[list[EvidenceSpan], Field(min_length=1, max_length=8)]
    validation_status: Literal["ACCEPTED", "NEEDS_REVIEW"]
    validation_flags: list[Code]


class RejectedFact(ContractModel):
    """검증을 통과하지 못해 SOAP에 넣지 않은 LLM 추출 후보(치료사 확인용)."""

    category: FactCategory | None
    statement: Annotated[str, Field(max_length=500)]
    evidence: Annotated[list[EvidenceSpan], Field(max_length=8)]
    reasons: Annotated[list[Code], Field(min_length=1)]


class SoapItemOut(ContractModel):
    text: Annotated[str, Field(min_length=1, max_length=600)]
    fact_ids: Annotated[list[str], Field(min_length=1)]
    evidence: Annotated[list[EvidenceSpan], Field(min_length=1)]
    needs_review: bool


class SoapSectionOut(ContractModel):
    status: SectionStatus
    items: list[SoapItemOut]

    @model_validator(mode="after")
    def _status(self) -> Self:
        if (self.status == "DOCUMENTED") != bool(self.items):
            raise ValueError("DOCUMENTED requires items; NOT_DOCUMENTED requires none")
        return self


class SoapDraft(ContractModel):
    subjective: SoapSectionOut
    objective: SoapSectionOut
    assessment: SoapSectionOut
    plan: SoapSectionOut


class LlmProviderInfo(ContractModel):
    provider_type: Literal["OLLAMA", "MOCK"]
    model_id: LlmModelId
    upstream_model: Annotated[str, Field(max_length=120)] | None
    # Ollama가 보고한 모델 digest. Mock은 항상 null(실제 모델 버전을 붙이지 않음)
    model_digest: Sha256 | None
    runtime_version: Annotated[str, Field(max_length=40)] | None
    is_mock: bool

    @model_validator(mode="after")
    def _mock(self) -> Self:
        if self.is_mock != (self.provider_type == "MOCK"):
            raise ValueError("isMock must match providerType")
        if self.is_mock and self.model_digest is not None:
            raise ValueError("mock output must not carry a model digest")
        return self


class TokenUsage(ContractModel):
    # Provider가 실제로 보고한 값만(합계). 보고하지 않으면 null — 임의 값을 만들지 않는다.
    prompt_tokens: Annotated[int, Field(ge=0)] | None
    completion_tokens: Annotated[int, Field(ge=0)] | None
    # 생성 전 예산 계산용 추정치(UTF-8 byte 기반). 실제 Token 수가 아니다.
    estimated_input_tokens: Annotated[int, Field(ge=0)]
    estimation_method: Literal["UTF8_BYTES_DIV_2"]


class InputFlag(ContractModel):
    segment_index: Annotated[int, Field(ge=0)]
    flag: Code


class ValidationSummary(ContractModel):
    candidate_fact_count: Annotated[int, Field(ge=0)]
    accepted_fact_count: Annotated[int, Field(ge=0)]
    needs_review_fact_count: Annotated[int, Field(ge=0)]
    rejected_fact_count: Annotated[int, Field(ge=0)]
    unsupported_claim_count: Annotated[int, Field(ge=0)]
    critical_mismatch_count: Annotated[int, Field(ge=0)]
    contradiction_count: Annotated[int, Field(ge=0)]
    schema_retry_count: Annotated[int, Field(ge=0)]
    cited_segment_count: Annotated[int, Field(ge=0)]


class TherapyNoteGenerationOutput(ContractModel):
    schema_version: Literal["1.0"]
    engine_name: Literal["therapy-note-generation"]
    engine_version: Annotated[str, Field(max_length=40)]
    consultation_id: UUID
    transcript_id: UUID
    transcript_revision: Annotated[int, Field(ge=0)]
    input_hash: Sha256
    provider: LlmProviderInfo
    prompt_template_id: Literal["therapy-note-extraction"]
    prompt_version: Annotated[str, Field(max_length=40)]
    prompt_hash: Sha256
    generation_config: dict[str, Any]
    generation_config_hash: Sha256
    chunk_count: Annotated[int, Field(ge=1)]
    llm_call_count: Annotated[int, Field(ge=1)]
    token_usage: TokenUsage
    facts: list[ExtractedFact]
    rejected_facts: list[RejectedFact]
    soap: SoapDraft
    input_flags: list[InputFlag]
    warnings: list[Code]
    validation_summary: ValidationSummary
    timings: dict[str, float]
    review_required: Literal[True]
    draft: Literal[True]

    @model_validator(mode="after")
    def _consistency(self) -> Self:
        ids = {f.fact_id for f in self.facts}
        if len(ids) != len(self.facts):
            raise ValueError("factId must be unique")
        for sec in (self.soap.subjective, self.soap.objective, self.soap.assessment, self.soap.plan):
            for item in sec.items:
                if not set(item.fact_ids) <= ids:
                    raise ValueError("SOAP item references unknown factId")
        return self
