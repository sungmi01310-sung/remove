"""Checkpoint에 남는 Graph State.

- 참조(ID·해시·건수·코드)만 둔다. 요청 본문·근거 내용·초안 문장·Token은 넣지 않는다.
- 병렬 Node가 같은 항목을 갱신하므로 결과 목록은 순서와 무관하고 여러 번 합쳐도 같은 Reducer를 쓴다.
- 실행(Run) 단위 값은 시작할 때 비우고, 같은 대화에서 이어 쓰는 것은 `memory`뿐이다.
"""

from __future__ import annotations

from typing import Annotated, Any, TypedDict

STATE_SCHEMA_VERSION = "1"
RESET = "__reset__"

RefMap = dict[str, dict[str, Any]]


def merge_refs(left: RefMap | None, right: RefMap | None) -> RefMap:
    """ID별 합집합. 키 정렬로 도착 순서와 무관하게 같은 결과를 낸다."""
    left, right = left or {}, right or {}
    if RESET in right:
        left, right = {}, {k: v for k, v in right.items() if k != RESET}
    out = dict(left)
    for k, v in right.items():
        # 같은 ID에 다른 값이 오면 표현을 비교해 하나로 고정한다(도착 순서에 따라 달라지지 않게)
        out[k] = v if k not in out else max(out[k], v, key=repr)
    return {k: out[k] for k in sorted(out)}


def add_or_reset(left: int | None, right: int | dict[str, int] | None) -> int:
    if isinstance(right, dict):
        return right[RESET]
    return (left or 0) + (right or 0)


def first_code(left: str, right: str) -> str:
    """병렬 Node가 함께 실패해도 하나의 코드로 정한다(사전순). RESET이면 비운다."""
    # 빈 문자열이 '실패 없음'이다. LangGraph는 str()을 첫 값으로 쓰므로 Optional로 두지 않는다
    if right == RESET:
        return ""
    return min((c for c in (left, right) if c), default="")


class AgentState(TypedDict, total=False):
    schema_version: str
    graph_version: str
    run_id: str
    thread_id: str
    # 요청 본문은 임상 DB에만 있다. 재개할 때 같은 요청인지 확인하는 해시
    request_ref: str
    scope_ref: str
    intent: str | None
    intent_source: str | None
    route: str | None
    # 서버 검증을 통과한 계획: outputType·period·reviewRequired·skills·toolCalls(이름·허용된 인자)
    plan: dict[str, Any] | None
    plan_version: int
    task_results: Annotated[RefMap, merge_refs]
    evidence_refs: Annotated[RefMap, merge_refs]
    # 종합 단계에서 남긴 근거 ID와 분류
    aggregate: dict[str, Any] | None
    # 보호 저장소의 중간 산출물 {key, sha256}
    claims_ref: dict[str, str] | None
    validation: dict[str, Any] | None
    draft_ref: dict[str, Any] | None
    drop_sections: list[str]
    tools_dropped: bool
    review: dict[str, Any] | None
    outcome: str | None
    # 사용자에게 보여 줄 안내 문구의 코드
    notice: str | None
    failure: Annotated[str, first_code]
    # 이번 초안 버전이 시작될 때의 사용량(한도는 버전마다 다시 센다)
    round_base: dict[str, int]
    status: str | None
    step_count: Annotated[int, add_or_reset]
    tool_call_count: Annotated[int, add_or_reset]
    llm_call_count: Annotated[int, add_or_reset]
    schema_retry_count: Annotated[int, add_or_reset]
    repair_count: Annotated[int, add_or_reset]
    prompt_tokens: Annotated[int, add_or_reset]
    completion_tokens: Annotated[int, add_or_reset]
    llm_ms: Annotated[int, add_or_reset]
    prompts: Annotated[RefMap, merge_refs]
    provider: dict[str, Any] | None
    # 같은 대화의 다음 요청을 해석하는 데 쓰는 최소 정보(환자 정보·기록 내용 없음)
    memory: dict[str, Any] | None


COUNTERS = (
    "step_count",
    "tool_call_count",
    "llm_call_count",
    "schema_retry_count",
    "repair_count",
    "prompt_tokens",
    "completion_tokens",
    "llm_ms",
)


def fresh_run(run_id: str, thread_id: str, graph_version: str) -> AgentState:
    """같은 Thread의 이전 실행 값을 지우는 시작 입력(memory는 건드리지 않는다)."""
    state: dict[str, Any] = {
        "schema_version": STATE_SCHEMA_VERSION,
        "graph_version": graph_version,
        "run_id": run_id,
        "thread_id": thread_id,
        "request_ref": "",
        "scope_ref": "",
        "plan_version": 1,
        "drop_sections": [],
        "tools_dropped": False,
        "failure": RESET,
        "round_base": {},
        "task_results": {RESET: {}},
        "evidence_refs": {RESET: {}},
        "prompts": {RESET: {}},
    }
    for k in (
        "intent",
        "intent_source",
        "route",
        "plan",
        "aggregate",
        "claims_ref",
        "validation",
        "draft_ref",
        "review",
        "outcome",
        "notice",
        "status",
        "provider",
    ):
        state[k] = None
    for k in COUNTERS:
        state[k] = {RESET: 0}
    return state  # type: ignore[return-value]
