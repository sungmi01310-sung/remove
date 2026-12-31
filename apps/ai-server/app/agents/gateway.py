"""NestJS Clinical Tool Gateway 클라이언트.

- 주소·서비스 Token은 서버 설정, 실행 권한 Token은 요청마다 받는다. 모델·State·로그에는 주지 않는다.
- 권한·동의·기간·취소 여부는 매 호출마다 Gateway가 DB 기준으로 다시 확인한다.
"""

from __future__ import annotations

import time
from typing import Any, Protocol

import httpx
from pydantic import ValidationError

from app.agents.errors import AgentCancelled, AgentError, ToolError
from app.agents.tools import AgentToolDefinition
from app.schemas.agent import AgentDraftContent, AgentDraftRef, AgentEvidence, AgentRunContext, AgentToolResult

# 실행 전체를 끝내야 하는 Gateway 응답
_FATAL = {"AGENT_CONTEXT_INVALID", "AGENT_CONSENT_REVOKED", "AGENT_TOOL_ACCESS_DENIED", "AGENT_EVIDENCE_STALE"}


class Gateway(Protocol):
    def context(self) -> AgentRunContext: ...
    def events(self, status: str | None, spans: list[dict[str, Any]], plan: dict[str, Any] | None = None) -> None: ...
    def run_tool(self, tool: AgentToolDefinition, call: dict[str, Any]) -> AgentToolResult: ...
    def evidence(self, ids: list[str]) -> tuple[list[AgentEvidence], dict[str, str]]: ...
    def put_artifact(self, key: str, content: dict[str, Any]) -> str: ...
    def get_artifact(self, key: str) -> tuple[dict[str, Any], str]: ...
    def create_draft(self, content: AgentDraftContent, evidence_ids: list[str]) -> AgentDraftRef: ...


class HttpGateway:
    def __init__(
        self,
        base_url: str,
        service_token: str,
        run_id: str,
        attempt_id: str,
        capability: str,
        *,
        timeout: float = 15.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._client = httpx.Client(
            base_url=f"{base_url.rstrip('/')}/api/v1/internal/agent/runs/{run_id}",
            headers={
                "authorization": f"Bearer {service_token}",
                "x-agent-capability": capability,
                "x-agent-attempt": attempt_id,
            },
            timeout=timeout,
            follow_redirects=False,
            trust_env=False,
            transport=transport,
        )

    def close(self) -> None:
        self._client.close()

    def _call(
        self, method: str, path: str, body: Any = None, *, timeout: float | None = None, attempts: int = 3
    ) -> Any:
        for n in range(1, attempts + 1):
            try:
                r = self._client.request(
                    method, path, json=body, timeout=timeout if timeout else httpx.USE_CLIENT_DEFAULT
                )
            except httpx.TimeoutException:
                err = AgentError("AGENT_TOOL_TIMEOUT", retryable=True)
            except httpx.HTTPError:
                err = AgentError("AGENT_TOOL_FAILED", retryable=True)
            else:
                if r.status_code < 300:
                    try:
                        return r.json().get("data")
                    except ValueError:
                        raise AgentError("AGENT_TOOL_FAILED") from None
                err = self._error(r)
                if not err.retryable:
                    raise err
            if n < attempts:
                time.sleep(0.2 * n)
        raise err

    @staticmethod
    def _error(r: httpx.Response) -> AgentError:
        try:
            code = str(r.json()["error"]["code"])
        except (ValueError, KeyError, TypeError):
            code = ""
        if code == "AGENT_RUN_CANCELLED":
            return AgentCancelled()
        if code in _FATAL or code in ("AGENT_TOOL_NOT_FOUND", "AGENT_TOOL_ARGUMENT_INVALID", "AGENT_REVIEW_CONFLICT"):
            return AgentError(code)
        if r.status_code in (401, 403):
            return AgentError("AGENT_CONTEXT_INVALID")
        if r.status_code in (429, 502, 503, 504) or r.status_code >= 500:
            return AgentError("AGENT_TOOL_FAILED", retryable=True)
        return AgentError("AGENT_TOOL_FAILED")

    def context(self) -> AgentRunContext:
        return self._parse(AgentRunContext, self._call("GET", "/context"))

    def events(self, status: str | None, spans: list[dict[str, Any]], plan: dict[str, Any] | None = None) -> None:
        self._call("POST", "/events", {"status": status, "spans": spans, "plan": plan})

    def run_tool(self, tool: AgentToolDefinition, call: dict[str, Any]) -> AgentToolResult:
        body = {"toolCallId": call["toolCallId"], "arguments": call["arguments"]}
        try:
            data = self._call(
                "POST", f"/tools/{tool.name}", body, timeout=tool.timeout_seconds, attempts=tool.max_attempts
            )
            return self._parse(AgentToolResult, data)
        except AgentCancelled:
            raise
        except AgentError as exc:
            if exc.code in _FATAL:
                raise
            # Tool 하나의 실패는 다른 결과까지 버리지 않는다(호출자가 PARTIAL로 표시)
            raise ToolError(exc.code) from exc

    def evidence(self, ids: list[str]) -> tuple[list[AgentEvidence], dict[str, str]]:
        """지금 볼 수 있는 근거와, 볼 수 없거나 바뀐 근거의 상태."""
        if not ids:
            return [], {}
        data = self._call("POST", "/evidence/resolve", {"evidenceIds": ids})
        items = [self._parse(AgentEvidence, e) for e in data["evidence"]]
        return items, {str(k): str(v) for k, v in data["unavailable"].items()}

    def put_artifact(self, key: str, content: dict[str, Any]) -> str:
        return str(self._call("PUT", f"/artifacts/{key}", {"content": content})["sha256"])

    def get_artifact(self, key: str) -> tuple[dict[str, Any], str]:
        data = self._call("GET", f"/artifacts/{key}")
        return data["content"], str(data["sha256"])

    def create_draft(self, content: AgentDraftContent, evidence_ids: list[str]) -> AgentDraftRef:
        body = {"content": content.model_dump(mode="json"), "evidenceIds": evidence_ids}
        return self._parse(AgentDraftRef, self._call("POST", "/drafts", body))

    @staticmethod
    def _parse(model: Any, data: Any) -> Any:
        try:
            return model.model_validate(data)
        except ValidationError:
            raise AgentError("AGENT_TOOL_FAILED") from None
