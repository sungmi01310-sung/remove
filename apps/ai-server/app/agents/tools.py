"""Tool Registry. 모두 읽기 전용이며 실제 실행은 NestJS Clinical Tool Gateway가 한다.

여기에 없는 이름은 실행하지 않는다. 인자에는 환자·기관·역할을 받는 자리가 없고 정의되지 않은 항목은 거부한다.
backend의 agent-tools.ts와 이름·동의·인자가 같은지 계약 테스트(contracts/agent-tools.json)로 확인한다.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from app.agents.errors import ToolError
from app.schemas.agent import AgentPeriod

ToolGroup = Literal[
    "PATIENT_TOOLS",
    "RECORD_QUALITY_TOOLS",
    "POSTURE_TOOLS",
    "MOTION_TOOLS",
    "GAIT_TOOLS",
    "CONSULTATION_TOOLS",
    "KNOWLEDGE_TOOLS",
]
SYNTHESIS = "AI_COPILOT_RECORD_SYNTHESIS"
MOTION_CONSENTS = (SYNTHESIS, "AI_PROCESSING", "LANDMARK_DATA_STORAGE")
TRANSCRIPT_CONSENTS = (SYNTHESIS, "CONSULTATION_TRANSCRIPT_STORAGE")


class ToolArgs(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class NoArgs(ToolArgs):
    pass


class PeriodArgs(ToolArgs):
    period: AgentPeriod = "LAST_30_DAYS"


class ListArgs(PeriodArgs):
    limit: Annotated[int, Field(ge=1, le=20)] = 10


class SearchArgs(ToolArgs):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=200)]
    limit: Annotated[int, Field(ge=1, le=5)] = 5


class CitationArgs(ToolArgs):
    citationId: Annotated[str, Field(pattern=r"^E[0-9]{3,6}$")]  # noqa: N815 - 외부 계약 이름


@dataclass(frozen=True)
class AgentToolDefinition:
    name: str
    group: ToolGroup
    skill: str
    description: str
    args: type[ToolArgs]
    consents: tuple[str, ...]
    sensitivity: Literal["CLINICAL", "CLINICAL_TEXT", "ORGANIZATION"]
    timeout_seconds: float = 15.0
    max_attempts: int = 2
    # 모델이 계획에 넣을 수 있는지. False는 서버 규칙으로만 부른다
    plannable: bool = True

    # 모든 Tool에 공통인 정책
    read_only: bool = True
    permission: str = "VIEW_CLINICAL"
    roles: tuple[str, ...] = ("THERAPIST",)
    output_schema: str = "AgentToolResult"
    idempotency: str = "TOOL_CALL_ID"

    def contract(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "group": self.group,
            "skill": self.skill,
            "arguments": sorted(self.args.model_fields),
            "requiredArguments": sorted(k for k, f in self.args.model_fields.items() if f.is_required()),
            "consents": sorted(self.consents),
            "roles": list(self.roles),
            "permission": self.permission if self.skill != "KNOWLEDGE_RAG" else "KNOWLEDGE_SEARCH",
            "readOnly": self.read_only,
            "sensitivity": self.sensitivity,
        }

    def ollama_schema(self) -> dict[str, Any]:
        """Native Tool Calling용 정의(Ollama tools 형식)."""
        schema = self.args.model_json_schema()
        props = {k: {kk: vv for kk, vv in v.items() if kk != "title"} for k, v in schema.get("properties", {}).items()}
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": {"type": "object", "properties": props, "required": schema.get("required", [])},
            },
        }


def _t(name: str, group: ToolGroup, skill: str, desc: str, args: type[ToolArgs], consents, sens, **kw):  # type: ignore[no-untyped-def]
    return AgentToolDefinition(name, group, skill, desc, args, tuple(consents), sens, **kw)


_P, _M, _C, _K = "PATIENT_RECORD", "MOTION_ANALYSIS", "CONSULTATION", "KNOWLEDGE_RAG"
_DEFS = [
    _t(
        "get_patient_context",
        "PATIENT_TOOLS",
        _P,
        "등록 상태와 첫·최근 기록일",
        NoArgs,
        [SYNTHESIS],
        "CLINICAL",
        plannable=False,
    ),
    _t(
        "get_patient_record_summary",
        "PATIENT_TOOLS",
        _P,
        "기간 안의 기록 종류별 건수",
        PeriodArgs,
        [SYNTHESIS],
        "CLINICAL",
    ),
    _t(
        "get_exercise_plan_history",
        "PATIENT_TOOLS",
        _P,
        "등록된 운동 계획 목록",
        ListArgs,
        [SYNTHESIS],
        "CLINICAL",
    ),
    _t(
        "get_exercise_session_history",
        "PATIENT_TOOLS",
        _P,
        "환자가 남긴 운동 수행 기록",
        ListArgs,
        [SYNTHESIS],
        "CLINICAL",
    ),
    _t(
        "get_available_analysis_results",
        "PATIENT_TOOLS",
        _P,
        "분석 결과의 종류·검토 상태별 건수",
        PeriodArgs,
        [SYNTHESIS],
        "CLINICAL",
    ),
    _t(
        "get_record_coverage",
        "RECORD_QUALITY_TOOLS",
        _P,
        "기간 안에 없거나 검토되지 않은 기록",
        PeriodArgs,
        [SYNTHESIS],
        "CLINICAL",
    ),
    _t(
        "get_posture_results",
        "POSTURE_TOOLS",
        _M,
        "검토를 마친 자세 측정값 목록",
        ListArgs,
        MOTION_CONSENTS,
        "CLINICAL",
    ),
    _t(
        "compare_posture_results",
        "POSTURE_TOOLS",
        _M,
        "가장 최근 자세 측정 두 건 비교(서버 계산)",
        PeriodArgs,
        MOTION_CONSENTS,
        "CLINICAL",
    ),
    _t(
        "get_motion_results",
        "MOTION_TOOLS",
        _M,
        "검토를 마친 운동 동작 분석 목록",
        ListArgs,
        MOTION_CONSENTS,
        "CLINICAL",
    ),
    _t(
        "get_joint_angle_metrics",
        "MOTION_TOOLS",
        _M,
        "가장 최근 운동 분석의 관절 각도",
        PeriodArgs,
        MOTION_CONSENTS,
        "CLINICAL",
    ),
    _t(
        "get_exercise_rep_summary",
        "MOTION_TOOLS",
        _M,
        "운동 분석별 반복 횟수",
        ListArgs,
        MOTION_CONSENTS,
        "CLINICAL",
    ),
    _t(
        "get_gait_results",
        "GAIT_TOOLS",
        _M,
        "검토를 마친 보행 측정값 목록",
        ListArgs,
        MOTION_CONSENTS,
        "CLINICAL",
    ),
    _t(
        "compare_gait_results",
        "GAIT_TOOLS",
        _M,
        "가장 최근 보행 측정 두 건 비교(서버 계산)",
        PeriodArgs,
        MOTION_CONSENTS,
        "CLINICAL",
    ),
    _t(
        "get_measurement_quality",
        "RECORD_QUALITY_TOOLS",
        _M,
        "측정 품질과 유효 프레임",
        ListArgs,
        MOTION_CONSENTS,
        "CLINICAL",
    ),
    _t(
        "get_analysis_provenance",
        "RECORD_QUALITY_TOOLS",
        _M,
        "분석 엔진·알고리즘 버전",
        ListArgs,
        MOTION_CONSENTS,
        "CLINICAL",
        plannable=False,
    ),
    _t(
        "get_reviewed_transcript",
        "CONSULTATION_TOOLS",
        _C,
        "치료사가 확정한 상담 전사 내용",
        ListArgs,
        TRANSCRIPT_CONSENTS,
        "CLINICAL_TEXT",
    ),
    _t(
        "get_confirmed_soap_notes",
        "CONSULTATION_TOOLS",
        _C,
        "치료사가 승인한 치료 일지(SOAP)",
        ListArgs,
        TRANSCRIPT_CONSENTS,
        "CLINICAL_TEXT",
    ),
    _t(
        "get_consultation_history",
        "CONSULTATION_TOOLS",
        _C,
        "상담 일시와 처리 상태 목록",
        ListArgs,
        [SYNTHESIS],
        "CLINICAL",
    ),
    _t(
        "get_consultation_record_evidence",
        "CONSULTATION_TOOLS",
        _C,
        "이미 조회한 상담 근거 하나를 다시 확인",
        CitationArgs,
        TRANSCRIPT_CONSENTS,
        "CLINICAL_TEXT",
        plannable=False,
    ),
    _t(
        "get_unresolved_review_items",
        "CONSULTATION_TOOLS",
        _C,
        "아직 검토하지 않은 전사·일지·분석 건수",
        PeriodArgs,
        [SYNTHESIS],
        "CLINICAL",
    ),
    _t(
        "search_knowledge",
        "KNOWLEDGE_TOOLS",
        _K,
        "기관 매뉴얼·참고 문서 검색(환자 정보 입력 금지)",
        SearchArgs,
        [],
        "ORGANIZATION",
        timeout_seconds=60.0,
    ),
    _t(
        "get_knowledge_citation",
        "KNOWLEDGE_TOOLS",
        _K,
        "이미 찾은 문서 근거 하나를 다시 확인",
        CitationArgs,
        [],
        "ORGANIZATION",
        plannable=False,
    ),
]
TOOL_REGISTRY: dict[str, AgentToolDefinition] = {d.name: d for d in _DEFS}


def get_tool(name: str) -> AgentToolDefinition:
    try:
        return TOOL_REGISTRY[name]
    except KeyError:
        raise ToolError("AGENT_TOOL_NOT_FOUND") from None


def validate_arguments(name: str, arguments: Any) -> dict[str, Any]:
    """모델이 낸 인자를 그대로 쓰지 않고 스키마를 통과한 값만 돌려준다."""
    tool = get_tool(name)
    if not isinstance(arguments, dict):
        raise ToolError("AGENT_TOOL_ARGUMENT_INVALID")
    try:
        return tool.args.model_validate(arguments).model_dump(mode="json")
    except ValidationError:
        raise ToolError("AGENT_TOOL_ARGUMENT_INVALID") from None


def tool_call_id(run_id: str, plan_version: int, name: str, arguments: dict[str, Any]) -> str:
    """같은 계획의 같은 호출은 재실행해도 같은 ID → Gateway가 중복 기록을 막는다."""
    raw = json.dumps([run_id, plan_version, name, arguments], ensure_ascii=False, sort_keys=True)
    return "tc_" + hashlib.sha256(raw.encode()).hexdigest()[:24]


def registry_contract() -> dict[str, Any]:
    return {"schemaVersion": "1.0", "tools": [d.contract() for d in _DEFS]}
