"""AgentService·HttpGateway·내부 API·설정. LLM은 Mock, Checkpoint는 메모리(실제 DB 재개는 integration에서 확인)."""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import httpx
import psycopg
import pytest
from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
from prometheus_client import generate_latest

from app.agents.errors import AgentCancelled, AgentError, ToolError
from app.agents.gateway import HttpGateway
from app.agents.tools import TOOL_REGISTRY
from app.core.config import Settings
from app.core.exceptions import AppError
from app.core.metrics import build_metrics
from app.llm.errors import LlmUnavailable
from app.llm.model_registry import resolve_model
from app.llm.providers import LlmProvider, MockProvider
from app.main import create_app
from app.services.agent import AgentService
from tests.agent_fakes import FakeGateway, evidence
from tests.conftest import TEST_INTERNAL_TOKEN

GATEWAY_TOKEN = "test-gateway-token-0123456789abcdefghij"  # noqa: S105
ENV = {
    "AI_AGENT_ENABLED": "true",
    "AI_AGENT_GATEWAY_TOKEN": GATEWAY_TOKEN,
    "AI_AGENT_CHECKPOINT_URL": "postgresql://agent@127.0.0.1:1/none",
    "AI_INTERNAL_SERVICE_TOKEN": TEST_INTERNAL_TOKEN,
}
SPEC = resolve_model("mock-rule-extractor", "test", "mock")
POSTURE = "최근 두 번의 자세 측정값을 비교해 줘."
PREPARE = "최근 한 달간의 기록으로 다음 상담을 준비해 줘."


class MemoryCheckpoints:
    """CheckpointManager 자리(메모리)"""

    def __init__(self) -> None:
        self.saver = InMemorySaver()
        self.locks: dict[str, threading.Lock] = {}
        self.alive = True
        self.checks = 0

    def ready(self) -> bool:
        self.checks += 1
        return self.alive

    def count(self) -> int:
        return len(self.saver.storage)

    def close(self) -> None: ...

    @contextmanager
    def thread_lock(self, thread_id: str) -> Iterator[None]:
        if not self.alive:
            raise psycopg.OperationalError("db down")
        lock = self.locks.setdefault(thread_id, threading.Lock())
        if not lock.acquire(blocking=False):
            raise AgentError("AGENT_THREAD_BUSY", retryable=True)
        try:
            yield
        finally:
            lock.release()

    def delete(self, ids: list[str]) -> int:
        for t in ids:
            with self.thread_lock(t):
                self.saver.delete_thread(t)
        return len(ids)


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    for k, v in ENV.items():
        monkeypatch.setenv(k, v)
    return monkeypatch


def service(gw: FakeGateway, provider: LlmProvider | None = None) -> AgentService:
    return AgentService(
        Settings(),
        build_metrics(),
        asyncio.Semaphore(1),
        provider=provider or MockProvider(SPEC),
        gateway_factory=lambda _req: gw,
        checkpoints=MemoryCheckpoints(),  # type: ignore[arg-type]
    )


def fails(coro: Any) -> AppError:
    with pytest.raises(AppError) as e:
        asyncio.run(coro)
    return e.value


# ── 실행 ─────────────────────────────────────────────


def test_run_and_resume_through_service(env: pytest.MonkeyPatch) -> None:
    async def go() -> None:
        gw = FakeGateway(PREPARE)
        s = service(gw)
        first = await s.execute(gw.req())
        assert first.status == "WAITING_FOR_REVIEW"
        done = await s.execute(gw.req("RESUME", gw.decision()))
        assert done.status == "COMPLETED" and done.provider and done.provider.is_mock
        text = generate_latest(s._metrics.registry).decode()
        # 지표 이름표에 실행·대화 ID가 없다
        assert gw.run_id not in text and gw.thread_id not in text
        assert 'agent_llm_calls_total{node="synthesize_response"' in text or "agent_llm_calls_total" in text
        s.close()

    asyncio.run(go())


