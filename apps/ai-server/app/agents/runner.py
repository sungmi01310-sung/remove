"""Graph 실행·재개 판단(HTTP와 무관). 이미 저장된 진행 상태를 보고 처음부터·이어서·그대로 반환을 고른다."""

from __future__ import annotations

from typing import Any

from langgraph.types import Command

from app.agents import GRAPH_VERSION
from app.agents.errors import AgentError
from app.agents.graph import ExecContext
from app.agents.state import STATE_SCHEMA_VERSION, fresh_run
from app.schemas.agent import AgentExecuteRequest, AgentExecuteResponse

# 같은 단계에서 동시에 도는 Node 수. LLM 호출은 병렬 구간에 없다
RECURSION_LIMIT = 60


def run_graph(graph: Any, req: AgentExecuteRequest, ctx: ExecContext) -> AgentExecuteResponse:
    run_id, thread_id = str(req.run_id), str(req.thread_id)
    cfg = {
        "configurable": {"thread_id": thread_id},
        "recursion_limit": RECURSION_LIMIT,
        "max_concurrency": ctx.budget.max_parallel,
    }
    snap = graph.get_state(cfg)
    same_run = snap.values.get("run_id") == run_id
    if req.graph_version != GRAPH_VERSION:
        raise AgentError("AGENT_CHECKPOINT_INCOMPATIBLE")
    if same_run and (
        snap.values.get("graph_version") != GRAPH_VERSION or snap.values.get("schema_version") != STATE_SCHEMA_VERSION
    ):
        raise AgentError("AGENT_CHECKPOINT_INCOMPATIBLE")
    waiting = bool(snap.interrupts)

    if req.mode == "RUN":
        if not same_run:
            graph.invoke(fresh_run(run_id, thread_id, GRAPH_VERSION), cfg, context=ctx, durability="sync")
        elif snap.next and not waiting:
            # 중단된 지점부터. 끝난 Node는 다시 실행하지 않는다
            graph.invoke(None, cfg, context=ctx, durability="sync")
    else:
        if not same_run or req.resume is None:
            raise AgentError("AGENT_CHECKPOINT_FAILED")
        applied = (snap.values.get("review") or {}).get("reviewId") == str(req.resume.review_id)
        if waiting and not applied:
            decision = req.resume.model_dump(mode="json")
            graph.invoke(Command(resume=decision), cfg, context=ctx, durability="sync")
        elif snap.next and not waiting:
            graph.invoke(None, cfg, context=ctx, durability="sync")
        elif not applied:
            raise AgentError("AGENT_REVIEW_CONFLICT")
    return build_response(graph.get_state(cfg), run_id, thread_id)


def build_response(snap: Any, run_id: str, thread_id: str) -> AgentExecuteResponse:
    v = snap.values
    failure = v.get("failure") or None
    status = "FAILED" if failure else "WAITING_FOR_REVIEW" if snap.interrupts else v.get("status")
    if status is None or (snap.next and not snap.interrupts):
        raise AgentError("AGENT_CHECKPOINT_FAILED", retryable=True)
    draft = v.get("draft_ref")
    used_llm = bool(v.get("llm_call_count"))
    return AgentExecuteResponse.model_validate(
        {
            "runId": run_id,
            "threadId": thread_id,
            "graphVersion": GRAPH_VERSION,
            "status": status,
            "outcome": None if failure else v.get("outcome"),
            "errorCode": failure,
            "intent": v.get("intent"),
            "intentSource": v.get("intent_source"),
            "route": v.get("route"),
            "draft": {k: draft[k] for k in ("draftId", "version", "contentSha256", "evidenceSnapshotHash")}
            if draft
            else None,
            "usage": {
                "graphSteps": v.get("step_count", 0),
                "toolCalls": v.get("tool_call_count", 0),
                "llmCalls": v.get("llm_call_count", 0),
                "schemaRetries": v.get("schema_retry_count", 0),
                "repairs": v.get("repair_count", 0),
                "promptTokens": v.get("prompt_tokens") if used_llm else None,
                "completionTokens": v.get("completion_tokens") if used_llm else None,
                "llmMs": v.get("llm_ms", 0),
            },
            "promptHashes": {k: p["sha256"] for k, p in (v.get("prompts") or {}).items()},
            "provider": v.get("provider"),
        }
    )
