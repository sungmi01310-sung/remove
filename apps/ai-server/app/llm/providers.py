"""LLM Provider 인터페이스와 구현(Ollama 로컬 · Mock).

- 엔드포인트(base URL)는 서버 설정(AI_LLM_BASE_URL)으로만 정한다. 요청·사용자 입력으로 바꿀 수 없다.
- 외부 유료 API Provider는 구현하지 않았다(사용자 승인·Provider 설정 전에는 추가하지 않음).
  장애 시 다른 Provider로 조용히 전환(Fallback)하지 않는다 — 실패를 그대로 올린다.
- Mock Provider는 개발·테스트 전용이다. production에서는 선택 자체가 거부되며, 결과에 실제 모델 digest를 붙이지 않는다.
- 로그에는 Prompt·응답 본문을 남기지 않는다(모델 ID·소요 시간·Token 수·종료 사유만).
"""

from __future__ import annotations

import json
import logging
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any

import httpx

from app.llm.errors import LlmModelInvalid, LlmUnavailable
from app.llm.model_registry import LlmModelSpec

logger = logging.getLogger("app.llm")


@dataclass(frozen=True)
class GenerationConfig:
    temperature: float
    seed: int
    top_p: float
    num_ctx: int
    max_output_tokens: int

    def as_dict(self) -> dict[str, Any]:
        return {
            "temperature": self.temperature,
            "seed": self.seed,
            "topP": self.top_p,
            "numCtx": self.num_ctx,
            "maxOutputTokens": self.max_output_tokens,
        }


@dataclass(frozen=True)
class LlmResponse:
    text: str
    prompt_tokens: int | None
    completion_tokens: int | None
    duration_ms: float
    done_reason: str | None


@dataclass(frozen=True)
class ProviderIdentity:
    provider_type: str
    model_id: str
    upstream_model: str | None
    model_digest: str | None
    runtime_version: str | None
    is_mock: bool


class LlmProvider(ABC):
    provider_type: str

    @abstractmethod
    def identity(self) -> ProviderIdentity: ...

    @abstractmethod
    def health(self) -> tuple[bool, str | None]: ...

    @abstractmethod
    def generate_json(
        self, messages: list[dict[str, str]], schema: dict[str, Any], config: GenerationConfig
    ) -> LlmResponse: ...


