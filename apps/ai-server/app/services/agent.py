"""AI Copilot 실행 서비스(STEP 17). Graph(동기)를 별도 스레드에서 돌리고 오류·지표·LLM 슬롯을 맡는다.

- LLM은 STEP 15 일지·STEP 16 답변과 같은 슬롯을 쓴다. 슬롯은 LLM 호출 동안만 잡는다(기록 조회·검토 대기 중에는 비움).
- LangGraph·psycopg(requirements-agent.txt)는 Checkpoint가 설정됐을 때만 불러온다. Copilot을 끈 서버는 없어도 켜진다.
- 재시도할 수 있는 오류는 503으로 올려 BullMQ가 다시 부르게 하고, 그때 Checkpoint에서 이어서 실행한다.
"""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import CancelledError, ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any

from app.agents import GRAPH_VERSION
from app.agents.budget import DEFAULT_BUDGET
from app.agents.errors import AgentCancelled, AgentError
from app.agents.gateway import Gateway, HttpGateway
from app.agents.llm import AgentLlm
from app.core.config import Settings
from app.core.exceptions import AppError
from app.core.metrics import AiMetrics
from app.engines.therapy_note import build_provider
from app.llm.errors import LlmError, LlmModelInvalid, LlmUnavailable
from app.llm.model_registry import resolve_model
from app.llm.providers import GenerationConfig, LlmProvider, LlmResponse, ProviderIdentity
from app.schemas.agent import (
    AgentExecuteRequest,
    AgentExecuteResponse,
    AgentStatusResponse,
    AgentThreadsDeleteResponse,
)

if TYPE_CHECKING:
    from app.agents.persistence import CheckpointManager

logger = logging.getLogger("app.agent")
HEALTH_TTL_SECONDS = 15.0


class _DisabledProvider(LlmProvider):
    """LLM이 꺼진 서버. 규칙만으로 되는 요청은 처리하고, 모델이 필요한 요청은 실패로 끝낸다."""

    provider_type = "OLLAMA"

    def __init__(self, model_id: str) -> None:
        self._model_id = model_id

    def identity(self) -> ProviderIdentity:
        return ProviderIdentity("OLLAMA", self._model_id, None, None, None, False)

    def health(self) -> tuple[bool, str | None]:
        return False, "DISABLED_BY_CONFIG"

    def generate_json(self, messages: Any, schema: Any, config: Any) -> LlmResponse:
        raise LlmModelInvalid("DISABLED_BY_CONFIG")


