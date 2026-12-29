"""내부 서비스 인증 (NestJS Worker → FastAPI).

- `Authorization: Bearer <AI_INTERNAL_SERVICE_TOKEN>` 만 허용한다. 사용자 JWT는 이 서버로 전달되지 않는다.
- 비교는 hmac.compare_digest(상수 시간)로 수행한다.
- Token이 설정되지 않은 서버는 내부 API를 열지 않는다(fail-closed, 503).
- 인증 실패 응답과 로그에는 제출된 Token 값을 남기지 않는다.
"""

from __future__ import annotations

import hmac
import logging

from fastapi import Request

from app.core.exceptions import AppError

logger = logging.getLogger("app.security")

_BEARER_PREFIX = "bearer "


def _extract_bearer(header: str | None) -> str | None:
    if not header or len(header) > 512:
        return None
    if header[: len(_BEARER_PREFIX)].lower() != _BEARER_PREFIX:
        return None
    token = header[len(_BEARER_PREFIX) :].strip()
    return token or None


async def require_internal_service(request: Request) -> None:
    settings = request.app.state.settings
    expected = settings.internal_service_token.get_secret_value() if settings.internal_service_token else ""
    if not expected:
        logger.error("internal_auth_not_configured", extra={"event": "internal_auth_not_configured"})
        raise AppError("SERVICE_UNAVAILABLE", status_code=503)

    provided = _extract_bearer(request.headers.get("authorization"))
    if provided is None or not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        metrics = getattr(request.app.state, "metrics", None)
        if metrics is not None:
            metrics.internal_auth_failures.inc()
        logger.warning(
            "internal_auth_rejected",
            extra={"event": "internal_auth_rejected", "path": request.url.path, "errorCode": "UNAUTHORIZED"},
        )
        raise AppError("UNAUTHORIZED", status_code=401)
