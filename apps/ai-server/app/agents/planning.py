"""실행 계획 — 의도별 허용 범위, 규칙 계획(Fast Path), 모델 계획 검증.

모델이 낸 계획은 제안일 뿐이다. 여기서 이름·인자·개수·의도별 허용 Agent를 확인한 계획만 실행한다.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from app.agents.budget import AgentBudget
from app.agents.errors import AgentError, ToolError
from app.agents.routing import RuleRoute
from app.agents.tools import TOOL_REGISTRY, tool_call_id, validate_arguments

_P, _M, _C, _K = "PATIENT_RECORD", "MOTION_ANALYSIS", "CONSULTATION", "KNOWLEDGE_RAG"


@dataclass(frozen=True)
class IntentPolicy:
    output_type: str
    skills: frozenset[str]
    default_period: str
    review: bool
    title: str
    needs_patient: bool = True


POLICIES: dict[str, IntentPolicy] = {
    "GENERAL_KNOWLEDGE_SEARCH": IntentPolicy(
        "KNOWLEDGE_REFERENCE", frozenset({_K}), "LAST_30_DAYS", False, "업무 문서 검색 결과", needs_patient=False
    ),
    "PATIENT_OVERVIEW": IntentPolicy("PATIENT_OVERVIEW", frozenset({_P}), "LAST_30_DAYS", True, "기록 현황 정리"),
    "POSTURE_COMPARISON": IntentPolicy(
        "MEASUREMENT_COMPARISON", frozenset({_M}), "LAST_180_DAYS", False, "자세 측정 기록"
    ),
    "GAIT_COMPARISON": IntentPolicy(
        "MEASUREMENT_COMPARISON", frozenset({_M}), "LAST_180_DAYS", False, "보행 측정 기록"
    ),
    "MOTION_RECORD_SUMMARY": IntentPolicy(
        "RECORD_SUMMARY", frozenset({_M, _P}), "LAST_90_DAYS", False, "운동 기록 정리"
    ),
    "CONSULTATION_SUMMARY": IntentPolicy("RECORD_SUMMARY", frozenset({_C}), "LAST_90_DAYS", True, "상담 기록 정리"),
    "SOAP_SUMMARY": IntentPolicy("RECORD_SUMMARY", frozenset({_C}), "LAST_90_DAYS", True, "확정 치료 일지 정리"),
    "PREPARE_CONSULTATION": IntentPolicy(
        "CONSULTATION_BRIEF", frozenset({_P, _M, _C, _K}), "LAST_30_DAYS", True, "상담 준비 자료"
    ),
    "DATA_QUALITY_CHECK": IntentPolicy(
        "DATA_QUALITY_REPORT", frozenset({_P, _M, _C}), "LAST_30_DAYS", False, "기록 누락·품질 확인"
    ),
    "COMBINED_REVIEW": IntentPolicy(
        "RECORD_SUMMARY", frozenset({_P, _M, _C, _K}), "LAST_90_DAYS", True, "여러 기록 종합"
    ),
}
# 계획 없이 안내만 하고 끝나는 의도
NO_PLAN_INTENTS = frozenset({"UNSUPPORTED_REQUEST", "AMBIGUOUS_REQUEST"})

_COMBINED_TOOLS: dict[str, tuple[str, ...]] = {
    "POSTURE": ("compare_posture_results",),
    "GAIT": ("compare_gait_results",),
    "MOTION": ("get_exercise_rep_summary", "get_exercise_session_history"),
    "CONSULTATION": ("get_reviewed_transcript",),
    "SOAP": ("get_confirmed_soap_notes",),
}
_LIMITS = {
    "get_reviewed_transcript": 2,
    "get_confirmed_soap_notes": 3,
    "get_exercise_session_history": 10,
    "get_exercise_plan_history": 5,
}


def template_tools(intent: str, route: RuleRoute) -> list[str]:
    """의도별 규칙 계획. 필요한 Agent만 부른다."""
    history = not route.compare
    if intent == "POSTURE_COMPARISON":
        return ["get_posture_results"] if history else ["compare_posture_results"]
    if intent == "GAIT_COMPARISON":
        return ["get_gait_results"] if history else ["compare_gait_results"]
    if intent == "MOTION_RECORD_SUMMARY":
        return [
            "get_motion_results",
            "get_exercise_rep_summary",
            "get_joint_angle_metrics",
            "get_exercise_session_history",
        ]
    if intent == "CONSULTATION_SUMMARY":
        return ["get_consultation_history", "get_reviewed_transcript"]
    if intent == "SOAP_SUMMARY":
        return ["get_confirmed_soap_notes"]
    if intent == "PATIENT_OVERVIEW":
        return [
            "get_patient_context",
            "get_patient_record_summary",
            "get_exercise_plan_history",
            "get_exercise_session_history",
            "get_available_analysis_results",
            "get_record_coverage",
        ]
    if intent == "DATA_QUALITY_CHECK":
        return [
            "get_record_coverage",
            "get_available_analysis_results",
            "get_measurement_quality",
            "get_unresolved_review_items",
        ]
    if intent == "PREPARE_CONSULTATION":
        tools = [
            "get_record_coverage",
            "get_exercise_session_history",
            "compare_posture_results",
            "compare_gait_results",
            "get_reviewed_transcript",
            "get_confirmed_soap_notes",
            "get_unresolved_review_items",
        ]
        return [*tools, "search_knowledge"] if route.mentions_knowledge else tools
    if intent == "GENERAL_KNOWLEDGE_SEARCH":
        return ["search_knowledge"]
    if intent == "COMBINED_REVIEW":
        tools = [t for d in route.domains for t in _COMBINED_TOOLS[d]]
        if route.mentions_knowledge:
            tools.append("search_knowledge")
        return tools or ["get_patient_record_summary", "compare_posture_results", "compare_gait_results"]
    raise AgentError("AGENT_PLAN_INVALID")


_SEARCH_NOISE = re.compile(
    r"(?:기관|우리|센터)?\s?(?:매뉴얼|업무\s?문서|참고\s?(?:문서|자료)|문서|지침|안내서|가이드)(?:에서|에|의)?"
    r"|관련(?:된|\s)?|(?:좀\s)?(?:찾아|알려|보여|검색해|확인해|정리해)\s?(?:줘|주세요|줄래|봐)?|[.?!]"
)


def search_query(request: str) -> str:
    """요청에서 '찾아 줘' 같은 말을 뺀 검색어. 너무 짧아지면 요청 문장을 그대로 쓴다."""
    q = re.sub(r"\s+", " ", _SEARCH_NOISE.sub(" ", request)).strip()
    return (q if len(q) >= 4 else request.strip())[:200]


def build_plan(
    *,
    run_id: str,
    plan_version: int,
    intent: str,
    period: str | None,
    tools: list[dict[str, Any]],
    request: str,
    allowed_skills: list[str],
    budget: AgentBudget,
) -> dict[str, Any]:
    """Tool 이름·인자를 검증해 실행 계획을 만든다. 하나라도 허용되지 않으면 계획 전체를 거부한다."""
    policy = POLICIES.get(intent)
    if policy is None:
        raise AgentError("AGENT_PLAN_INVALID")
    period = period or policy.default_period
    calls: dict[str, dict[str, Any]] = {}
    for t in tools:
        name = str(t.get("toolName", ""))
        tool = TOOL_REGISTRY.get(name)
        if tool is None:
            raise ToolError("AGENT_TOOL_NOT_FOUND")
        if tool.skill not in policy.skills or tool.skill not in allowed_skills:
            raise AgentError("AGENT_PLAN_INVALID")
        fields = tool.args.model_fields
        args = dict(t.get("arguments") or {})
        # 기간·검색어는 서버가 해석한 값으로 고정한다(모델이 다른 기간·환자 정보를 넣지 못하게)
        if "period" in fields:
            args["period"] = period
        if "query" in fields:
            args["query"] = search_query(request)
        if "limit" in fields and "limit" not in args and name in _LIMITS:
            args["limit"] = _LIMITS[name]
        clean = validate_arguments(name, args)
        key = f"{name}:{sorted(clean.items())}"
        calls.setdefault(
            key,
            {
                "toolCallId": tool_call_id(run_id, plan_version, name, clean),
                "toolName": name,
                "skill": tool.skill,
                "arguments": clean,
            },
        )
    if not calls:
        raise AgentError("AGENT_PLAN_INVALID")
    if len(calls) > budget.max_tool_calls:
        raise AgentError("AGENT_BUDGET_EXCEEDED")
    items = list(calls.values())
    return {
        "intent": intent,
        "outputType": policy.output_type,
        "period": period,
        "reviewRequired": policy.review,
        "skills": [s for s in (_P, _M, _C, _K) if any(c["skill"] == s for c in items)],
        "toolCalls": items,
    }
