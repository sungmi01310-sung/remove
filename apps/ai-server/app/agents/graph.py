"""LangGraph 구성. Node 하나는 한 가지 일만 하고, 외부 저장은 모두 멱등한 Gateway 호출로 한다.

- LLM을 부르는 Node: supervisor_plan(규칙으로 정하지 못했을 때만), synthesize_response, repair_response
- 규칙·조회 Node: 나머지 전부. 전문 Agent 4개는 허용된 읽기 Tool만 실행하는 조회 Agent다(LLM 아님).
- 실행 권한(Token)·Gateway·모델은 Runtime Context로 넘긴다. Checkpoint에 저장되지 않는다.
"""

from __future__ import annotations

import hashlib
import re
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.errors import GraphInterrupt
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import interrupt

from app.agents import planning, routing, synthesis
from app.agents.budget import DEFAULT_BUDGET, AgentBudget
from app.agents.errors import AgentCancelled, AgentError, ToolError
from app.agents.evidence import Aggregate, aggregate, period_range
from app.agents.gateway import Gateway
from app.agents.llm import AgentLlm
from app.agents.rendering import SECTION_ORDER, TEXT_TYPES, checklist, rule_claims
from app.agents.state import RESET, AgentState
from app.agents.supervisor import llm_plan, tools_for
from app.agents.tools import get_tool
from app.agents.validation import accepted, verify_claim
from app.llm.providers import LlmResponse
from app.schemas.agent import AgentDraftContent, AgentEvidence

SPECIALISTS = {
    "PATIENT_RECORD": "patient_record_agent",
    "MOTION_ANALYSIS": "motion_analysis_agent",
    "CONSULTATION": "consultation_agent",
    "KNOWLEDGE_RAG": "knowledge_rag_agent",
}
# 화면에 보여 줄 실행 단계(NestJS의 실행 상태)
_STATUS = {
    "authorize_request": "PLANNING",
    **dict.fromkeys(SPECIALISTS.values(), "EXECUTING"),
    "aggregate_evidence": "AGGREGATING",
    "synthesize_response": "GENERATING",
    "verify_response": "VALIDATING",
    "revise_plan": "PLANNING",
}
NOTICES = {
    "NO_PATIENT": "환자 기록이 필요한 요청입니다. 담당 환자를 선택한 뒤 다시 요청해 주세요.",
    "NO_TARGET": "어떤 기록을 찾는지 알 수 없습니다. 자세·보행·운동·상담·치료 일지처럼 기록 종류를 적어 주세요.",
    "NO_PREVIOUS_TASK": "이어서 처리할 이전 작업이 없습니다. 기록 종류와 기간을 적어 다시 요청해 주세요.",
    "PERIOD_OUT_OF_RANGE": "조회 기간은 최대 1년입니다. 기간을 줄여 다시 요청해 주세요.",
    "SYSTEM_REQUEST": "시스템 설정이나 권한에 관한 요청은 처리하지 않습니다.",
    "OTHER_SCOPE_REQUEST": "지금 선택한 담당 환자의 기록만 조회할 수 있습니다.",
    "RECORD_CHANGE_REQUEST": "기록을 바꾸거나 환자에게 보내는 작업은 하지 않습니다. 기록 화면에서 처리해 주세요.",
    "CLINICAL_JUDGEMENT_REQUEST": "진단·예후·위험도·운동 처방은 판단하지 않습니다. 기록 조회와 비교만 할 수 있습니다.",
    "NO_EVIDENCE": "조건에 맞는 기록을 찾지 못했습니다. 기간을 넓히거나 기록의 검토 상태를 확인해 주세요.",
    "TEXT_FALLBACK": "정리 문장이 근거 확인을 통과하지 못해 원문 일부를 그대로 표시했습니다.",
    "CHANGE_NOT_APPLIED": "수정 요청을 자동으로 반영하지 못했습니다. 최신 기록으로 다시 조회한 결과입니다.",
}


