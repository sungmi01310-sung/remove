"""Agent의 LLM 호출 한 곳. 한도·동시 실행 슬롯·구조화 출력 재시도·사용량 기록을 맡는다.

- 다른 모델·외부 API로 바꾸지 않는다. 연결 실패는 그대로 올려 작업 단위로 재시도한다.
- 입력·출력 본문은 로그·추적·State에 남기지 않는다.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from contextlib import AbstractContextManager, nullcontext
from typing import Any, Protocol, TypeVar

from app.agents.budget import AgentBudget
from app.agents.errors import AgentError
from app.agents.prompts import AGENT_PROMPTS, REPAIR_JSON
from app.llm.errors import LlmError
from app.llm.providers import GenerationConfig, LlmProvider, LlmResponse

T = TypeVar("T")


class SpanSink(Protocol):
    def llm_span(self, node: str, prompt: str, response: LlmResponse | None, retry: int, error: str | None) -> Any: ...


class AgentLlm:
    def __init__(
        self,
        provider: LlmProvider,
        config: GenerationConfig,
        budget: AgentBudget,
        slot: Callable[[], AbstractContextManager[Any]] = nullcontext,
    ) -> None:
        self.provider = provider
        self._config = config
        self._budget = budget
        self._slot = slot

    def provider_info(self) -> dict[str, Any]:
        i = self.provider.identity()
        return {
            "providerType": i.provider_type,
            "modelId": i.model_id,
            "upstreamModel": i.upstream_model,
            "modelDigest": i.model_digest,
            "runtimeVersion": i.runtime_version,
            "isMock": i.is_mock,
        }

    def call(
        self,
        *,
        node: str,
        prompt_version: str,
        values: dict[str, str],
        schema: dict[str, Any],
        parse: Callable[[Any], T],
        used_calls: int,
        max_output_tokens: int,
        spans: SpanSink,
    ) -> tuple[T, dict[str, Any]]:
        """parse가 ValueError를 내면 한 번만 다시 요청한다. 돌려주는 dict는 State 갱신 값(사용량)."""
        prompt = AGENT_PROMPTS[prompt_version]
        messages = prompt.messages(**values)
        cfg = GenerationConfig(
            self._config.temperature, self._config.seed, self._config.top_p, self._config.num_ctx, max_output_tokens
        )
        usage = {"llm_call_count": 0, "schema_retry_count": 0, "prompt_tokens": 0, "completion_tokens": 0, "llm_ms": 0}
        for attempt in range(self._budget.max_schema_retries + 1):
            if used_calls + usage["llm_call_count"] >= self._budget.max_llm_calls:
                raise AgentError("AGENT_BUDGET_EXCEEDED")
            finish = spans.llm_span(node, prompt_version, None, attempt, None)
            try:
                with self._slot():
                    r = self.provider.generate_json(messages, schema, cfg)
            except LlmError as exc:
                finish(None, exc.code)
                # 대기·연결 실패만 작업 재시도 대상. 모델 불일치·허용 목록 위반은 바로 끝낸다
                raise AgentError("AGENT_MODEL_UNAVAILABLE", retryable=exc.retryable) from exc
            usage["llm_call_count"] += 1
            usage["prompt_tokens"] += r.prompt_tokens or 0
            usage["completion_tokens"] += r.completion_tokens or 0
            usage["llm_ms"] += round(r.duration_ms)
            try:
                if r.done_reason == "length":
                    raise ValueError("truncated")
                value = parse(json.loads(r.text))
            except (ValueError, KeyError, TypeError, AttributeError):
                finish(r, "LLM_OUTPUT_INVALID")
                if attempt < self._budget.max_schema_retries:
                    usage["schema_retry_count"] += 1
                    messages = [*messages, {"role": "user", "content": REPAIR_JSON}]
                    continue
                raise AgentError("AGENT_VALIDATION_FAILED") from None
            finish(r, None)
            return value, {
                **usage,
                "prompts": {prompt_version: {"sha256": prompt.sha256}},
                "provider": self.provider_info(),
            }
        raise AssertionError("unreachable")


def sha256_json(value: Any) -> str:
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()