def test_llm_slot_is_free_while_reading_records(env: pytest.MonkeyPatch) -> None:
    """기록 조회가 느려도 다른 LLM 작업(일지·지식 답변)을 막지 않는다."""

    async def go() -> None:
        gw = FakeGateway(POSTURE)
        gw.delay = 0.3
        s = service(gw)
        task = asyncio.create_task(s.execute(gw.req()))
        await asyncio.sleep(0.1)
        await asyncio.wait_for(s._llm_slot.acquire(), 0.1)
        s._llm_slot.release()
        assert (await task).status == "COMPLETED"
        s.close()

    asyncio.run(go())


def test_busy_llm_slot_is_retryable_and_never_leaks(env: pytest.MonkeyPatch) -> None:
    async def go() -> None:
        gw = FakeGateway(PREPARE)
        s = service(gw)
        s._s = s._s.model_copy(update={"agent_timeout_seconds": 0.6})
        await s._llm_slot.acquire()
        with pytest.raises(AppError) as e:
            await s.execute(gw.req())
        assert (e.value.code, e.value.retryable) in {("AGENT_MODEL_UNAVAILABLE", True), ("AGENT_TOOL_FAILED", False)}
        s._llm_slot.release()
        await asyncio.sleep(0.05)
        assert not s._llm_slot.locked()
        s.close()

    asyncio.run(go())


class DownProvider(MockProvider):
    def generate_json(self, messages: Any, schema: Any, config: Any) -> Any:
        raise LlmUnavailable("CONNECTION_FAILED")


def test_model_outage_asks_for_retry(env: pytest.MonkeyPatch) -> None:
    gw = FakeGateway(PREPARE)
    e = fails(service(gw, DownProvider(SPEC)).execute(gw.req()))
    assert (e.code, e.message, e.status_code, e.retryable) == (
        "AGENT_MODEL_UNAVAILABLE", "AGENT_MODEL_UNAVAILABLE", 503, True,
    )  # fmt: skip


def test_cancelled_and_same_thread_and_checkpoint_errors(env: pytest.MonkeyPatch) -> None:
    gw = FakeGateway(POSTURE)
    gw.cancelled = True
    assert fails(service(gw).execute(gw.req())).code == "AGENT_RUN_CANCELLED"

    async def same_thread() -> None:
        gw = FakeGateway(POSTURE)
        gw.delay = 0.3
        s = service(gw)
        out = await asyncio.gather(s.execute(gw.req()), s.execute(gw.req()), return_exceptions=True)
        assert sorted(type(o).__name__ for o in out) == ["AgentExecuteResponse", "AppError"]
        busy = next(o for o in out if isinstance(o, AppError))
        assert (busy.code, busy.retryable) == ("AGENT_THREAD_BUSY", True)
        s.close()

    asyncio.run(same_thread())
    gw = FakeGateway(POSTURE)
    s = service(gw)
    s._checkpoints.alive = False  # type: ignore[union-attr]
    e = fails(s.execute(gw.req()))
    assert (e.code, e.retryable, gw.calls) == ("AGENT_CHECKPOINT_FAILED", True, [])


def test_disabled_llm_still_serves_rule_only_requests(env: pytest.MonkeyPatch) -> None:
    env.setenv("AI_LLM_ENABLED", "false")
    for request, ok in ((POSTURE, True), (PREPARE, False)):
        gw = FakeGateway(request)
        s = service(gw)
        s._provider = None  # 설정에 따라 고르게 한다
        if ok:
            assert asyncio.run(s.execute(gw.req())).status == "COMPLETED"
        else:
            # 모델이 없으면 지어내지 않고 실패로 끝낸다(재시도해도 같으므로 재시도하지 않음)
            out = asyncio.run(s.execute(gw.req()))
            assert (out.status, out.error_code, len(gw.drafts)) == ("FAILED", "AGENT_MODEL_UNAVAILABLE", 0)


