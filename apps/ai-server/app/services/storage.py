"""Object Storage 읽기 전용 클라이언트 (S3 호환: MinIO/RustFS).

- AI 서버는 NestJS가 검증·확정한 최종 키(organizations/{org}/files/{file}, STEP 09 좌표 chunk
  organizations/{org}/motion-sessions/{session}/chunks/...)만 읽는다.
- 버킷은 설정된 비공개 버킷과 같아야 하고, 키의 조직 ID는 요청 조직 ID와 같아야 한다.
- 크기 상한을 넘으면 내려받지 않는다. 내려받은 바이트의 크기·SHA-256을 요청값과 비교한다.
- 접근 키·서명 URL·객체 내용은 로그에 남기지 않는다.
"""

from __future__ import annotations

import hashlib
import logging
import time
from typing import TYPE_CHECKING, Any, Literal

from app.core.config import Settings
from app.core.exceptions import AppError

if TYPE_CHECKING:
    from app.core.metrics import AiMetrics
    from app.schemas.internal import InputFileRef
    from app.schemas.knowledge import KnowledgeFileRef
    from app.schemas.posture import PoseChunkRef

StorageState = Literal["ready", "unavailable", "not_configured"]
_CHECK_CACHE_SECONDS = 10.0

logger = logging.getLogger("app.storage")


class StorageReader:
    def __init__(self, settings: Settings, client: Any | None = None, metrics: AiMetrics | None = None) -> None:
        self._settings = settings
        self._client = client
        self._metrics = metrics
        self._last_check: tuple[float, StorageState] | None = None

    def _count_error(self, operation: str) -> None:
        if self._metrics is not None:
            self._metrics.storage_errors.labels(operation).inc()

    def check(self) -> StorageState:
        """Readiness용 버킷 접근 확인(10초 캐시). 값·키는 기록하지 않는다."""
        if self._client is None and not self._settings.storage_configured:
            return "not_configured"
        now = time.monotonic()
        if self._last_check and now - self._last_check[0] < _CHECK_CACHE_SECONDS:
            return self._last_check[1]
        state: StorageState
        try:
            self._get_client().head_bucket(Bucket=self._settings.storage_bucket)
            state = "ready"
        except Exception:  # noqa: BLE001 - 상태 보고용
            self._count_error("head_bucket")
            state = "unavailable"
        self._last_check = (now, state)
        return state

    def _get_client(self) -> Any:
        if self._client is None:
            if not self._settings.storage_configured:
                raise AppError("STORAGE_UNAVAILABLE", status_code=503, retryable=False)
            import boto3
            from botocore.config import Config

            assert self._settings.storage_access_key and self._settings.storage_secret_key  # noqa: S101
            self._client = boto3.client(
                "s3",
                endpoint_url=self._settings.storage_endpoint,
                region_name=self._settings.storage_region,
                aws_access_key_id=self._settings.storage_access_key.get_secret_value(),
                aws_secret_access_key=self._settings.storage_secret_key.get_secret_value(),
                config=Config(
                    signature_version="s3v4",
                    s3={"addressing_style": "path"},
                    connect_timeout=3,
                    read_timeout=10,
                    retries={"max_attempts": 1, "mode": "standard"},
                ),
            )
        return self._client

    def read_verified(self, ref: InputFileRef, organization_id: str) -> bytes:
        return self._read_object_verified(ref.bucket, ref.key, ref.size_bytes, ref.sha256, organization_id)

    def read_document(self, ref: KnowledgeFileRef, organization_id: str) -> bytes:
        """STEP 16: 지식 문서 원본(조직·크기·SHA-256 확인은 다른 파일과 같다)."""
        return self._read_object_verified(ref.bucket, ref.key, ref.size_bytes, ref.sha256, organization_id)

    def read_pose_chunk(self, ref: PoseChunkRef, organization_id: str, motion_session_id: str) -> bytes:
        """STEP 09: 좌표 chunk(gzip). 키의 세션 ID가 분석 대상 세션과 같아야 한다(다른 세션 chunk 읽기 차단)."""
        parts = ref.key.split("/")
        if len(parts) < 4 or parts[2] != "motion-sessions" or parts[3] != motion_session_id:
            raise AppError("INPUT_FILE_INVALID", status_code=422, retryable=False)
        return self._read_object_verified(ref.bucket, ref.key, ref.size_bytes, ref.sha256, organization_id)

    def _read_object_verified(self, bucket: str, key: str, size_bytes: int, sha256: str, organization_id: str) -> bytes:
        if bucket != self._settings.storage_bucket:
            raise AppError("INPUT_FILE_INVALID", status_code=422, retryable=False)
        if key.split("/")[1] != organization_id:
            raise AppError("INPUT_FILE_INVALID", status_code=422, retryable=False)
        if size_bytes > self._settings.storage_max_read_bytes:
            raise AppError("INPUT_FILE_INVALID", status_code=422, retryable=False)

        from botocore.exceptions import BotoCoreError, ClientError

        client = self._get_client()
        try:
            obj = client.get_object(Bucket=bucket, Key=key)
            length = int(obj.get("ContentLength", -1))
            if length != size_bytes:
                raise AppError("INPUT_FILE_INVALID", status_code=422, retryable=False)
            data: bytes = obj["Body"].read(self._settings.storage_max_read_bytes + 1)
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            self._count_error("get_object")
            logger.warning("storage_read_failed", extra={"event": "storage_read_failed", "errorCode": code[:40]})
            if code in {"NoSuchKey", "404", "NoSuchBucket", "AccessDenied", "403"}:
                raise AppError("INPUT_FILE_INVALID", status_code=422, retryable=False) from exc
            raise AppError("STORAGE_UNAVAILABLE", status_code=503, retryable=True) from exc
        except BotoCoreError as exc:
            self._count_error("get_object")
            logger.warning(
                "storage_unreachable", extra={"event": "storage_unreachable", "errorType": type(exc).__name__}
            )
            raise AppError("STORAGE_UNAVAILABLE", status_code=503, retryable=True) from exc

        if len(data) != size_bytes or hashlib.sha256(data).hexdigest() != sha256:
            raise AppError("INPUT_FILE_INVALID", status_code=422, retryable=False)
        return data
