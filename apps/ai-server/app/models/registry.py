"""AI 모델 레지스트리 (메타데이터·안전 정책).

STEP 07 시점에 등록·로드된 학습 모델은 없다(loaded_models()는 빈 목록). 이 모듈은 STEP 08+에서
PyTorch/ONNX 모델을 등록할 때 적용할 정책을 미리 정의한다.
- 허용된 디렉터리 안의 파일만 등록(경로 이동·외부 URL 금지)
- SHA-256 체크섬 필수, 로딩 전 검증
- 신뢰되지 않은 직렬화 형식(pickle 계열 .pkl/.pickle/.pt/.pth)은 trusted=True로 명시한 경우만 허용
- 모델 파일은 Git에 커밋하지 않는다(외부 저장소에서 받아 체크섬 확인)
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field, replace
from datetime import datetime
from enum import StrEnum
from pathlib import Path


class ModelStatus(StrEnum):
    NOT_LOADED = "NOT_LOADED"
    LOADING = "LOADING"
    READY = "READY"
    FAILED = "FAILED"


SAFE_EXTENSIONS = {".onnx", ".safetensors"}
PICKLE_EXTENSIONS = {".pkl", ".pickle", ".pt", ".pth"}
_SHA256 = re.compile(r"^[0-9a-f]{64}$")


class ModelRegistrationError(ValueError):
    pass


@dataclass(frozen=True)
class ModelMetadata:
    model_id: str
    model_name: str
    model_version: str
    framework: str
    artifact_path: str
    checksum: str
    input_schema_version: str
    output_schema_version: str
    device: str = "cpu"
    status: ModelStatus = ModelStatus.NOT_LOADED
    loaded_at: datetime | None = None
    trusted_serialization: bool = False


@dataclass
class ModelRegistry:
    allowed_dir: Path
    _models: dict[str, ModelMetadata] = field(default_factory=dict)

    def register(self, meta: ModelMetadata) -> ModelMetadata:
        if "://" in meta.artifact_path:
            raise ModelRegistrationError("remote artifact URLs are not allowed")
        base = self.allowed_dir.resolve()
        path = (base / meta.artifact_path).resolve()
        if base != path and base not in path.parents:
            raise ModelRegistrationError("artifact must be inside the allowed model directory")
        if not _SHA256.fullmatch(meta.checksum):
            raise ModelRegistrationError("checksum must be a lowercase sha256 hex digest")
        ext = path.suffix.lower()
        if ext in PICKLE_EXTENSIONS and not meta.trusted_serialization:
            raise ModelRegistrationError("pickle-based model formats require explicit trust")
        if ext not in SAFE_EXTENSIONS | PICKLE_EXTENSIONS:
            raise ModelRegistrationError("unsupported model artifact format")
        if meta.model_id in self._models:
            raise ModelRegistrationError("model already registered")
        stored = replace(meta, status=ModelStatus.NOT_LOADED, loaded_at=None)
        self._models[meta.model_id] = stored
        return stored

    def verify_checksum(self, model_id: str) -> bool:
        meta = self._models[model_id]
        path = (self.allowed_dir.resolve() / meta.artifact_path).resolve()
        digest = hashlib.sha256()
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest() == meta.checksum

    def all(self) -> list[ModelMetadata]:
        return list(self._models.values())

    def ready(self) -> list[ModelMetadata]:
        return [m for m in self._models.values() if m.status is ModelStatus.READY]


def loaded_models() -> list[ModelMetadata]:
    """현재 로드된 모델 목록. STEP 07에서는 어떤 모델도 로드하지 않으므로 빈 목록이다."""
    return []
