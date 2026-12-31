"""Knowledge AI 엔진(STEP 16) — Capability·상태 보고용.

실행은 전용 내부 API(/internal/v1/knowledge/*)로만 한다. 문서 처리·임베딩·답변은 단계가 나뉘고 입력이 달라
단일 analysis/execute 계약에 넣지 않았다(docs/127).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineKind, EngineOutput

ENGINE_VERSION = "1.0.0"
KNOWLEDGE_ENGINES: dict[str, tuple[str, EngineKind]] = {
    "KNOWLEDGE_INDEXING": ("knowledge-document-ingestion", "AI_MODEL"),
    "KNOWLEDGE_EMBEDDING_REBUILD": ("knowledge-embedding", "AI_MODEL"),
    "KNOWLEDGE_ANSWER_GENERATION": ("knowledge-answer-generation", "LLM"),
}


class KnowledgeEngine(AnalysisEngine):
    def __init__(self, analysis_type: str, status: Callable[[], tuple[bool, str | None]]) -> None:
        name, kind = KNOWLEDGE_ENGINES[analysis_type]
        self.info = EngineInfo(
            analysis_type=analysis_type,
            engine_name=name,
            engine_version=ENGINE_VERSION,
            kind=kind,
            result_source="PATIENT_DATA",
            requires_storage=analysis_type == "KNOWLEDGE_INDEXING",
        )
        self._status = status

    def health_check(self) -> tuple[bool, str | None]:
        return self._status()

    def validate_input(self, payload: Any, file_bytes: bytes | None) -> Any:
        raise EngineInputError("knowledge operations use the knowledge API")

    def execute(self, processed: Any) -> Any:  # pragma: no cover - validate_input에서 항상 거부
        raise EngineInputError("knowledge operations use the knowledge API")

    def postprocess(self, raw: Any) -> EngineOutput:  # pragma: no cover
        raise EngineInputError("knowledge operations use the knowledge API")