def test_error_messages_and_logs_have_no_content(env: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    gw = FakeGateway(PREPARE)
    fails(service(gw, DownProvider(SPEC)).execute(gw.req()))
    text = json.dumps([r.__dict__ for r in caplog.records], default=str, ensure_ascii=False)
    for secret in ("무릎", "상담을 준비", GATEWAY_TOKEN, "c" * 43, gw.run_id):
        assert secret not in text


# ── Gateway 클라이언트 ───────────────────────────────


def http(handler: Any, attempts: list[httpx.Request] | None = None) -> HttpGateway:
    def h(r: httpx.Request) -> httpx.Response:
        if attempts is not None:
            attempts.append(r)
        return handler(r)

    return HttpGateway("http://api:4000/", GATEWAY_TOKEN, "run-1", "att-1", "cap-1", transport=httpx.MockTransport(h))


def err(status: int, code: str) -> httpx.Response:
    return httpx.Response(status, json={"success": False, "error": {"code": code, "message": "x"}})


TOOL = TOOL_REGISTRY["get_posture_results"]
CALL = {"toolCallId": "tc_" + "a" * 24, "arguments": {"period": "LAST_30_DAYS"}}


def test_gateway_sends_credentials_only_in_headers() -> None:
    seen: list[httpx.Request] = []
    body = {
        "toolCallId": "tc_" + "a" * 24, "toolName": "get_posture_results",
        "evidence": [evidence(1, value=1.0, unit="deg")],
        "missing": [], "excluded": {}, "limitations": [], "replayed": False,
    }  # fmt: skip
    out = http(lambda _r: httpx.Response(200, json={"success": True, "data": body}), seen).run_tool(TOOL, CALL)
    r = seen[0]
    assert out.evidence[0].value == 1.0
    assert str(r.url) == "http://api:4000/api/v1/internal/agent/runs/run-1/tools/get_posture_results"
    assert r.headers["authorization"] == f"Bearer {GATEWAY_TOKEN}"
    assert (r.headers["x-agent-capability"], r.headers["x-agent-attempt"]) == ("cap-1", "att-1")
    assert json.loads(r.content) == CALL


@pytest.mark.parametrize(
    ("status", "code", "exc", "expected", "tries"),
    [
        (409, "AGENT_RUN_CANCELLED", AgentCancelled, "AGENT_RUN_CANCELLED", 1),
        (403, "AGENT_CONSENT_REVOKED", AgentError, "AGENT_CONSENT_REVOKED", 1),
        (403, "AGENT_TOOL_ACCESS_DENIED", AgentError, "AGENT_TOOL_ACCESS_DENIED", 1),
        (400, "AGENT_TOOL_ARGUMENT_INVALID", ToolError, "AGENT_TOOL_ARGUMENT_INVALID", 1),
        (401, "UNAUTHORIZED", AgentError, "AGENT_CONTEXT_INVALID", 1),
        (503, "AGENT_TOOL_FAILED", ToolError, "AGENT_TOOL_FAILED", TOOL.max_attempts),
        (500, "INTERNAL_SERVER_ERROR", ToolError, "AGENT_TOOL_FAILED", TOOL.max_attempts),
    ],
)
def test_gateway_error_mapping(status: int, code: str, exc: type, expected: str, tries: int) -> None:
    seen: list[httpx.Request] = []
    with pytest.raises(exc) as e:
        http(lambda _r: err(status, code), seen).run_tool(TOOL, CALL)
    assert e.value.code == expected and len(seen) == tries


def test_gateway_timeout_redirect_and_malformed() -> None:
    def slow(_r: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow")

    with pytest.raises(ToolError) as e:
        http(slow).run_tool(TOOL, CALL)
    assert e.value.code == "AGENT_TOOL_TIMEOUT"
    # 다른 주소로 따라가지 않는다(권한 Token 유출 방지)
    seen: list[httpx.Request] = []
    with pytest.raises(AgentError):
        http(lambda _r: httpx.Response(302, headers={"location": "http://evil/"}), seen).context()
    assert {r.url.host for r in seen} == {"api"}
    with pytest.raises(AgentError):
        http(lambda _r: httpx.Response(200, json={"data": {"extra": 1}})).context()
    with pytest.raises(AgentError):
        http(lambda _r: httpx.Response(200, text="<html>")).context()


# ── 설정·내부 API ────────────────────────────────────


@pytest.mark.parametrize(
    ("key", "value", "match"),
    [
        ("AI_AGENT_GATEWAY_TOKEN", "", "AI_AGENT_GATEWAY_TOKEN"),
        ("AI_AGENT_GATEWAY_TOKEN", "short", "AI_AGENT_GATEWAY_TOKEN"),
        ("AI_AGENT_GATEWAY_TOKEN", TEST_INTERNAL_TOKEN, "must differ"),
        ("AI_AGENT_CHECKPOINT_URL", "", "AI_AGENT_CHECKPOINT_URL"),
        ("AI_AGENT_GATEWAY_URL", "http://user:pw@api", "without credentials"),
        ("AI_AGENT_GATEWAY_URL", "file:///etc/passwd", "http"),
    ],
)
def test_unsafe_settings_do_not_start(env: pytest.MonkeyPatch, key: str, value: str, match: str) -> None:
    env.setenv(key, value)
    with pytest.raises(ValueError, match=match):
        Settings()


def test_secrets_are_masked(env: pytest.MonkeyPatch) -> None:
    assert GATEWAY_TOKEN not in repr(Settings())
    gw = FakeGateway(POSTURE)
    assert "c" * 43 not in repr(gw.req())


def test_api_requires_token_and_reports_disabled(internal_client: TestClient) -> None:
    body = FakeGateway(POSTURE).req().model_dump(mode="json")
    for method, path in (("post", "execute"), ("post", "threads/delete"), ("get", "status")):
        r = internal_client.request(method, f"/internal/v1/agent/{path}", headers={"Authorization": "Bearer no"})
        assert r.status_code == 401
    r = internal_client.post("/internal/v1/agent/execute", json=body)
    assert (r.status_code, r.json()["error"]["code"]) == (422, "AGENT_UNAVAILABLE")
    s = internal_client.get("/internal/v1/agent/status").json()
    assert (s["enabled"], s["checkpointer"]) == (False, "UNAVAILABLE")
    # 계약에 없는 항목은 받지 않는다
    assert internal_client.post("/internal/v1/agent/execute", json={**body, "patientId": "x"}).status_code in (400, 422)


def test_api_runs_graph(env: pytest.MonkeyPatch) -> None:
    env.setenv("AI_LLM_PROVIDER", "mock")
    gw = FakeGateway(POSTURE)
    with TestClient(create_app()) as c:
        c.headers.update({"Authorization": f"Bearer {TEST_INTERNAL_TOKEN}"})
        c.app.state.agent = service(gw)  # type: ignore[attr-defined]
        r = c.post("/internal/v1/agent/execute", json=gw.req().model_dump(mode="json"))
        assert (r.status_code, r.json()["status"], r.json()["route"]) == (200, "COMPLETED", "FAST_PATH")
        s = c.get("/internal/v1/agent/status").json()
        assert (s["checkpointer"], s["checkpointCount"], s["graphVersion"]) == ("READY", 1, "1.0.0")
        d = c.post("/internal/v1/agent/threads/delete", json={"threadIds": [gw.thread_id]})
        assert d.json()["deleted"] == 1
        assert c.post(
            "/internal/v1/agent/threads/delete", json={"threadIds": [str(uuid.uuid4())] * 201}
        ).status_code in (400, 422)


def test_server_starts_without_agent_packages_when_copilot_is_off() -> None:
    """LangGraph·psycopg를 설치하지 않은 서버(requirements-agent.txt 제외)도 Copilot이 꺼져 있으면 켜져야 한다."""
    code = """
import sys
class Missing:
    def find_spec(self, name, path=None, target=None):
        if name.split(".")[0] in {"langgraph", "psycopg", "psycopg_pool", "langchain_core"}:
            raise ModuleNotFoundError(name)
sys.meta_path.insert(0, Missing())
from fastapi.testclient import TestClient
from app.core.config import Settings
from app.main import create_app
with TestClient(create_app(Settings(_env_file=None, environment="test"))) as client:
    assert client.get("/health/ready").status_code == 200
"""
    env = {k: v for k, v in os.environ.items() if not k.startswith(("AI_", "OBJECT_"))}
    env |= {"APP_ENV": "test", "AI_INTERNAL_SERVICE_TOKEN": TEST_INTERNAL_TOKEN, "PYTHONUTF8": "1"}
    env |= {"AI_AGENT_ENABLED": "false", "AI_AGENT_CHECKPOINT_URL": ""}  # 로컬 .env 값을 덮어쓴다
    out = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True, timeout=120)  # noqa: S603
    assert out.returncode == 0, out.stderr[-2000:]
