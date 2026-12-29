"""구조화(JSON Lines) 로깅.

공통 필드: timestamp, service, level, logger, message (+ requestId, method, path, statusCode, durationMs)
향후 AI 추론 로그 확장 필드: modelName, modelVersion, inferenceTimeMs, taskId (extra=로 전달)
민감 키는 마스킹하며, Request Body·음성/영상 원본·치료 기록은 기록하지 않는다.
"""

from __future__ import annotations

import json
import logging
import re
import sys
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Any

request_id_ctx: ContextVar[str | None] = ContextVar("request_id", default=None)

_SENSITIVE = re.compile(
    r"(pass(word)?|secret|token|authorization|cookie|api[-_]?key|credential|private[-_]?key|database[-_]?url|dsn|jwt)",
    re.IGNORECASE,
)

# LogRecord 기본 속성(출력에서 제외)
_RESERVED = set(vars(logging.makeLogRecord({}))) | {"message", "asctime"}

# 구조화 로그로 허용하는 확장 필드
ALLOWED_EXTRA_FIELDS = {
    "requestId",
    "method",
    "path",
    "statusCode",
    "durationMs",
    "event",
    "errorCode",
    "errorType",
    "modelName",
    "modelVersion",
    "inferenceTimeMs",
    "taskId",
    "phase",
    "jobId",
    "attemptId",
    "analysisType",
    "status",
    "device",
}


def redact(value: Any, depth: int = 0) -> Any:
    if depth > 6:
        return "[Truncated]"
    if isinstance(value, dict):
        return {k: ("[REDACTED]" if _SENSITIVE.search(str(k)) else redact(v, depth + 1)) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [redact(v, depth + 1) for v in value]
    return value


class JsonFormatter(logging.Formatter):
    def __init__(self, service: str) -> None:
        super().__init__()
        self.service = service

    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, UTC).isoformat().replace("+00:00", "Z"),
            "service": self.service,
            "level": record.levelname.lower(),
            "logger": record.name,
            "message": record.getMessage(),
        }
        request_id = getattr(record, "requestId", None) or request_id_ctx.get()
        if request_id:
            entry["requestId"] = request_id
        for key, value in vars(record).items():
            if key in _RESERVED or key == "requestId":
                continue
            if key in ALLOWED_EXTRA_FIELDS:
                entry[key] = redact(value)
            elif _SENSITIVE.search(key):
                entry[key] = "[REDACTED]"
        if record.exc_info and record.levelno >= logging.ERROR:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False, default=str)


def configure_logging(service: str, level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter(service))
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level)
    # uvicorn 접근 로그는 자체 미들웨어 접근 로그로 대체(중복·쿼리스트링 노출 방지)
    logging.getLogger("uvicorn.access").disabled = True
    # 외부 HTTP 클라이언트 로그는 전체 URL(쿼리 포함)을 남길 수 있으므로 WARNING 이상만 기록한다.
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)
    for name in ("uvicorn", "uvicorn.error"):
        logging.getLogger(name).handlers = []
        logging.getLogger(name).propagate = True
