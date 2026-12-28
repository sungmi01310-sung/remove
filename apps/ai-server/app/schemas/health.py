"""Health Check 응답 스키마.

Health Check는 모니터링 호환을 위해 공통 응답 봉투를 사용하지 않는다(문서화된 예외).
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class LivenessResponse(BaseModel):
    status: Literal["ok"] = "ok"
    service: str = Field(examples=["remove-ai-server"])
    version: str = Field(examples=["0.1.0"])
    timestamp: str = Field(description="ISO-8601 UTC", examples=["2026-12-28T00:00:00Z"])


class ReadinessResponse(BaseModel):
    """현재 단계(development-bootstrap)에서는 어떤 AI 모델도 로드하지 않는다.

    modelsInitialized는 실제 모델 로딩 상태를 그대로 반영하며, 모델이 구현되기 전까지 항상 false다.
    """

    model_config = ConfigDict(populate_by_name=True, serialize_by_alias=True)

    status: Literal["ready", "not_ready"]
    service: str
    models_initialized: bool = Field(alias="modelsInitialized")
    phase: Literal["development-bootstrap"] = "development-bootstrap"
