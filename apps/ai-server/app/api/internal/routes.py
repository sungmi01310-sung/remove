"""내부 API (NestJS Worker 전용, Bearer 내부 서비스 Token 필수).

- GET  /internal/v1/health/live      : 프로세스 응답
- GET  /internal/v1/health/ready     : 실행 가능 여부(PIPELINE_CHECK 준비, 저장소 상태, 로드된 모델 수)
- GET  /internal/v1/capabilities     : 분석 유형별 사용 가능 여부(미구현은 available=false)
- POST /internal/v1/analysis/execute : 분석 실행(동기 응답, 호출자는 BullMQ Worker — 실행 책임은 Worker)
- GET  /internal/v1/models/exercise-classification : 분류 모델 상태·메타데이터·평가 요약(STEP 11, 가중치 없음)
- GET  /internal/v1/evaluation/summary : 평가 결과 요약(STEP 20, 결과 파일에서 생성)
- GET  /internal/metrics             : Prometheus 지표(METRICS_ENABLED=false면 404)
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

from fastapi import APIRouter, Depends, Request, Response, status
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from app.core.exceptions import AppError
from app.core.security import require_internal_service
from app.engines.registry import ANALYSIS_TYPES
from app.ml.exercise_classification.package import ModelUnavailable, load_registry, verify_package
from app.models.registry import loaded_models
from app.schemas.exercise_classification import ClassificationModelEntry, ClassificationModelsResponse
from app.schemas.internal import AnalysisExecuteRequest, AnalysisExecuteResponse, CapabilitiesResponse, Capability

EVALUATION_SUMMARY = Path(__file__).resolve().parents[2] / "assets" / "evaluation_summary.json"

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


@router.get("/v1/models/resources")
async def model_resources(request: Request) -> dict[str, object]:
    """모델별 상태와 메모리(STEP 20). 환자·작업 정보는 없다."""
    return await asyncio.to_thread(request.app.state.model_resources.snapshot)


@router.get("/v1/evaluation/summary")
async def evaluation_summary() -> dict[str, object]:
    """평가 결과 요약. python -m evaluation.summary가 결과 파일에서 만든 것을 그대로 돌려준다."""
    if not EVALUATION_SUMMARY.exists():
        raise AppError("NOT_FOUND", status_code=404)
    return json.loads(await asyncio.to_thread(EVALUATION_SUMMARY.read_text, "utf-8"))


@router.get("/v1/models/exercise-classification", response_model=ClassificationModelsResponse)
async def classification_models(request: Request) -> ClassificationModelsResponse:
    """작업 생성 시 모델 고정(pinning)·모델 정보 화면용. 서빙 여부는 엔진 상태, 목록은 레지스트리 검증 결과."""
    engine, available, reason = request.app.state.engine_registry.status("EXERCISE_CLASSIFICATION")
    active = engine.package() if engine is not None and available else None  # type: ignore[attr-defined]
    reg_path = engine.registry_path if engine is not None else None  # type: ignore[attr-defined]
    entries: list[ClassificationModelEntry] = []
    if reg_path is not None:
        for m in load_registry(reg_path).get("models", []):
            try:
                pkg = await asyncio.to_thread(verify_package, reg_path.parent / m["path"], m.get("packageChecksum"))
                verification, meta, ev = "OK", pkg.metadata, pkg.evaluation
            except ModelUnavailable as exc:
                verification, meta, ev = exc.code, None, None
            entries.append(
                ClassificationModelEntry(
                    model_id=m["modelId"],
                    model_version=m.get("modelVersion"),
                    architecture=m.get("architecture"),
                    promotion_status=m.get("promotionStatus", "TRAINED"),
                    training_data_source=list(m.get("trainingDataSource") or []),
                    package_checksum=m.get("packageChecksum"),
                    verification=verification,
                    serving=bool(active and active.model_id == m["modelId"]),
                    metadata={k: v for k, v in (meta or {}).items() if k != "trainingEnvironment"} or None,
                    evaluation=ev,
                )
            )
    return ClassificationModelsResponse(
        available=available,
        unavailable_reason=None if available else reason,
        active_model_id=active.model_id if active else None,
        active_model_version=str(active.metadata["modelVersion"]) if active else None,
        active_package_checksum=active.package_checksum if active else None,
        active_status=active.status if active else None,  # type: ignore[arg-type]
        models=entries,
    )


@router.get("/metrics")
async def metrics(request: Request) -> Response:
    if not request.app.state.settings.metrics_enabled:
        raise AppError("NOT_FOUND", status_code=404)
    return Response(generate_latest(request.app.state.metrics.registry), media_type=CONTENT_TYPE_LATEST)
