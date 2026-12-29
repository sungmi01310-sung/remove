"""요청 크기 제한 미들웨어 (순수 ASGI).

내부 분석 API는 작은 JSON(식별자·합성 좌표·Object Storage 참조)만 받는다. 영상·음성 원본은
Request Body로 받지 않고 Object Storage 참조로만 전달된다. Content-Length 헤더와 실제 수신 바이트를
모두 검사하여 초과 시 413으로 응답한다.
"""

from __future__ import annotations

import json

from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.logging import request_id_ctx


class _TooLarge(HTTPException):
    """본문 수신 중 한도를 넘으면 발생한다. FastAPI 본문 파서가 그대로 전파하여 413 공통 오류 응답이 된다."""

    def __init__(self) -> None:
        super().__init__(status_code=413)


async def _reject(send: Send) -> None:
    body = json.dumps(
        {
            "success": False,
            "error": {"code": "PAYLOAD_TOO_LARGE", "message": "요청 크기가 허용 범위를 초과했습니다."},
            "requestId": request_id_ctx.get() or "unknown",
        },
        ensure_ascii=False,
    ).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": 413,
            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
        }
    )
    await send({"type": "http.response.body", "body": body})


class RequestSizeLimitMiddleware:
    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        for key, value in scope.get("headers", []):
            if key == b"content-length":
                try:
                    if int(value) > self.max_bytes:
                        await _reject(send)
                        return
                except ValueError:
                    await _reject(send)
                    return

        received = 0
        response_started = False

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    raise _TooLarge
            return message

        async def tracking_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracking_send)
        except _TooLarge:
            if not response_started:
                await _reject(send)
