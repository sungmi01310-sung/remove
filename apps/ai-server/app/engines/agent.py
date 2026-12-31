"""AI Copilot 엔진(STEP 17) — Capability·상태 보고용. 실행은 /internal/v1/agent/* 로만 한다(docs/142)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from app.agents import ENGINE_NAME, GRAPH_VERSION
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineOutput

AGENT_JOB_TYPES = ("AGENT_WORKFLOW_RUN", "AGENT_WORKFLOW_RESUME")


class AgentEngine(AnalysisEngine):
    def __init__(self, analysis_type: str, status: Callable[[], tuple[bool, str | None]]) -> None:
        self.info = EngineInfo(
            analysis_type=analysis_type,
            engine_name=ENGINE_NAME,
            engine_version=GRAPH_VERSION,
            kind="LLM",
            result_source="PATIENT_DATA",
            requires_storage=False,
        )
        self._status = status

    def health_check(self) -> tuple[bool, str | None]:
        return self._status()

    def validate_input(self, payload: Any, file_bytes: bytes | None) -> Any:
        raise EngineInputError("agent workflows use the agent API")

    def execute(self, processed: Any) -> Any:  # pragma: no cover - validate_input에서 항상 거부
        raise EngineInputError("agent workflows use the agent API")

    def postprocess(self, raw: Any) -> EngineOutput:  # pragma: no cover
        raise EngineInputError("agent workflows use the agent API")
