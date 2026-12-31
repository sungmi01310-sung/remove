"""Supervisor의 LLM 분류·계획(규칙으로 정하지 못한 요청만).

모델은 의도·기간·도구 이름만 고른다. 이것은 구조화된 계획(Structured Tool Planning)이며 Native Tool Calling이 아니다.
"""

from __future__ import annotations

from typing import Any, get_args

from app.agents.llm import AgentLlm, SpanSink
from app.agents.planning import NO_PLAN_INTENTS, POLICIES
from app.agents.tools import TOOL_REGISTRY
from app.schemas.agent import AgentIntent, AgentPeriod

PROMPT = "supervisor-v1"
INTENTS = get_args(AgentIntent)
PERIODS = get_args(AgentPeriod)


def plannable(allowed_skills: list[str]) -> list[str]:
    return [d.name for d in TOOL_REGISTRY.values() if d.plannable and d.skill in allowed_skills]


def plan_schema(tools: list[str]) -> dict[str, Any]:
    return {
        "type": "object",
        "properties": {
            "intent": {"type": "string", "enum": list(INTENTS)},
            "period": {"anyOf": [{"type": "string", "enum": list(PERIODS)}, {"type": "null"}]},
            "toolNames": {"type": "array", "items": {"type": "string", "enum": tools}, "maxItems": 8},
        },
        "required": ["intent", "period", "toolNames"],
        "additionalProperties": False,
    }


def parse_plan(data: Any, tools: list[str]) -> dict[str, Any]:
    """형식을 다시 검사한다(모델 런타임의 형식 제한만 믿지 않는다). 목록에 없는 값은 고치지 않고 거부한다."""
    if not isinstance(data, dict) or set(data) != {"intent", "period", "toolNames"}:
        raise ValueError("shape")
    if data["intent"] not in INTENTS or data["period"] not in (None, *PERIODS):
        raise ValueError("enum")
    names = data["toolNames"]
    if not isinstance(names, list) or any(n not in tools for n in names):
        raise ValueError("tool")
    return {"intent": data["intent"], "period": data["period"], "toolNames": list(dict.fromkeys(names))}


def llm_plan(
    llm: AgentLlm,
    request: str,
    *,
    has_patient: bool,
    allowed_skills: list[str],
    used: int,
    tokens: int,
    spans: SpanSink,
) -> tuple[dict[str, Any], dict[str, Any]]:
    tools = plannable(allowed_skills)
    return llm.call(
        node="supervisor_plan",
        prompt_version=PROMPT,
        values={
            "tools": "\n".join(f"- {n}: {TOOL_REGISTRY[n].description}" for n in tools),
            "patient": "선택함" if has_patient else "선택하지 않음(환자 기록 조회 불가)",
            "request": request.replace("<", "〈").replace(">", "〉"),
        },
        schema=plan_schema(tools),
        parse=lambda d: parse_plan(d, tools),
        used_calls=used,
        max_output_tokens=tokens,
        spans=spans,
    )


def tools_for(intent: str, names: list[str]) -> list[str]:
    """의도에 허용된 Agent의 도구만 남긴다. 모델이 고른 의도와 도구가 어긋나면 의도를 기준으로 한다."""
    if intent in NO_PLAN_INTENTS:
        return []
    return [n for n in names if TOOL_REGISTRY[n].skill in POLICIES[intent].skills]
