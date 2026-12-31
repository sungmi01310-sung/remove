"""Agent 실행 오류. 메시지에는 요청·기록 내용을 넣지 않는다(고정 코드만)."""

from __future__ import annotations


class AgentError(Exception):
    """retryable=True는 작업을 다시 시도(Checkpoint에서 이어서)하고, False는 실행을 끝낸다."""

    def __init__(self, code: str, *, retryable: bool = False) -> None:
        self.code = code
        self.retryable = retryable
        super().__init__(code)


class AgentCancelled(AgentError):
    """취소·권한 상실·더 최신 시도로 교체됨 — 결과를 저장하지 않고 멈춘다."""

    def __init__(self, code: str = "AGENT_RUN_CANCELLED") -> None:
        super().__init__(code)


class ToolError(AgentError):
    """Tool 하나의 실패. 접근 거부·동의 철회가 아니면 다른 결과로 계속한다(PARTIAL)."""
