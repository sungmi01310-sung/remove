"""Health Check 라우터.

- GET /health/live  : 프로세스 응답 여부
- GET /health/ready : 설정 로딩 및 필수 초기화(lifespan) 완료 여부. 모델은 아직 구현되지 않았으므로
                      modelsInitialized=false 를 그대로 보고한다(사용 가능하다고 표시하지 않음).
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Request, Response, status

from app.core.config import get_settings
from app.schemas.health import LivenessResponse, ReadinessResponse

router = APIRouter(prefix="/health", tags=["health"])


@router.get("/live", response_model=LivenessResponse)
async def live() -> LivenessResponse:
    settings = get_settings()
    return LivenessResponse(
        service=settings.service_name,
        version=settings.app_version,
        timestamp=datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    )


@router.get(
    "/ready",
    response_model=ReadinessResponse,
    responses={503: {"model": ReadinessResponse, "description": "초기화 미완료"}},
)
async def ready(request: Request, response: Response) -> ReadinessResponse:
    settings = get_settings()
    initialized = bool(getattr(request.app.state, "initialized", False))
    if not initialized:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return ReadinessResponse(
        status="ready" if initialized else "not_ready",
        service=settings.service_name,
        models_initialized=bool(getattr(request.app.state, "models_initialized", False)),
    )
