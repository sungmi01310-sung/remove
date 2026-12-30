"""LLM 실행 사유 코드. 메시지에는 상담 원문·Prompt·모델 출력 내용을 넣지 않는다."""

from __future__ import annotations


class LlmError(Exception):
    code: str = "LLM_ERROR"
    retryable: bool = False
    status_code: int = 422

    def __init__(self, code: str | None = None) -> None:
        if code:
            self.code = code
        super().__init__(self.code)


class LlmUnavailable(LlmError):
    """Provider 미기동·연결 실패·모델 미설치 — 재시도 가능(다른 Provider로 전환하지 않음)."""

    code = "LLM_PROVIDER_UNAVAILABLE"
    retryable = True
    status_code = 503


class LlmModelInvalid(LlmError):
    """허용 목록에 없는 모델·digest 불일치·운영 환경의 Mock — 재시도 불가."""

    code = "LLM_MODEL_NOT_ALLOWED"


class LlmInputInvalid(LlmError):
    """입력 해시 불일치·입력 과대(조용히 자르지 않음) — 재시도 불가."""

    code = "NOTE_INPUT_INVALID"


class LlmOutputInvalid(LlmError):
    """구조화 출력이 정해진 횟수 재시도 후에도 스키마를 통과하지 못함 — 재시도 불가."""

    code = "LLM_OUTPUT_INVALID"
