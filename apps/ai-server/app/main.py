"""RE:MOVE FastAPI AI Server 진입점.

STEP 02 범위: 설정·로깅·예외 처리·Request ID·Health Check.
STEP 07 범위: 내부 서비스 인증, 분석 실행 API(/internal/v1), 엔진 레지스트리, 동시 실행 제한,
요청 크기 제한, Prometheus 지표, Object Storage 읽기.
AI 모델(MediaPipe, PyTorch, Whisper 등)은 로드하지 않으며 대용량 모델을 다운로드하지 않는다.
이 서버는 내부 서비스로, NestJS Worker를 통해서만 호출된다(docs/03 §A1, docs/37).
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.internal.agent import router as agent_router
from app.api.internal.knowledge import router as knowledge_router
from app.api.internal.routes import router as internal_router
from app.api.v1.health import router as health_router
from app.core.config import Settings, get_settings
from app.core.exceptions import register_exception_handlers
from app.core.limits import RequestSizeLimitMiddleware
from app.core.logging import configure_logging
from app.core.metrics import AiMetrics, build_metrics
from app.core.middleware import RequestContextMiddleware
from app.engines.agent import AGENT_JOB_TYPES, AgentEngine
from app.engines.knowledge import KNOWLEDGE_ENGINES, KnowledgeEngine
from app.engines.registry import build_registry
from app.services.agent import AgentService
from app.services.inference import InferenceService
from app.services.knowledge import KnowledgeService
from app.services.model_resources import ModelResourceManager
from app.services.storage import StorageReader

logger = logging.getLogger("app")


def build_model_resources(settings: Settings, metrics: AiMetrics) -> ModelResourceManager:
    def on_event(event: str, model_id: str, seconds: float) -> None:
        metrics.model_events_total.labels(model_id, event).inc()
        if event == "loaded":
            metrics.model_load_duration_seconds.labels(model_id).observe(seconds)

    resources = ModelResourceManager(
        settings.model_memory_budget_mb * 1024 * 1024, settings.model_idle_unload_seconds, on_event
    )
    metrics.model_resident_bytes.set_function(lambda: resources.snapshot()["usedBytes"])
    return resources


async def _sweep_idle_models(resources: ModelResourceManager) -> None:
    while True:
        await asyncio.sleep(30)
        await asyncio.to_thread(resources.sweep)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.service_name, settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # 향후 모델 로딩은 여기서 수행하고 models_initialized를 실제 결과로 갱신한다.
        # 학습 모델은 아직 로드하지 않는다(models_initialized=False 유지). PIPELINE_CHECK는 모델과 무관하다.
        app.state.models_initialized = False
        # 분류 모델을 켠 서버는 상태 확인에서 PyTorch를 불러온다(수 초). 첫 요청이 시간 초과되지 않게 미리 끝낸다
        if settings.exercise_classification_enabled and settings.exercise_classification_model_id:
            await asyncio.to_thread(app.state.engine_registry.status, "EXERCISE_CLASSIFICATION")
        app.state.initialized = True
        logger.info(
            "ai_server_started",
            extra={"event": "startup", "phase": "development-bootstrap", "modelVersion": None},
        )
        sweeper = asyncio.create_task(_sweep_idle_models(app.state.model_resources))
        try:
            yield
        finally:
            sweeper.cancel()
            app.state.initialized = False
            await asyncio.to_thread(app.state.agent.close)
            logger.info("ai_server_stopped", extra={"event": "shutdown"})

    app = FastAPI(
        title="RE:MOVE AI Server",
        description="RE:MOVE 내부 AI 서버 (STEP 07: 비동기 분석 파이프라인 연결, 학습 모델 미탑재)",
        version=settings.app_version,
        lifespan=lifespan,
        docs_url="/docs" if settings.show_docs else None,
        redoc_url=None,
        openapi_url="/openapi.json" if settings.show_docs else None,
    )
    app.state.initialized = False
    app.state.models_initialized = False
    app.state.metrics = build_metrics()
    app.state.settings = settings
    app.state.model_resources = resources = build_model_resources(settings, app.state.metrics)
    app.state.engine_registry = build_registry(settings, resources)
    app.state.storage = StorageReader(settings, metrics=app.state.metrics)
    app.state.inference = InferenceService(settings, app.state.engine_registry, app.state.metrics, app.state.storage)

    knowledge = KnowledgeService(
        settings, app.state.storage, app.state.metrics, app.state.inference.llm_semaphore, resources=resources
    )
    app.state.knowledge = knowledge
    for analysis_type in KNOWLEDGE_ENGINES:
        app.state.engine_registry.register(KnowledgeEngine(analysis_type, knowledge.status))

    agent = AgentService(settings, app.state.metrics, app.state.inference.llm_semaphore)
    app.state.agent = agent
    for analysis_type in AGENT_JOB_TYPES:
        app.state.engine_registry.register(AgentEngine(analysis_type, agent.status))

    # add_middleware는 바깥쪽에 쌓인다: RequestContext(가장 바깥) → 크기 제한 → 라우터
    app.add_middleware(RequestSizeLimitMiddleware, max_bytes=settings.max_request_bytes)
    app.add_middleware(RequestContextMiddleware)
    register_exception_handlers(app)
    app.include_router(health_router)
    app.include_router(internal_router)
    app.include_router(knowledge_router)
    app.include_router(agent_router)
    return app


app = create_app()
