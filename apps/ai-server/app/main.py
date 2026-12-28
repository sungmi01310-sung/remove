"""RE:MOVE FastAPI AI Server 진입점.

STEP 02 범위: 설정·로깅·예외 처리·Request ID·Health Check.
AI 모델(MediaPipe, PyTorch, Whisper 등)은 로드하지 않으며 대용량 모델을 다운로드하지 않는다.
이 서버는 내부 서비스로, NestJS를 통해서만 호출된다(docs/03 §A1).
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.v1.health import router as health_router
from app.core.config import Settings, get_settings
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging
from app.core.middleware import RequestContextMiddleware

logger = logging.getLogger("app")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.service_name, settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # 향후 모델 로딩은 여기서 수행하고 models_initialized를 실제 결과로 갱신한다.
        app.state.models_initialized = False
        app.state.initialized = True
        logger.info(
            "ai_server_started",
            extra={"event": "startup", "phase": "development-bootstrap", "modelVersion": None},
        )
        try:
            yield
        finally:
            app.state.initialized = False
            logger.info("ai_server_stopped", extra={"event": "shutdown"})

    app = FastAPI(
        title="RE:MOVE AI Server",
        description="RE:MOVE 내부 AI 서버 (STEP 02: development-bootstrap, 모델 미탑재)",
        version=settings.app_version,
        lifespan=lifespan,
        docs_url="/docs" if settings.show_docs else None,
        redoc_url=None,
        openapi_url="/openapi.json" if settings.show_docs else None,
    )
    app.state.initialized = False
    app.state.models_initialized = False

    app.add_middleware(RequestContextMiddleware)
    register_exception_handlers(app)
    app.include_router(health_router)
    return app


app = create_app()
