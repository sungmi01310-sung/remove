"""Request ID 및 접근 로그 미들웨어 (순수 ASGI — 스트리밍 응답에도 안전)."""

from __future__ import annotations

import logging
import re
import time
import uuid

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.logging import request_id_ctx

REQUEST_ID_HEADER = "x-request-id"
_SAFE_REQUEST_ID = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")

access_logger = logging.getLogger("app.access")


def resolve_request_id(incoming: str | None) -> str:
    """NestJS가 전달한 Request ID가 안전한 형식이면 사용하고, 아니면 새로 생성한다."""
    if incoming and _SAFE_REQUEST_ID.fullmatch(incoming):
        return incoming
    return str(uuid.uuid4())


class RequestContextMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        request_id = resolve_request_id(headers.get(REQUEST_ID_HEADER))
        token = request_id_ctx.set(request_id)
        started = time.perf_counter()
        status_code = 500

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
                raw = list(message.get("headers", []))
                raw.append((REQUEST_ID_HEADER.encode(), request_id.encode()))
                # 실행 시간(Server-Timing): 응답 헤더 전송 시점까지의 처리 시간
                elapsed = (time.perf_counter() - started) * 1000
                raw.append((b"server-timing", f"app;dur={elapsed:.1f}".encode()))
                message["headers"] = raw
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            duration_ms = round((time.perf_counter() - started) * 1000, 1)
            level = logging.ERROR if status_code >= 500 else logging.WARNING if status_code >= 400 else logging.INFO
            # 쿼리스트링·헤더·Body는 기록하지 않는다.
            access_logger.log(
                level,
                "http_request",
                extra={
                    "requestId": request_id,
                    "method": scope.get("method"),
                    "path": scope.get("path"),
                    "statusCode": status_code,
                    "durationMs": duration_ms,
                },
            )
            request_id_ctx.reset(token)
