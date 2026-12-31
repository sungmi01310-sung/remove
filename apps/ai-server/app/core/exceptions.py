"""공통 오류 응답 처리.

응답 형식: {"success": false, "error": {"code", "message", "details?"}, "requestId"}
처리되지 않은 예외는 500 + 일반 메시지로 응답하고 상세는 서버 로그에만 남긴다.
"""

from __future__ import annotations

import logging
from typing import Any, Literal

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.logging import request_id_ctx

logger = logging.getLogger("app.errors")

ErrorCode = Literal[
    "VALIDATION_ERROR",
    "UNAUTHORIZED",
    "FORBIDDEN",
    "NOT_FOUND",
    "METHOD_NOT_ALLOWED",
    "INTERNAL_SERVER_ERROR",
    "SERVICE_UNAVAILABLE",
    "REQUEST_TIMEOUT",
    "PAYLOAD_TOO_LARGE",
    # STEP 07 AI 실행 오류 (NestJS Worker가 retryable 플래그로 재시도 여부를 결정한다)
    "ENGINE_UNAVAILABLE",
    "INFERENCE_TIMEOUT",
    "CAPACITY_EXCEEDED",
    "INPUT_INVALID",
    "INPUT_FILE_INVALID",
    "STORAGE_UNAVAILABLE",
    "SIMULATED_TRANSIENT_FAILURE",
    "SIMULATED_PERMANENT_FAILURE",
    # STEP 08: 모델이 검출했다고 보고했지만 좌표가 계약을 만족하지 않음(저장하지 않는다)
    "AI_OUTPUT_VALIDATION_FAILED",
    # STEP 10 운동 동작 분석(재시도 불가 — 입력 정의·아티팩트·불변식 문제)
    "INVALID_EXERCISE_CONFIGURATION",
    "EXERCISE_ANALYSIS_NOT_SUPPORTED",
    "ARTIFACT_CHECKSUM_MISMATCH",
    "ANALYSIS_INVARIANT_VIOLATION",
    # STEP 11 운동 종류 분류(학습 모델) — 모델 없음·검증 실패·고정한 모델과 다름(재시도 불가)
    "MODEL_UNAVAILABLE",
    "MODEL_VERSION_MISMATCH",
    # STEP 14 음성 전사: 음성 파일 거부(컨테이너·코덱·영상 스트림·길이·손상) — 세부 사유는 로그에만
    "AUDIO_INVALID",
    # STEP 15 LLM 치료 일지 초안 — 세부 사유(LLM_TIMEOUT·LLM_MODEL_DIGEST_MISMATCH 등)는 로그에만
    "LLM_PROVIDER_UNAVAILABLE",
    "LLM_MODEL_NOT_ALLOWED",
    "LLM_OUTPUT_INVALID",
    "NOTE_INPUT_INVALID",
    # STEP 16 Knowledge AI — message에 세부 사유 코드(SCANNED_DOCUMENT_UNSUPPORTED 등)를 담는다
    "KNOWLEDGE_UNAVAILABLE",
    "KNOWLEDGE_MODEL_UNAVAILABLE",
    "KNOWLEDGE_INPUT_INVALID",
    # STEP 17 AI Copilot — 재시도하지 않는 실패는 실행 응답(status=FAILED)의 errorCode로 돌려준다
    "AGENT_UNAVAILABLE",
    "AGENT_THREAD_BUSY",
    "AGENT_MODEL_UNAVAILABLE",
    "AGENT_TOOL_FAILED",
    "AGENT_CHECKPOINT_FAILED",
    "AGENT_CHECKPOINT_INCOMPATIBLE",
    "AGENT_CONTEXT_INVALID",
    "AGENT_REVIEW_CONFLICT",
    "AGENT_RUN_CANCELLED",
]
# 향후 AI 단계 예약 코드(현재 미사용): POSE_DETECTION_FAILED, LOW_CONFIDENCE, INVALID_MOTION_SEQUENCE,
# MODEL_NOT_READY, TRANSCRIPTION_FAILED, RAG_RETRIEVAL_FAILED

_STATUS_TO_CODE: dict[int, ErrorCode] = {
    400: "VALIDATION_ERROR",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    408: "REQUEST_TIMEOUT",
    413: "PAYLOAD_TOO_LARGE",
    422: "VALIDATION_ERROR",
    503: "SERVICE_UNAVAILABLE",
}

