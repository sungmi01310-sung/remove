"""LLM이 채우는 답변 구조(검증 전). 최종 사용자 계약은 app.schemas.knowledge에 있다."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

LlmAnswerStatus = Literal[
    "ANSWERED", "PARTIAL_ANSWER", "INSUFFICIENT_EVIDENCE", "CONFLICTING_EVIDENCE", "UNSUPPORTED_QUESTION"
]
MAX_CLAIMS = 6
MAX_CITATIONS = 3
MAX_RAW_OUTPUT_CHARS = 12_000

ClaimText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=4, max_length=400)]
QuoteText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=600)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class LlmCitation(_Strict):
    sourceId: Annotated[str, Field(pattern=r"^S[1-9]\d?$")]
    quote: QuoteText


class LlmClaim(_Strict):
    text: ClaimText
    citations: Annotated[list[LlmCitation], Field(max_length=MAX_CITATIONS)]


class LlmRagAnswer(_Strict):
    """claimId는 받지 않는다 — 서버가 순서대로 부여하므로 중복·위조가 생기지 않는다."""

    status: LlmAnswerStatus
    claims: Annotated[list[LlmClaim], Field(max_length=MAX_CLAIMS)]
    limitations: Annotated[
        list[Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]], Field(max_length=3)
    ] = []


def answer_json_schema(source_ids: list[str]) -> dict[str, Any]:
    """생성 문법으로 쓰는 스키마. sourceId는 이번 Context에 있는 값만 고를 수 있다."""
    cite = {
        "type": "object",
        "properties": {"sourceId": {"type": "string", "enum": source_ids}, "quote": {"type": "string"}},
        "required": ["sourceId", "quote"],
        "additionalProperties": False,
    }
    claim = {
        "type": "object",
        "properties": {
            "text": {"type": "string"},
            "citations": {"type": "array", "items": cite, "minItems": 1, "maxItems": MAX_CITATIONS},
        },
        "required": ["text", "citations"],
        "additionalProperties": False,
    }
    return {
        "type": "object",
        "properties": {
            "status": {"type": "string", "enum": list(LlmAnswerStatus.__args__)},  # type: ignore[attr-defined]
            "claims": {"type": "array", "items": claim, "maxItems": MAX_CLAIMS},
            "limitations": {"type": "array", "items": {"type": "string"}, "maxItems": 3},
        },
        "required": ["status", "claims", "limitations"],
        "additionalProperties": False,
    }