class OllamaProvider(LlmProvider):
    provider_type = "OLLAMA"

    def __init__(
        self,
        base_url: str,
        spec: LlmModelSpec,
        timeout_s: float,
        keep_alive: str = "10m",
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._base = base_url.rstrip("/")
        self._spec = spec
        self._timeout = timeout_s
        self._keep_alive = keep_alive
        self._verified_digest: str | None = None
        self._runtime_version: str | None = None
        self._transport = transport  # 테스트용 주입(운영에서는 None)

    def _client(self, timeout: float) -> httpx.Client:
        # 리다이렉트를 따라가지 않는다(설정된 로컬 엔드포인트 외 주소로 전송 방지)
        return httpx.Client(
            base_url=self._base, timeout=timeout, follow_redirects=False, trust_env=False, transport=self._transport
        )

    def verify(self) -> None:
        """설치된 모델의 digest가 레지스트리 값과 같은지 확인(불일치 시 실행 거부)."""
        try:
            with self._client(10.0) as c:
                tags = c.get("/api/tags").json()
                self._runtime_version = str(c.get("/api/version").json().get("version", ""))[:40] or None
        except (httpx.HTTPError, ValueError) as exc:
            raise LlmUnavailable("LLM_PROVIDER_UNAVAILABLE") from exc
        for m in tags.get("models", []):
            if m.get("name") == self._spec.upstream_tag or m.get("model") == self._spec.upstream_tag:
                digest = str(m.get("digest", ""))
                if digest != self._spec.expected_digest:
                    raise LlmModelInvalid("LLM_MODEL_DIGEST_MISMATCH")
                self._verified_digest = digest
                return
        raise LlmUnavailable("LLM_MODEL_NOT_INSTALLED")

    def identity(self) -> ProviderIdentity:
        return ProviderIdentity(
            provider_type="OLLAMA",
            model_id=self._spec.model_id,
            upstream_model=self._spec.upstream_tag,
            model_digest=self._verified_digest,
            runtime_version=self._runtime_version,
            is_mock=False,
        )

    def health(self) -> tuple[bool, str | None]:
        try:
            self.verify()
        except (LlmUnavailable, LlmModelInvalid) as exc:
            return False, exc.code
        return True, None

    def generate_json(
        self, messages: list[dict[str, str]], schema: dict[str, Any], config: GenerationConfig
    ) -> LlmResponse:
        return self._chat(messages, config, format=schema)[0]

    def generate_with_tools(
        self, messages: list[dict[str, Any]], tools: list[dict[str, Any]], config: GenerationConfig
    ) -> tuple[LlmResponse, dict[str, Any]]:
        """Native Tool Calling(비교 평가용 단일 Agent). 모델이 낸 호출은 실행하지 않고 그대로 돌려준다."""
        return self._chat(messages, config, tools=tools)

    def _chat(
        self, messages: list[dict[str, Any]], config: GenerationConfig, **extra: Any
    ) -> tuple[LlmResponse, dict[str, Any]]:
        if self._verified_digest is None:
            self.verify()
        body = {
            "model": self._spec.upstream_tag,
            "messages": messages,
            **extra,
            "stream": False,
            "think": False,
            "keep_alive": self._keep_alive,
            "options": {
                "temperature": config.temperature,
                "seed": config.seed,
                "top_p": config.top_p,
                "num_ctx": config.num_ctx,
                "num_predict": config.max_output_tokens,
            },
        }
        t0 = time.perf_counter()
        try:
            with self._client(self._timeout) as c:
                r = c.post("/api/chat", json=body)
        except httpx.TimeoutException as exc:
            raise LlmUnavailable("LLM_TIMEOUT") from exc
        except httpx.HTTPError as exc:
            raise LlmUnavailable("LLM_PROVIDER_UNAVAILABLE") from exc
        if r.status_code == 404:
            raise LlmUnavailable("LLM_MODEL_NOT_INSTALLED")
        if r.status_code >= 500:
            raise LlmUnavailable("LLM_PROVIDER_UNAVAILABLE")
        if r.status_code != 200:
            raise LlmModelInvalid("LLM_REQUEST_REJECTED")
        try:
            data = r.json()
        except json.JSONDecodeError as exc:
            raise LlmUnavailable("LLM_PROVIDER_UNAVAILABLE") from exc
        elapsed = (time.perf_counter() - t0) * 1000
        pt = data.get("prompt_eval_count")
        ct = data.get("eval_count")
        resp = LlmResponse(
            text=str((data.get("message") or {}).get("content", "")),
            prompt_tokens=int(pt) if isinstance(pt, int) else None,
            completion_tokens=int(ct) if isinstance(ct, int) else None,
            duration_ms=round(elapsed, 1),
            done_reason=data.get("done_reason"),
        )
        logger.info(
            "llm_generation",
            extra={
                "event": "LLM_GENERATION",
                "modelId": self._spec.model_id,
                "durationMs": resp.duration_ms,
                "promptTokens": resp.prompt_tokens,
                "completionTokens": resp.completion_tokens,
                "doneReason": resp.done_reason,
            },
        )
        return resp, data.get("message") or {}


class MockProvider(LlmProvider):
    """개발·테스트 전용 결정적 Provider. 규칙 기반 추출기(rule_baseline)의 결과를 LLM 응답 형태로 돌려준다.

    실제 AI 결과가 아니다: identity.is_mock=true, digest=null. 테스트에서 `scripted` 응답을 주입할 수 있다.
    """

    provider_type = "MOCK"

    def __init__(self, spec: LlmModelSpec, scripted: list[str] | None = None) -> None:
        self._spec = spec
        self._scripted = list(scripted) if scripted is not None else None
        self.calls: list[list[dict[str, str]]] = []

    def identity(self) -> ProviderIdentity:
        return ProviderIdentity(
            provider_type="MOCK",
            model_id=self._spec.model_id,
            upstream_model=None,
            model_digest=None,
            runtime_version=None,
            is_mock=True,
        )

    def health(self) -> tuple[bool, str | None]:
        return True, None

    def generate_json(
        self, messages: list[dict[str, str]], schema: dict[str, Any], config: GenerationConfig
    ) -> LlmResponse:
        self.calls.append(messages)
        if self._scripted is not None:
            text = self._scripted.pop(0) if self._scripted else '{"facts": []}'
        elif "claims" in schema.get("properties", {}):
            from app.rag.generation.mock_answer import answer_from_rendered

            text = json.dumps(answer_from_rendered(messages[-1]["content"]), ensure_ascii=False)
        elif "toolNames" in schema.get("properties", {}):
            from app.agents.mock import mock_plan

            text = json.dumps(mock_plan(messages[1]["content"]), ensure_ascii=False)
        elif "statements" in schema.get("properties", {}):
            from app.agents.mock import mock_statements

            text = json.dumps(mock_statements(messages[1]["content"]), ensure_ascii=False)
        else:
            from app.llm.rule_baseline import extract_from_rendered

            facts = extract_from_rendered(messages[-1]["content"])
            if "s" in schema["properties"]["facts"]["items"].get("properties", {}):  # tn-extract-v2의 짧은 형식
                facts = [
                    {"s": f["evidence"][0]["segmentIndex"], "c": f["category"], "t": f["statement"]} for f in facts
                ]
            text = json.dumps({"facts": facts}, ensure_ascii=False)
        return LlmResponse(text=text, prompt_tokens=None, completion_tokens=None, duration_ms=0.0, done_reason="stop")