class AgentService:
    def __init__(
        self,
        settings: Settings,
        metrics: AiMetrics,
        llm_semaphore: asyncio.Semaphore,
        *,
        provider: LlmProvider | None = None,
        gateway_factory: Callable[[AgentExecuteRequest], Gateway] | None = None,
        checkpoints: CheckpointManager | None = None,
    ) -> None:
        self._s = settings
        self._metrics = metrics
        self._llm_slot = llm_semaphore
        self._provider = provider
        self._gateway_factory = gateway_factory or self._http_gateway
        url = settings.agent_checkpoint_url
        self._checkpoints = checkpoints
        self._graph = None
        self._db_errors: tuple[type[Exception], ...] = ()
        if checkpoints or url:
            from app.agents.graph import build_graph
            from app.agents.persistence import DB_ERRORS, CheckpointManager

            if self._checkpoints is None and url:
                self._checkpoints = CheckpointManager(url.get_secret_value(), settings.agent_max_concurrency * 3)
            assert self._checkpoints is not None  # noqa: S101 - 위 조건에서 정해짐
            self._db_errors = DB_ERRORS
            self._graph = build_graph(self._checkpoints.saver)
        self._threads = ThreadPoolExecutor(settings.agent_max_concurrency, thread_name_prefix="agent-graph")
        self._slots = asyncio.Semaphore(settings.agent_max_concurrency)
        self._lock = threading.Lock()
        self._health: tuple[float, tuple[bool, str | None]] | None = None

    def close(self) -> None:
        self._threads.shutdown(wait=False, cancel_futures=True)
        if self._checkpoints:
            self._checkpoints.close()

    # ── 상태 ─────────────────────────────────────────────

    def llm(self) -> LlmProvider:
        with self._lock:
            if self._provider is None:
                s = self._s
                self._provider = (
                    build_provider(s, resolve_model(s.llm_model_id, s.environment, s.llm_provider))
                    if s.llm_enabled
                    else _DisabledProvider(s.llm_model_id)
                )
            return self._provider

    def status(self) -> tuple[bool, str | None]:
        if not self._s.agent_enabled or self._checkpoints is None:
            return False, "DISABLED_BY_CONFIG"
        now = time.monotonic()
        if self._health and now - self._health[0] < HEALTH_TTL_SECONDS:
            return self._health[1]
        result = (True, None) if self._checkpoints.ready() else (False, "CHECKPOINT_UNAVAILABLE")
        self._health = (now, result)
        return result

    async def status_detail(self) -> AgentStatusResponse:
        ok, reason = await asyncio.to_thread(self.status)
        count = None
        if ok and self._checkpoints:
            try:
                count = await asyncio.to_thread(self._checkpoints.count)
            except self._db_errors:
                ok, reason = False, "CHECKPOINT_UNAVAILABLE"
        try:
            llm_ok, llm_reason = await asyncio.to_thread(lambda: self.llm().health())
        except LlmError as exc:
            llm_ok, llm_reason = False, exc.code
        return AgentStatusResponse(
            enabled=self._s.agent_enabled,
            graph_version=GRAPH_VERSION,
            checkpointer="READY" if ok else "UNAVAILABLE",
            checkpoint_count=count,
            llm_available=llm_ok,
            llm_model_id=self._s.llm_model_id,
            reason=reason or llm_reason,
        )

    # ── 실행 ─────────────────────────────────────────────

    def _http_gateway(self, req: AgentExecuteRequest) -> Gateway:
        token = self._s.agent_gateway_token
        return HttpGateway(
            self._s.agent_gateway_url,
            token.get_secret_value() if token else "",
            str(req.run_id),
            str(req.attempt_id),
            req.capability_token,
        )

    def _slot(self, loop: asyncio.AbstractEventLoop, deadline: float) -> Callable[[], Any]:
        @contextmanager
        def hold() -> Iterator[None]:
            fut = asyncio.run_coroutine_threadsafe(self._llm_slot.acquire(), loop)
            try:
                fut.result(timeout=max(0.1, deadline - time.monotonic()))
            except (FutureTimeout, CancelledError) as exc:
                if not fut.cancel() and fut.done() and not fut.cancelled():
                    loop.call_soon_threadsafe(self._llm_slot.release)
                raise LlmUnavailable("LLM_BUSY") from exc
            self._metrics.llm_active_generations.inc()
            try:
                yield
            finally:
                self._metrics.llm_active_generations.dec()
                loop.call_soon_threadsafe(self._llm_slot.release)

        return hold

    def _observe(self, span: dict[str, Any]) -> None:
        m, seconds = self._metrics, (span["durationMs"] or 0) / 1000
        if span["kind"] == "LLM":
            m.agent_llm_calls_total.labels(span["name"], "error" if span["errorCode"] else "success").inc()
            m.agent_llm_duration_seconds.labels(span["name"]).observe(seconds)
            m.agent_llm_tokens_total.labels("input").inc(span["inputTokens"] or 0)
            m.agent_llm_tokens_total.labels("output").inc(span["outputTokens"] or 0)
            return
        m.agent_node_duration_seconds.labels(span["name"]).observe(seconds)
        if span["errorCode"]:
            m.agent_node_errors_total.labels(span["name"], span["errorCode"]).inc()

    async def execute(self, req: AgentExecuteRequest) -> AgentExecuteResponse:
        if not self._s.agent_enabled or self._graph is None:
            raise AppError("AGENT_UNAVAILABLE", status_code=422, retryable=False)
        try:
            await asyncio.wait_for(self._slots.acquire(), timeout=self._s.concurrency_wait_seconds)
        except TimeoutError as exc:
            self._metrics.capacity_rejections.inc()
            raise AppError("CAPACITY_EXCEEDED", status_code=503, retryable=True) from exc
        loop = asyncio.get_running_loop()
        future = loop.run_in_executor(self._threads, self._execute, req, loop)
        # 호출한 쪽이 끊겨도 스레드는 다음 Gateway 확인까지 돈다 → 끝난 뒤에 자리를 돌려준다
        future.add_done_callback(lambda f: (self._slots.release(), f.cancelled() or f.exception()))
        return await asyncio.shield(future)

    def _execute(self, req: AgentExecuteRequest, loop: asyncio.AbstractEventLoop) -> AgentExecuteResponse:
        from app.agents.graph import ExecContext
        from app.agents.runner import run_graph

        assert self._checkpoints is not None  # noqa: S101 - execute()에서 확인함
        t0 = time.monotonic()
        deadline = t0 + self._s.agent_timeout_seconds
        s, gateway = self._s, self._gateway_factory(req)
        ctx = ExecContext(
            gateway=gateway,
            llm=AgentLlm(
                self.llm(),
                GenerationConfig(s.llm_temperature, s.llm_seed, 1.0, s.llm_num_ctx, DEFAULT_BUDGET.max_output_tokens),
                DEFAULT_BUDGET,
                self._slot(loop, deadline),
            ),
            deadline=deadline,
            observe=self._observe,
        )
        status, code = "ERROR", "INTERNAL_SERVER_ERROR"
        self._metrics.agent_active_runs.inc()
        try:
            with self._checkpoints.thread_lock(str(req.thread_id)):
                out = run_graph(self._graph, req, ctx)
            status, code = out.status, out.error_code or ""
            return out
        except AgentCancelled as exc:
            status, code = "CANCELLED", exc.code
            raise AppError("AGENT_RUN_CANCELLED", status_code=409, retryable=False) from exc
        except AgentError as exc:
            code = exc.code
            public = exc.code if exc.code in _PUBLIC else "AGENT_TOOL_FAILED"
            raise AppError(
                public,  # type: ignore[arg-type]
                message=exc.code,
                status_code=503 if exc.retryable else 409,
                retryable=exc.retryable,
            ) from exc
        except self._db_errors as exc:
            code = "AGENT_CHECKPOINT_FAILED"
            self._metrics.agent_checkpoint_errors_total.inc()
            raise AppError("AGENT_CHECKPOINT_FAILED", status_code=503, retryable=True) from exc
        finally:
            if isinstance(gateway, HttpGateway):
                gateway.close()
            self._metrics.agent_active_runs.dec()
            self._metrics.agent_runs_total.labels(req.mode, status).inc()
            self._metrics.agent_run_duration_seconds.labels(req.mode).observe(time.monotonic() - t0)
            logger.info(
                "agent_execution",
                extra={
                    "event": "AGENT_EXECUTION",
                    "operation": req.mode,
                    "status": status,
                    "durationMs": round((time.monotonic() - t0) * 1000, 1),
                    "errorCode": code or None,
                },
            )

    async def delete_threads(self, thread_ids: list[str]) -> AgentThreadsDeleteResponse:
        if self._checkpoints is None:
            raise AppError("AGENT_UNAVAILABLE", status_code=422, retryable=False)
        try:
            n = await asyncio.to_thread(self._checkpoints.delete, thread_ids)
        except AgentError as exc:
            raise AppError("AGENT_THREAD_BUSY", status_code=503, retryable=True) from exc
        except self._db_errors as exc:
            self._metrics.agent_checkpoint_errors_total.inc()
            raise AppError("AGENT_CHECKPOINT_FAILED", status_code=503, retryable=True) from exc
        return AgentThreadsDeleteResponse(deleted=n)


_PUBLIC = {
    "AGENT_THREAD_BUSY",
    "AGENT_MODEL_UNAVAILABLE",
    "AGENT_TOOL_FAILED",
    "AGENT_CHECKPOINT_FAILED",
    "AGENT_CHECKPOINT_INCOMPATIBLE",
    "AGENT_CONTEXT_INVALID",
    "AGENT_REVIEW_CONFLICT",
}
