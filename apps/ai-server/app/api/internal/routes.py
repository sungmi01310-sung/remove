"""내부 API (NestJS Worker 전용, Bearer 내부 서비스 Token 필수).

- GET  /internal/v1/health/live      : 프로세스 응답
- GET  /internal/v1/health/ready     : 실행 가능 여부(PIPELINE_CHECK 준비, 저장소 상태, 로드된 모델 수)
- GET  /internal/v1/capabilities     : 분석 유형별 사용 가능 여부(미구현은 available=false)
- POST /internal/v1/analysis/execute : 분석 실행(동기 응답, 호출자는 BullMQ Worker — 실행 책임은 Worker)
- GET  /internal/metrics             : Prometheus 지표(METRICS_ENABLED=false면 404)
"""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, Request, Response, status
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from app.core.exceptions import AppError
from app.core.security import require_internal_service
from app.engines.registry import ANALYSIS_TYPES
from app.models.registry import loaded_models
from app.schemas.internal import AnalysisExecuteRequest, AnalysisExecuteResponse, CapabilitiesResponse, Capability

router = APIRouter(prefix="/internal", tags=["internal"], dependencies=[Depends(require_internal_service)])


@router.get("/v1/health/live")
async def internal_live(request: Request) -> dict[str, str]:
    return {"status": "alive", "service": request.app.state.settings.service_name}


@router.get("/v1/health/ready")
async def internal_ready(request: Request, response: Response) -> dict[str, object]:
    """프로세스 초기화 + PIPELINE_CHECK 엔진 상태 + 저장소 상태를 구분해 보고한다.

    저장소가 없어도 PIPELINE_CHECK(좌표 입력)는 실행할 수 있으므로 저장소 장애는 storage.status로만 표시한다.
    """
    settings = request.app.state.settings
    initialized = bool(getattr(request.app.state, "initialized", False))
    _, pipeline_ready, _ = request.app.state.engine_registry.status("PIPELINE_CHECK")
    storage_state = await asyncio.to_thread(request.app.state.storage.check)
    ready = initialized and pipeline_ready
    if not ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return {
        "status": "ready" if ready else "not_ready",
        "service": settings.service_name,
        "pipelineCheckReady": pipeline_ready,
        "storage": {"status": storage_state},
        "loadedModels": len(loaded_models()),
    }


@router.get("/v1/capabilities", response_model=CapabilitiesResponse)
async def capabilities(request: Request) -> CapabilitiesResponse:
    settings = request.app.state.settings
    registry = request.app.state.engine_registry
    items: list[Capability] = []
    for analysis_type in ANALYSIS_TYPES:
        engine, available, reason = registry.status(analysis_type)
        info = engine.info if engine else None
        items.append(
            Capability(
                type=analysis_type,
                available=available,
                unavailable_reason=None if available else reason,
                engine_name=info.engine_name if info else None,
                engine_version=info.engine_version if info else None,
                engine_kind=info.kind if info else None,
                requires_storage=info.requires_storage if info else False,
            )
        )
    return CapabilitiesResponse(
        service=settings.service_name,
        version=settings.app_version,
        device=settings.device,
        max_concurrent_executions=settings.max_concurrent_executions,
        capabilities=items,
    )


@router.post("/v1/analysis/execute", response_model=AnalysisExecuteResponse)
async def execute(payload: AnalysisExecuteRequest, request: Request) -> AnalysisExecuteResponse:
    return await request.app.state.inference.execute(payload)


@router.get("/metrics")
async def metrics(request: Request) -> Response:
    if not request.app.state.settings.metrics_enabled:
        raise AppError("NOT_FOUND", status_code=404)
    return Response(generate_latest(request.app.state.metrics.registry), media_type=CONTENT_TYPE_LATEST)