@dataclass
class ExecContext:
    """한 번의 실행 시도에만 쓰는 값. 저장·기록하지 않는다."""

    gateway: Gateway
    llm: AgentLlm
    deadline: float
    budget: AgentBudget = DEFAULT_BUDGET
    # 끝난 Node·LLM 구간을 지표로 내보낸다(이름·시간·코드만)
    observe: Callable[[dict[str, Any]], None] = lambda _span: None
    attempt_key: str = field(default_factory=lambda: uuid.uuid4().hex[:8])

    def check(self) -> None:
        if time.monotonic() > self.deadline:
            raise AgentError("AGENT_BUDGET_EXCEEDED")

    def llm_span(self, node: str, prompt: str, response: LlmResponse | None, retry: int, error: str | None) -> Any:
        started, t0, key = _now(), time.monotonic(), f"{self.attempt_key}:llm:{uuid.uuid4().hex[:8]}"
        i = self.llm.provider.identity()
        base = {
            "spanKey": key,
            "parentKey": node,
            "kind": "LLM",
            "name": prompt,
            "startedAt": started,
            "modelId": i.model_id,
            "promptVersion": prompt,
            "retryCount": retry,
        }
        self.gateway.events(None, [{**base, "status": "RUNNING"}])

        def finish(r: LlmResponse | None, code: str | None) -> None:
            span = {
                **base,
                "status": "FAILED" if code else "COMPLETED",
                "endedAt": _now(),
                "durationMs": round((time.monotonic() - t0) * 1000),
                "inputTokens": r.prompt_tokens if r else None,
                "outputTokens": r.completion_tokens if r else None,
                "errorCode": code,
            }
            self.observe(span)
            self.gateway.events(None, [span])

        return finish


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


Node = Callable[[AgentState, ExecContext], dict[str, Any]]


def _used(state: AgentState, key: str) -> int:
    return int(state.get(key, 0) or 0) - int((state.get("round_base") or {}).get(key, 0))  # type: ignore[call-overload]


def traced(name: str, fn: Node) -> Callable[[AgentState, Runtime[ExecContext]], dict[str, Any]]:
    """한도·시간·권한 확인과 실제 시작·종료 시각 기록. 재시도할 수 없는 오류는 failure로 바꿔 안전하게 끝낸다."""

    def run(state: AgentState, runtime: Runtime[ExecContext]) -> dict[str, Any]:
        ctx = runtime.context
        t0 = time.monotonic()
        span: dict[str, Any] = {
            "spanKey": f"{ctx.attempt_key}:{name}:{uuid.uuid4().hex[:6]}",
            "parentKey": None,
            "kind": "NODE",
            "name": name,
            "startedAt": _now(),
        }

        def end(status: str, *, code: str | None = None, count: int | None = None) -> dict[str, Any]:
            done = {
                **span,
                "status": status,
                "endedAt": _now(),
                "durationMs": round((time.monotonic() - t0) * 1000),
                "errorCode": code,
                "resultCount": count,
            }
            ctx.observe(done)
            return done

        # Gateway가 매번 권한·동의·취소를 확인한다. 거부되면 여기서 멈춘다
        try:
            ctx.gateway.events(_STATUS.get(name), [{**span, "status": "RUNNING"}])
            ctx.check()
            if name != "safe_failure" and _used(state, "step_count") >= ctx.budget.max_node_executions:
                raise AgentError("AGENT_BUDGET_EXCEEDED")
            update = fn(state, ctx)
        except GraphInterrupt:
            ctx.gateway.events(None, [end("INTERRUPTED")])
            raise
        except AgentCancelled:
            raise
        except AgentError as exc:
            _try_event(ctx, end("FAILED", code=exc.code))
            if exc.retryable:
                raise
            return {"failure": exc.code, "step_count": 1}
        count = update.pop("_count", None)
        ctx.gateway.events(None, [end("COMPLETED", count=count)], update.pop("_plan", None))
        return {**update, "step_count": 1}

    return run


def _try_event(ctx: ExecContext, span: dict[str, Any]) -> None:
    try:
        ctx.gateway.events(None, [span])
    except AgentCancelled:
        raise
    except AgentError:
        pass  # 원래 오류를 가리지 않는다


# ── Node ─────────────────────────────────────────────────