_MESSAGES: dict[ErrorCode, str] = {
    "VALIDATION_ERROR": "요청 값이 올바르지 않습니다.",
    "UNAUTHORIZED": "인증이 필요합니다.",
    "FORBIDDEN": "이 작업을 수행할 권한이 없습니다.",
    "NOT_FOUND": "요청한 리소스를 찾을 수 없습니다.",
    "METHOD_NOT_ALLOWED": "허용되지 않은 요청 방식입니다.",
    "INTERNAL_SERVER_ERROR": "서버 내부 오류가 발생했습니다.",
    "SERVICE_UNAVAILABLE": "서비스를 일시적으로 사용할 수 없습니다.",
    "REQUEST_TIMEOUT": "요청 처리 시간이 초과되었습니다.",
    "PAYLOAD_TOO_LARGE": "요청 크기가 허용 범위를 초과했습니다.",
    "ENGINE_UNAVAILABLE": "요청한 분석 엔진을 사용할 수 없습니다.",
    "INFERENCE_TIMEOUT": "분석 실행 시간이 초과되었습니다.",
    "CAPACITY_EXCEEDED": "AI 서버의 동시 처리 한도를 초과했습니다.",
    "INPUT_INVALID": "분석 입력 값이 올바르지 않습니다.",
    "INPUT_FILE_INVALID": "분석 입력 파일을 검증할 수 없습니다.",
    "STORAGE_UNAVAILABLE": "파일 저장소에 일시적으로 접근할 수 없습니다.",
    "SIMULATED_TRANSIENT_FAILURE": "개발용 일시 장애 시뮬레이션입니다.",
    "SIMULATED_PERMANENT_FAILURE": "개발용 영구 장애 시뮬레이션입니다.",
    "AI_OUTPUT_VALIDATION_FAILED": "AI 모델 출력이 형식 검증을 통과하지 못했습니다.",
    "INVALID_EXERCISE_CONFIGURATION": "운동 분석 정의가 올바르지 않습니다.",
    "EXERCISE_ANALYSIS_NOT_SUPPORTED": "지원하지 않는 운동 분석 요청입니다.",
    "ARTIFACT_CHECKSUM_MISMATCH": "분석 아티팩트의 체크섬이 일치하지 않습니다.",
    "ANALYSIS_INVARIANT_VIOLATION": "분석 알고리즘의 내부 일관성 검사에 실패했습니다.",
    "MODEL_UNAVAILABLE": "운동 분류 모델을 사용할 수 없습니다.",
    "MODEL_VERSION_MISMATCH": "작업에 고정된 모델 버전과 서버 모델이 다릅니다.",
    "AUDIO_INVALID": "음성 파일을 처리할 수 없습니다(형식·길이·손상).",
    "LLM_PROVIDER_UNAVAILABLE": "로컬 LLM 실행 환경에 연결할 수 없습니다.",
    "LLM_MODEL_NOT_ALLOWED": "허용되지 않았거나 검증되지 않은 LLM 모델입니다.",
    "LLM_OUTPUT_INVALID": "LLM 출력이 정해진 재시도 후에도 구조화 형식을 통과하지 못했습니다.",
    "NOTE_INPUT_INVALID": "치료 일지 생성 입력이 올바르지 않습니다.",
    "KNOWLEDGE_UNAVAILABLE": "지식 검색 기능이 꺼져 있습니다.",
    "KNOWLEDGE_MODEL_UNAVAILABLE": "지식 검색 모델을 사용할 수 없습니다.",
    "KNOWLEDGE_INPUT_INVALID": "지식 문서 또는 검색 입력을 처리할 수 없습니다.",
    "AGENT_UNAVAILABLE": "AI Copilot 기능이 꺼져 있습니다.",
    "AGENT_THREAD_BUSY": "같은 대화의 다른 실행이 아직 끝나지 않았습니다.",
    "AGENT_MODEL_UNAVAILABLE": "AI Copilot 모델을 사용할 수 없습니다.",
    "AGENT_TOOL_FAILED": "기록 조회 서버에 일시적으로 연결할 수 없습니다.",
    "AGENT_CHECKPOINT_FAILED": "실행 상태를 저장하지 못했습니다.",
    "AGENT_CHECKPOINT_INCOMPATIBLE": "이전 버전에서 저장한 실행은 이어서 처리할 수 없습니다.",
    "AGENT_CONTEXT_INVALID": "실행 권한 정보가 유효하지 않습니다.",
    "AGENT_REVIEW_CONFLICT": "검토할 초안과 실행 상태가 맞지 않습니다.",
    "AGENT_RUN_CANCELLED": "취소되었거나 더 이상 유효하지 않은 실행입니다.",
}


class AppError(Exception):
    """애플리케이션 표준 예외."""

    def __init__(
        self,
        code: ErrorCode,
        message: str | None = None,
        status_code: int = 400,
        *,
        retryable: bool | None = None,
    ) -> None:
        super().__init__(message or _MESSAGES[code])
        self.code = code
        self.message = message or _MESSAGES[code]
        self.status_code = status_code
        # None이면 응답에 포함하지 않는다(일반 API 오류). AI 실행 오류는 명시한다.
        self.retryable = retryable


def _body(
    code: ErrorCode,
    message: str,
    details: list[dict[str, Any]] | None = None,
    retryable: bool | None = None,
) -> dict[str, Any]:
    error: dict[str, Any] = {"code": code, "message": message}
    if details:
        error["details"] = details
    if retryable is not None:
        error["retryable"] = retryable
    return {"success": False, "error": error, "requestId": request_id_ctx.get() or "unknown"}


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(_body(exc.code, exc.message, retryable=exc.retryable), status_code=exc.status_code)

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _STATUS_TO_CODE.get(
            exc.status_code, "INTERNAL_SERVER_ERROR" if exc.status_code >= 500 else "VALIDATION_ERROR"
        )
        return JSONResponse(
            _body(code, _MESSAGES[code]), status_code=exc.status_code, headers=getattr(exc, "headers", None)
        )

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        # 입력값(input)은 응답에 포함하지 않고 위치와 규칙만 반환한다.
        details = [
            {"field": ".".join(str(p) for p in err.get("loc", ()) if p != "body"), "reason": err.get("type", "invalid")}
            for err in exc.errors()
        ]
        return JSONResponse(
            _body("VALIDATION_ERROR", _MESSAGES["VALIDATION_ERROR"], details),
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        logger.error(
            "unhandled_exception",
            exc_info=exc,
            extra={"event": "unhandled_exception", "errorType": type(exc).__name__},
        )
        return JSONResponse(_body("INTERNAL_SERVER_ERROR", _MESSAGES["INTERNAL_SERVER_ERROR"]), status_code=500)
