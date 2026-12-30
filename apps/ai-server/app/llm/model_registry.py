"""LLM 모델 레지스트리(허용 목록 + digest 고정).

- 허용 목록(llm_model_manifest.json)에 없는 모델은 실행하지 않는다. 사용자가 모델명·URL을 지정할 수 없다.
- Ollama 모델은 설치된 digest가 expectedDigest와 같을 때만 실행한다(providers.OllamaProvider.verify).
- Mock 항목은 allowedEnvironments에 production이 없다 → 운영에서 선택 불가.
- 라이선스·크기·양자화 값은 실제 런타임(`ollama show`, `/api/tags`)에서 읽어 기록했다.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.llm.errors import LlmModelInvalid

MANIFEST_PATH = Path(__file__).with_name("llm_model_manifest.json")


@dataclass(frozen=True)
class LlmModelSpec:
    model_id: str
    provider: str
    upstream_tag: str | None
    expected_digest: str | None
    size_bytes: int | None
    parameter_size: str | None
    quantization: str | None
    license: str | None
    approval_status: str
    evaluation_status: str
    allowed_environments: tuple[str, ...]

    @property
    def is_mock(self) -> bool:
        return self.provider == "MOCK"

    def metadata(self) -> dict[str, Any]:
        return {
            "modelId": self.model_id,
            "provider": self.provider,
            "upstreamModel": self.upstream_tag,
            "modelDigest": self.expected_digest,
            "parameterSize": self.parameter_size,
            "quantization": self.quantization,
            "license": self.license,
            "approvalStatus": self.approval_status,
            "evaluationStatus": self.evaluation_status,
            "isMock": self.is_mock,
        }


@lru_cache
def load_manifest() -> dict[str, LlmModelSpec]:
    raw = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    out: dict[str, LlmModelSpec] = {}
    for m in raw["models"]:
        out[m["modelId"]] = LlmModelSpec(
            model_id=m["modelId"],
            provider=m["provider"],
            upstream_tag=m["upstreamTag"],
            expected_digest=m["expectedDigest"],
            size_bytes=m["sizeBytes"],
            parameter_size=m["parameterSize"],
            quantization=m["quantization"],
            license=m["license"],
            approval_status=m["approvalStatus"],
            evaluation_status=m["evaluationStatus"],
            allowed_environments=tuple(m["allowedEnvironments"]),
        )
    return out


def resolve_model(model_id: str, environment: str, provider: str) -> LlmModelSpec:
    spec = load_manifest().get(model_id)
    if spec is None:
        raise LlmModelInvalid("LLM_MODEL_NOT_ALLOWED")
    if environment not in spec.allowed_environments:
        raise LlmModelInvalid("LLM_MOCK_NOT_ALLOWED" if spec.is_mock else "LLM_MODEL_NOT_ALLOWED")
    if spec.provider != provider.upper():
        raise LlmModelInvalid("LLM_PROVIDER_MODEL_MISMATCH")
    return spec