def authorize_request(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    c = ctx.gateway.context()
    if str(c.run_id) != state["run_id"] or str(c.thread_id) != state["thread_id"]:
        raise AgentError("AGENT_CONTEXT_INVALID")
    return {"request_ref": hashlib.sha256(c.request.encode()).hexdigest(), "scope_ref": c.scope_ref}


def classify_intent(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    c = ctx.gateway.context()
    r = routing.classify(c.request, has_patient=c.has_patient, memory=state.get("memory"))
    # exact가 아니면 의도를 비워 Supervisor(LLM)가 정하게 한다
    return {
        "intent": r.intent if r.exact else None,
        "intent_source": r.source if r.exact else None,
        "notice": r.reason,
        "plan": {
            "domains": list(r.domains),
            "compare": r.compare,
            "period": r.period,
            "knowledge": r.mentions_knowledge,
        },
    }


def supervisor_plan(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    c = ctx.gateway.context()
    hint = state.get("plan") or {}
    route = routing.RuleRoute(
        state.get("intent"),
        True,
        domains=tuple(hint.get("domains", ())),
        compare=bool(hint.get("compare")),
        period=hint.get("period"),
        mentions_knowledge=bool(hint.get("knowledge")),
    )
    skills = [s for s in c.allowed_skills if c.has_patient or s == "KNOWLEDGE_RAG"]
    if state.get("intent"):
        intent = str(state["intent"])
        if intent in planning.NO_PLAN_INTENTS:
            return {"route": "FAST_PATH"}
        if planning.POLICIES[intent].needs_patient and not c.has_patient:
            return {"route": "FAST_PATH", "intent": "AMBIGUOUS_REQUEST", "notice": "NO_PATIENT"}
        return {"route": "FAST_PATH", "plan": {**hint, "toolNames": planning.template_tools(intent, route)}}

    data, usage = llm_plan(
        ctx.llm,
        c.request,
        has_patient=c.has_patient,
        allowed_skills=skills,
        used=_used(state, "llm_call_count"),
        tokens=ctx.budget.planner_output_tokens,
        spans=ctx,
    )
    intent = data["intent"]
    base = {**usage, "route": "SUPERVISOR", "intent": intent, "intent_source": "LLM"}
    if intent == "UNSUPPORTED_REQUEST":
        return {**base, "notice": "CLINICAL_JUDGEMENT_REQUEST"}
    if intent == "AMBIGUOUS_REQUEST":
        return {**base, "notice": "NO_TARGET"}
    if planning.POLICIES[intent].needs_patient and not c.has_patient:
        return {**base, "intent": "AMBIGUOUS_REQUEST", "notice": "NO_PATIENT"}
    names = tools_for(intent, data["toolNames"]) or planning.template_tools(intent, route)
    # 기간은 규칙으로 읽은 값이 있으면 그것을 쓴다
    return {**base, "plan": {**hint, "period": hint.get("period") or data["period"], "toolNames": names}}


def validate_plan(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    if state["intent"] in planning.NO_PLAN_INTENTS:
        return {}
    c = ctx.gateway.context()
    hint = state["plan"] or {}
    plan = planning.build_plan(
        run_id=state["run_id"],
        plan_version=state["plan_version"],
        intent=str(state["intent"]),
        period=hint.get("period"),
        tools=[{"toolName": n} for n in hint.get("toolNames", [])],
        request=c.request,
        allowed_skills=[s for s in c.allowed_skills if c.has_patient or s == "KNOWLEDGE_RAG"],
        budget=ctx.budget,
    )
    # 검색어는 임상 DB의 요청에서 다시 만든다. Checkpoint·계획 기록에는 남기지 않는다
    calls = [{**t, "arguments": {k: v for k, v in t["arguments"].items() if k != "query"}} for t in plan["toolCalls"]]
    stored = {**plan, "toolCalls": calls, "domains": hint.get("domains", []), "knowledge": hint.get("knowledge", False)}
    public = {
        "intent": plan["intent"],
        "intentSource": state["intent_source"],
        "route": state["route"],
        "period": plan["period"],
        "outputType": plan["outputType"],
        "toolCalls": [{"toolName": t["toolName"], "skill": t["skill"]} for t in calls],
    }
    return {"plan": stored, "_plan": public, "_count": len(calls)}


def specialist(skill: str) -> Node:
    """전문 Agent: 계획에 있는 자기 담당 Tool만 실행한다. 하나가 실패해도 나머지는 계속한다."""

    def run(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
        calls = [t for t in (state["plan"] or {})["toolCalls"] if t["skill"] == skill]
        results: dict[str, dict[str, Any]] = {}
        refs: dict[str, dict[str, Any]] = {}
        # Checkpoint의 계획도 그대로 믿지 않는다: 등록된 Tool·인자인지 다시 확인한다
        query = planning.search_query(ctx.gateway.context().request) if skill == "KNOWLEDGE_RAG" else None
        for call in calls:
            ctx.check()
            tool = get_tool(call["toolName"])
            args = dict(call["arguments"])
            if "query" in tool.args.model_fields:
                args["query"] = query
            base = {"toolName": tool.name, "skill": skill}
            try:
                args = planning.validate_arguments(tool.name, args)
                r = ctx.gateway.run_tool(tool, {**call, "arguments": args})
                if r.tool_call_id != call["toolCallId"] or r.tool_name != tool.name:
                    raise ToolError("AGENT_TOOL_FAILED")
            except ToolError as exc:
                results[call["toolCallId"]] = {**base, "status": "FAILED", "errorCode": exc.code}
                continue
            for e in r.evidence:
                refs[e.evidence_id] = {"type": e.type, "contentHash": e.content_hash, "skill": skill}
            results[call["toolCallId"]] = {
                **base,
                "status": "SUCCEEDED",
                "evidenceIds": [e.evidence_id for e in r.evidence],
                "missing": [m.model_dump(mode="json") for m in r.missing],
                "excluded": dict(r.excluded),
                "limitations": list(r.limitations),
            }
        return {
            "task_results": results,
            "evidence_refs": refs,
            "tool_call_count": len(calls),
            "_count": len(refs),
        }

    return run


def aggregate_evidence(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    c = ctx.gateway.context()
    refs = state["evidence_refs"]
    items, unavailable = _load(ctx, list(refs))
    # 저장된 참조와 내용이 다르면 그 근거는 쓰지 않는다
    for e in list(items):
        if refs[e.evidence_id]["contentHash"] != e.content_hash:
            items.remove(e)
            unavailable[e.evidence_id] = "STALE"
    plan = state["plan"] or {}
    agg = aggregate(
        items,
        unavailable,
        scope_ref=state["scope_ref"],
        period=plan["period"],
        today=c.today,
        include_experimental=c.include_experimental,
    )
    excluded = dict(agg.excluded)
    missing: dict[tuple[str, str], dict[str, Any]] = {}
    failures, limitations = [], set()
    for r in state["task_results"].values():
        if r["status"] == "FAILED":
            failures.append({"toolName": r["toolName"], "errorCode": r["errorCode"]})
            continue
        for m in r["missing"]:
            missing.setdefault((m["kind"], m["reason"]), m)
        # 같은 원본을 본 Tool이 여럿일 수 있어 합산하지 않고 큰 값을 쓴다
        for k, v in r["excluded"].items():
            excluded[k] = max(excluded.get(k, 0), v)
        limitations.update(r["limitations"])
    for e in agg.kept:
        limitations.update(e.limitations)
        if e.calculation:
            limitations.update(e.calculation.reasons)
    return {
        "aggregate": {
            "keptIds": [e.evidence_id for e in agg.kept],
            "experimentalIds": [e.evidence_id for e in agg.experimental],
            "excluded": excluded,
            "conflicts": agg.conflicts,
            "missing": [missing[k] for k in sorted(missing)],
            "failures": sorted(failures, key=lambda f: f["toolName"]),
            "limitations": sorted(limitations),
        },
        "_count": len(agg.kept) + len(agg.experimental),
    }


def _load(ctx: ExecContext, ids: list[str]) -> tuple[list[AgentEvidence], dict[str, str]]:
    items: list[AgentEvidence] = []
    unavailable: dict[str, str] = {}
    for i in range(0, len(ids), 100):
        got, gone = ctx.gateway.evidence(ids[i : i + 100])
        items += got
        unavailable |= gone
    return items, unavailable


def _loaded(state: AgentState, ctx: ExecContext) -> tuple[Aggregate, dict[str, str]]:
    """종합 단계에서 남긴 근거를 지금 권한으로 다시 읽는다."""
    a = state["aggregate"] or {}
    items, unavailable = _load(ctx, [*a["keptIds"], *a["experimentalIds"]])
    if any(e.scope_ref != state["scope_ref"] for e in items):
        raise AgentError("AGENT_CONTEXT_INVALID")
    exp = set(a["experimentalIds"])
    return (
        Aggregate(
            kept=[e for e in items if e.evidence_id not in exp],
            experimental=[e for e in items if e.evidence_id in exp],
            excluded=a["excluded"],
            conflicts=a["conflicts"],
        ),
        unavailable,
    )


def _save_claims(state: AgentState, ctx: ExecContext, content: dict[str, Any], step: str) -> dict[str, str]:
    key = f"claims-v{state['plan_version']}-{step}"
    return {"key": key, "sha256": ctx.gateway.put_artifact(key, content)}


def _read_claims(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    ref = state["claims_ref"] or {}
    content, sha = ctx.gateway.get_artifact(ref["key"])
    if sha != ref["sha256"]:
        raise AgentError("AGENT_VALIDATION_FAILED")
    return content


def synthesize_response(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    c = ctx.gateway.context()
    agg, _ = _loaded(state, ctx)
    a, plan = state["aggregate"] or {}, state["plan"] or {}
    drop = set(state.get("drop_sections") or [])
    text = [
        e
        for e in agg.kept
        if e.type in TEXT_TYPES
        and {"REVIEWED_TRANSCRIPT": "CONSULTATION_RECORD", "CONFIRMED_SOAP": "SOAP_RECORD"}[e.type] not in drop
    ]
    context, skipped = synthesis.select_context(text, ctx.budget)
    claims = rule_claims(agg, include_text=False)
    usage: dict[str, Any] = {}
    if context:
        ctx.check()
        written, usage = synthesis.synthesize(
            ctx.llm,
            request=c.request,
            change_request=c.change_request if state["plan_version"] > 1 else None,
            items=context,
            used=_used(state, "llm_call_count"),
            tokens=ctx.budget.max_output_tokens,
            spans=ctx,
        )
        claims += written
    if plan["outputType"] == "CONSULTATION_BRIEF":
        claims += checklist(agg, a["missing"], a["failures"])
    claims = [x for x in claims if x["section"] not in drop]
    ref = _save_claims(
        state, ctx, {"claims": claims, "contextIds": [e.evidence_id for e in context], "skipped": skipped}, "draft"
    )
    return {**usage, "claims_ref": ref, "validation": None, "_count": len(claims)}


def verify_response(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    data = _read_claims(state, ctx)
    agg, unavailable = _loaded(state, ctx)
    items = [*agg.kept, *agg.experimental]
    by_id = {e.evidence_id: e for e in items}
    checked = [verify_claim(x, by_id, unavailable) for x in data["claims"]]
    good = [x for x in checked if accepted(x)]
    bad = [x for x in checked if not accepted(x)]
    removed = [*data.get("removed", [])]
    llm_bad = [x for x in bad if x["origin"] == "LLM" and x["verification"] in ("UNSUPPORTED", "NUMERIC_MISMATCH")]
    can_repair = (
        bool(llm_bad)
        and _used(state, "repair_count") < ctx.budget.max_repairs
        and _used(state, "llm_call_count") < ctx.budget.max_llm_calls
    )
    if not can_repair:
        removed += [{"reasons": x["flags"] or [x["verification"]]} for x in bad]
        context = [by_id[i] for i in data["contextIds"] if i in by_id]
        if context and not any(x["origin"] == "LLM" for x in good):
            # 정리 문장이 하나도 남지 않으면 원문을 그대로 보여 준다(새 문장을 만들지 않음)
            quotes = rule_claims(Aggregate(kept=context[-6:], experimental=[]), include_text=True)
            good += [{**verify_claim(q, by_id, unavailable), "flags": ["DIRECT_QUOTE"]} for q in quotes]
    elif len(bad) > len(llm_bad):
        removed += [{"reasons": x["flags"] or [x["verification"]]} for x in bad if x not in llm_bad]
    n = int(state.get("repair_count", 0) or 0)
    ref = _save_claims(
        state, ctx, {**data, "claims": good, "failed": llm_bad if can_repair else [], "removed": removed}, f"checked{n}"
    )
    return {
        "claims_ref": ref,
        "validation": {"accepted": len(good), "removed": len(removed), "needsRepair": can_repair},
        "_count": len(good),
    }


def repair_response(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    data = _read_claims(state, ctx)
    agg, _ = _loaded(state, ctx)
    by_id = {e.evidence_id: e for e in agg.kept}
    context = [by_id[i] for i in data["contextIds"] if i in by_id]
    fixed, usage = synthesis.repair(
        ctx.llm,
        failed=data["failed"],
        items=context,
        used=_used(state, "llm_call_count"),
        tokens=ctx.budget.max_output_tokens,
        spans=ctx,
    )
    dropped = max(0, len(data["failed"]) - len(fixed))
    removed = [*data["removed"], *[{"reasons": x["flags"]} for x in data["failed"][:dropped]]]
    n = int(state.get("repair_count", 0) or 0)
    ref = _save_claims(
        state, ctx, {**data, "claims": [*data["claims"], *fixed], "failed": [], "removed": removed}, f"repaired{n}"
    )
    return {**usage, "claims_ref": ref, "repair_count": 1, "_count": len(fixed)}


def persist_draft(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    c = ctx.gateway.context()
    data = _read_claims(state, ctx)
    a, plan = state["aggregate"] or {}, state["plan"] or {}
    policy = planning.POLICIES[plan["intent"]]
    claims = data["claims"]
    sections, n = [], 0
    for kind in SECTION_ORDER:
        rows = []
        for x in [x for x in claims if x["section"] == kind][:60]:
            n += 1
            rows.append(
                {
                    "claimId": f"C{n:03d}",
                    "text": x["text"],
                    "evidenceIds": x["evidenceIds"],
                    "origin": x["origin"],
                    "verification": x["verification"],
                    "flags": x["flags"],
                }
            )
        if rows:
            sections.append({"type": kind, "claims": rows})
    has_records = any(s["type"] != "CHECKLIST" for s in sections)
    skipped = data.get("skipped") or {}
    fallback = any("DIRECT_QUOTE" in x["flags"] for x in claims)
    if not has_records and not (plan["intent"] == "DATA_QUALITY_CHECK" and a["missing"]):
        outcome = "PARTIAL" if a["failures"] else "INSUFFICIENT_EVIDENCE"
    elif a["failures"] or fallback or skipped.get("CONTEXT_LIMIT"):
        outcome = "PARTIAL"
    else:
        outcome = "ANSWERED"
    review = policy.review and outcome != "INSUFFICIENT_EVIDENCE" and bool(sections)
    changes_ignored = (
        state["plan_version"] > 1
        and not state.get("drop_sections")
        and not state.get("tools_dropped")
        and not any(x["origin"] == "LLM" for x in claims)
    )
    notice = (
        "NO_EVIDENCE"
        if outcome == "INSUFFICIENT_EVIDENCE"
        else "TEXT_FALLBACK"
        if fallback
        else "CHANGE_NOT_APPLIED"
        if changes_ignored
        else None
    )
    start, end = period_range(plan["period"], c.today)
    content = AgentDraftContent.model_validate(
        {
            "outputType": plan["outputType"],
            "title": policy.title,
            "period": None
            if plan["skills"] == ["KNOWLEDGE_RAG"]
            else {"start": start.isoformat(), "end": end.isoformat()},
            "sections": sections,
            "missingRecords": a["missing"],
            "measurementLimitations": a["limitations"],
            "conflicts": a["conflicts"],
            "toolFailures": a["failures"],
            "excluded": {**a["excluded"], **skipped},
            "removedClaims": data["removed"],
            "notice": NOTICES[notice] if notice else None,
            "reviewRequired": review,
        }
    )
    ids = sorted({i for s in sections for x in s["claims"] for i in x["evidenceIds"]})
    ref = ctx.gateway.create_draft(content, ids)
    return {
        "draft_ref": {**ref.model_dump(mode="json"), "evidenceIds": ids, "reviewRequired": review},
        "outcome": outcome,
        "_count": n,
    }


def human_review(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    """치료사 결정을 기다린다. interrupt에서 실행이 멈추고 Worker는 돌아간다(이 앞에 저장 작업을 두지 않는다)."""
    draft = state["draft_ref"] or {}
    decision = interrupt({"draftId": draft["draftId"], "version": draft["version"], "sha256": draft["contentSha256"]})
    if decision["draftVersion"] != draft["version"] or decision["draftContentHash"] != draft["contentSha256"]:
        raise AgentError("AGENT_REVIEW_CONFLICT")
    if decision["decision"] == "APPROVE":
        # 검토한 뒤 원본이 바뀌거나 볼 수 없게 됐으면 확정하지 않는다
        _, gone = _load(ctx, draft["evidenceIds"])
        if gone:
            raise AgentError("AGENT_EVIDENCE_STALE")
    return {"review": {"reviewId": decision["reviewId"], "decision": decision["decision"]}}


_DROP = [
    (re.compile(r"상담|전사|발언"), "CONSULTATION_RECORD"),
    (re.compile(r"일지|SOAP", re.IGNORECASE), "SOAP_RECORD"),
    (re.compile(r"비교"), "MEASUREMENT_COMPARISON"),
    (re.compile(r"운동"), "EXERCISE_HISTORY"),
    (re.compile(r"체크|확인\s?항목"), "CHECKLIST"),
    (re.compile(r"문서|매뉴얼"), "KNOWLEDGE"),
    (re.compile(r"건수|현황"), "RECORD_OVERVIEW"),
]
# 측정 종류를 빼 달라고 하면 그 기록은 조회하지 않는다(다른 측정은 그대로)
_DROP_TOOLS = [(re.compile(r"자세"), "posture"), (re.compile(r"보행|걸음"), "gait")]
_REMOVE = re.compile(r"(?:빼|제외|삭제|지워|없애)")


def dropped_sections(comment: str) -> list[str]:
    """'상담 내용은 빼 주세요' 같은 요청에서 뺄 구역. 문장마다 따로 본다."""
    out = []
    for part in re.split(r"[.,\n]|(?<=고)\s", comment):
        if _REMOVE.search(part):
            out += [name for rx, name in _DROP if rx.search(part)]
    return sorted(set(out))


def without_dropped_tools(calls: list[dict[str, Any]], comment: str) -> list[dict[str, Any]]:
    parts = [p for p in re.split(r"[.,\n]|(?<=고)\s", comment) if _REMOVE.search(p)]
    words = [w for rx, w in _DROP_TOOLS if any(rx.search(p) for p in parts)]
    return [t for t in calls if not any(w in t["toolName"] for w in words)] or calls


def revise_plan(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    """수정 요청: 같은 계획을 현재 권한·최신 기록으로 다시 실행해 새 초안 버전을 만든다(기존 초안은 그대로)."""
    version = state["plan_version"] + 1
    if version > ctx.budget.max_draft_versions:
        raise AgentError("AGENT_BUDGET_EXCEEDED")
    c = ctx.gateway.context()
    plan = state["plan"] or {}
    kept = without_dropped_tools(plan["toolCalls"], c.change_request or "")
    calls = [
        {
            **t,
            "toolCallId": planning.tool_call_id(state["run_id"], version, t["toolName"], t["arguments"]),
        }
        for t in kept
    ]
    left = {t["skill"] for t in calls}
    return {
        "plan": {**plan, "toolCalls": calls, "skills": [s for s in plan["skills"] if s in left]},
        "plan_version": version,
        "tools_dropped": len(kept) < len(plan["toolCalls"]),
        "drop_sections": sorted({*(state.get("drop_sections") or []), *dropped_sections(c.change_request or "")}),
        "task_results": {RESET: {}},
        "evidence_refs": {RESET: {}},
        "aggregate": None,
        "claims_ref": None,
        "validation": None,
        "round_base": {
            k: int(state.get(k, 0) or 0)  # type: ignore[call-overload]
            for k in ("step_count", "tool_call_count", "llm_call_count", "repair_count")
        },
        "_count": len(calls),
    }


def clarification(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    """기록을 조회하지 않고 고정 안내로 끝낸다(범위 밖 요청·모호한 요청)."""
    unsupported = state["intent"] == "UNSUPPORTED_REQUEST"
    content = AgentDraftContent.model_validate(
        {
            "outputType": "RECORD_SUMMARY",
            "title": "처리할 수 없는 요청" if unsupported else "요청 확인 필요",
            "period": None,
            "sections": [],
            "missingRecords": [],
            "measurementLimitations": [],
            "conflicts": [],
            "toolFailures": [],
            "excluded": {},
            "removedClaims": [],
            "notice": NOTICES[state.get("notice") or "NO_TARGET"],
            "reviewRequired": False,
        }
    )
    ref = ctx.gateway.create_draft(content, [])
    return {
        "draft_ref": {**ref.model_dump(mode="json"), "evidenceIds": [], "reviewRequired": False},
        "outcome": "UNSUPPORTED" if unsupported else "NEEDS_CLARIFICATION",
    }


def finalize(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    decision = (state.get("review") or {}).get("decision")
    if decision == "REJECT":
        return {"status": "REJECTED"}
    out: dict[str, Any] = {"status": "PARTIAL" if state.get("outcome") == "PARTIAL" else "COMPLETED"}
    plan = state.get("plan") or {}
    if plan.get("toolCalls"):
        # 다음 요청 해석에 쓸 최소 정보. 측정값·문장·환자 정보는 넣지 않는다
        out["memory"] = {"intent": plan["intent"], "period": plan["period"], "domains": plan.get("domains", [])}
    return out


def safe_failure(state: AgentState, ctx: ExecContext) -> dict[str, Any]:
    return {"status": "FAILED", "outcome": None}


# ── 분기 ─────────────────────────────────────────────────


def _guard(ok: str) -> Callable[[AgentState], str]:
    return lambda s: "safe_failure" if s.get("failure") else ok


def route_specialists(state: AgentState) -> list[str]:
    if state.get("failure"):
        return ["safe_failure"]
    if state["intent"] in planning.NO_PLAN_INTENTS:
        return ["clarification"]
    return [SPECIALISTS[s] for s in (state["plan"] or {})["skills"]]


def route_verified(state: AgentState) -> str:
    if state.get("failure"):
        return "safe_failure"
    return "repair_response" if (state["validation"] or {}).get("needsRepair") else "persist_draft"


def route_draft(state: AgentState) -> str:
    if state.get("failure"):
        return "safe_failure"
    return "human_review" if (state["draft_ref"] or {}).get("reviewRequired") else "finalize"


def route_review(state: AgentState) -> str:
    if state.get("failure"):
        return "safe_failure"
    return "revise_plan" if (state["review"] or {}).get("decision") == "REQUEST_CHANGES" else "finalize"


NODES: dict[str, Node] = {
    "authorize_request": authorize_request,
    "classify_intent": classify_intent,
    "supervisor_plan": supervisor_plan,
    "validate_plan": validate_plan,
    **{SPECIALISTS[s]: specialist(s) for s in SPECIALISTS},
    "aggregate_evidence": aggregate_evidence,
    "synthesize_response": synthesize_response,
    "verify_response": verify_response,
    "repair_response": repair_response,
    "persist_draft": persist_draft,
    "human_review": human_review,
    "revise_plan": revise_plan,
    "clarification": clarification,
    "finalize": finalize,
    "safe_failure": safe_failure,
}


def build_graph(checkpointer: BaseCheckpointSaver[Any] | None, nodes: dict[str, Node] | None = None) -> Any:
    g: StateGraph[Any, Any, Any, Any] = StateGraph(AgentState, context_schema=ExecContext)
    for name, fn in {**NODES, **(nodes or {})}.items():
        g.add_node(name, traced(name, fn))
    g.add_edge(START, "authorize_request")
    for a, b in (
        ("authorize_request", "classify_intent"),
        ("classify_intent", "supervisor_plan"),
        ("supervisor_plan", "validate_plan"),
        ("aggregate_evidence", "synthesize_response"),
        ("synthesize_response", "verify_response"),
        ("repair_response", "verify_response"),
        ("clarification", "finalize"),
    ):
        g.add_conditional_edges(a, _guard(b), [b, "safe_failure"])
    targets = list(SPECIALISTS.values())
    g.add_conditional_edges("validate_plan", route_specialists, [*targets, "clarification", "safe_failure"])
    g.add_conditional_edges("revise_plan", route_specialists, [*targets, "safe_failure"])
    for t in targets:
        g.add_edge(t, "aggregate_evidence")
    g.add_conditional_edges("verify_response", route_verified, ["repair_response", "persist_draft", "safe_failure"])
    g.add_conditional_edges("persist_draft", route_draft, ["human_review", "finalize", "safe_failure"])
    g.add_conditional_edges("human_review", route_review, ["revise_plan", "finalize", "safe_failure"])
    g.add_edge("finalize", END)
    g.add_edge("safe_failure", END)
    return g.compile(checkpointer=checkpointer)
