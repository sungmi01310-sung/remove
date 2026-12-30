"""NOTE_GENERATION 엔진 — 확정 전사본 → 근거 기반 SOAP 초안(STEP 15, 문서 115~117).

수명주기: validate_input(모델 ID·Prompt 버전 고정 확인) → execute(app.llm.pipeline.generate_note)
→ postprocess(EngineOutput.therapy_note). 상담 원문·Prompt·모델 출력은 로그에 남기지 않는다.
health_check는 Provider 연결·모델 digest를 확인하며 결과를 짧게 캐시한다(매 요청마다 Ollama 조회 방지).
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from typing import Any

from app.core.config import Settings
from app.engines.base import AnalysisEngine, EngineInfo, EngineMetric, EngineOutput
from app.llm.errors import LlmError, LlmInputInvalid, LlmModelInvalid
from app.llm.model_registry import LlmModelSpec, resolve_model
from app.llm.pipeline import ENGINE_NAME, ENGINE_VERSION, PipelineLimits, generate_note
from app.llm.prompts import PROMPTS, get_prompt
from app.llm.providers import GenerationConfig, LlmProvider, MockProvider, OllamaProvider
from app.schemas.therapy_note import NoteGenerationInput

ENGINE_INFO = EngineInfo(
    analysis_type="NOTE_GENERATION",
    engine_name=ENGINE_NAME,
    engine_version=ENGINE_VERSION,
    kind="LLM",
    result_source="PATIENT_DATA",
    requires_storage=False,
)
HEALTH_TTL_SECONDS = 15.0


@dataclass(frozen=True)
class NoteGenerationJob:
    input: NoteGenerationInput


def build_provider(settings: Settings, spec: LlmModelSpec) -> LlmProvider:
    if spec.is_mock:
        return MockProvider(spec)
    return OllamaProvider(settings.llm_base_url, spec, settings.llm_timeout_seconds, settings.llm_keep_alive)


class TherapyNoteEngine(AnalysisEngine):
    info = ENGINE_INFO

    def __init__(self, settings: Settings, provider: LlmProvider | None = None) -> None:
        self._settings = settings
        self._provider = provider
        self._health: tuple[float, tuple[bool, str | None]] | None = None
        self._lock = threading.Lock()

    def _spec(self) -> LlmModelSpec:
        s = self._settings
        return resolve_model(s.llm_model_id, s.environment, s.llm_provider)

    def provider(self) -> LlmProvider:
        with self._lock:
            if self._provider is None:
                self._provider = build_provider(self._settings, self._spec())
            return self._provider

    def generation_config(self) -> GenerationConfig:
        s = self._settings
        return GenerationConfig(
            temperature=s.llm_temperature,
            seed=s.llm_seed,
            top_p=1.0,
            num_ctx=s.llm_num_ctx,
            max_output_tokens=s.llm_max_output_tokens,
        )

    def health_check(self) -> tuple[bool, str | None]:
        if not self._settings.llm_enabled:
            return False, "DISABLED_BY_CONFIG"
        now = time.monotonic()
        if self._health and now - self._health[0] < HEALTH_TTL_SECONDS:
            return self._health[1]
        try:
            result = self.provider().health()
        except LlmError as exc:
            result = (False, exc.code)
        self._health = (now, result)
        return result

    def validate_input(self, payload: object, file_bytes: bytes | None) -> NoteGenerationJob:
        if not isinstance(payload, NoteGenerationJob):
            raise LlmInputInvalid("NOTE_INPUT_INVALID")
        if payload.input.model_id != self._settings.llm_model_id:
            # 작업 생성 시 고정한 모델과 현재 서버 모델이 다르면 다른 모델로 대신 실행하지 않는다
            raise LlmModelInvalid("LLM_MODEL_MISMATCH")
        if payload.input.prompt_version not in PROMPTS:
            raise LlmInputInvalid("PROMPT_VERSION_UNKNOWN")
        return payload

    def execute(self, processed: NoteGenerationJob) -> dict[str, Any]:
        s = self._settings
        return generate_note(
            processed.input,
            self.provider(),
            get_prompt(processed.input.prompt_version),
            self.generation_config(),
            PipelineLimits(max_chunks=s.llm_max_chunks, max_schema_retries=s.llm_max_schema_retries),
        )

    def postprocess(self, raw: dict[str, Any]) -> EngineOutput:
        vs = raw["validationSummary"]
        metrics = [
            EngineMetric("FACT_COUNT", float(len(raw["facts"])), "count"),
            EngineMetric("REJECTED_FACT_COUNT", float(vs["rejectedFactCount"]), "count"),
            EngineMetric("CHUNK_COUNT", float(raw["chunkCount"]), "count"),
            EngineMetric("LLM_DURATION_MS", float(raw["timings"]["llmMs"]), "ms"),
        ]
        return EngineOutput(metrics=metrics, warnings=list(raw["warnings"]), therapy_note=raw)
