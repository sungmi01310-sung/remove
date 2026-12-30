"""LLM 1단계(정보 추출) 구조화 출력 스키마.

Ollama `format`에 JSON Schema로 전달하고, 응답은 Pydantic으로 다시 검증한다(스키마를 통과해도
근거·내용 검증은 validation 모듈이 별도로 수행). LLM은 SOAP 문장을 쓰지 않고 사실 후보만 낸다.
"""

from __future__ import annotations

from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.therapy_note import FactCategory, FactSpeaker, Laterality

MAX_FACTS_PER_CHUNK = 40


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class LlmEvidence(_Strict):
    segmentIndex: Annotated[int, Field(ge=0)]  # noqa: N815 - LLM 출력 키 그대로
    quote: Annotated[str, Field(min_length=1, max_length=500)]


class LlmFactCandidate(_Strict):
    category: FactCategory
    statement: Annotated[str, Field(min_length=1, max_length=500)]
    bodyPart: Annotated[str, Field(max_length=40)] | None  # noqa: N815
    laterality: Laterality
    negated: bool
    painScore: Annotated[int, Field(ge=0, le=10)] | None  # noqa: N815
    speaker: FactSpeaker
    evidence: Annotated[list[LlmEvidence], Field(min_length=1, max_length=8)]


class LlmExtraction(_Strict):
    facts: Annotated[list[LlmFactCandidate], Field(max_length=MAX_FACTS_PER_CHUNK)]


def extraction_json_schema() -> dict[str, Any]:
    return LlmExtraction.model_json_schema()
