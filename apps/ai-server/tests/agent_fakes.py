"""Agent 단위 테스트용 Gateway(메모리)와 근거 생성기. 모든 내용은 합성 데이터다."""

from __future__ import annotations

import copy
import threading
import time
import uuid
from typing import Any

from app.agents.errors import AgentCancelled, AgentError, ToolError
from app.agents.llm import sha256_json
from app.schemas.agent import (
    AgentDraftContent,
    AgentDraftRef,
    AgentEvidence,
    AgentExecuteRequest,
    AgentRunContext,
    AgentToolResult,
)

SCOPE = "ab" * 16
TODAY = "2026-12-31"


def evidence(n: int, **kw: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "evidenceId": f"E{n:03d}",
        "type": "POSTURE_MEASUREMENT",
        "scopeRef": SCOPE,
        "sourceId": str(uuid.UUID(int=n + 1000)),
        "sourceVersion": "1",
        "recordedAt": "2026-12-20T01:00:00.000Z",
        "qualityStatus": "GOOD",
        "reviewStatus": "REVIEWED",
        "attribution": "MEASURED_RESULT",
        "metricId": None,
        "label": "항목",
        "value": None,
        "unit": None,
        "calculation": None,
        "quote": None,
        "speaker": None,
        "segmentIndex": None,
        "startMs": None,
        "endMs": None,
        "documentId": None,
        "documentVersionId": None,
        "chunkId": None,
        "page": None,
        "sectionPath": [],
        "experimental": False,
        "limitations": [],
    }
    base.update(kw)
    return {**base, "contentHash": sha256_json({k: v for k, v in base.items() if k != "evidenceId"})}


def ev(n: int, **kw: Any) -> AgentEvidence:
    return AgentEvidence.model_validate(evidence(n, **kw))


def comparison(n: int, prev: float = 5.2, latest: float = 3.8, **kw: Any) -> dict[str, Any]:
    return evidence(
        n,
        **{
            "metricId": "SHOULDER_LINE_ANGLE",
            "label": "어깨선 기울기",
            "value": latest,
            "unit": "deg",
            "calculation": {
                "calculationId": "calc:SHOULDER_LINE_ANGLE",
                "previousValue": prev,
                "latestValue": latest,
                "delta": round(latest - prev, 4),
                "relativeChange": None,
                "previousRecordedAt": "2026-12-01T01:00:00.000Z",
                "comparability": "COMPARABLE",
                "reasons": [],
            },
            **kw,
        },
    )


def said(n: int, text: str, by: str = "PATIENT_REPORTED", **kw: Any) -> dict[str, Any]:
    return evidence(
        n,
        **{
            "type": "REVIEWED_TRANSCRIPT",
            "attribution": by,
            "quote": text,
            "label": "상담 전사",
            "segmentIndex": n,
            "speaker": "PATIENT" if by == "PATIENT_REPORTED" else "THERAPIST",
            "qualityStatus": None,
            "reviewStatus": "FINALIZED",
            **kw,
        },
    )


def soap(n: int, text: str, **kw: Any) -> dict[str, Any]:
    return said(
        n, text, "THERAPIST_DOCUMENTED", **{"type": "CONFIRMED_SOAP", "label": "S", "reviewStatus": "APPROVED", **kw}
    )


DEFAULT_TOOLS: dict[str, Any] = {
    "compare_posture_results": [comparison(1)],
    "compare_gait_results": [
        comparison(
            2,
            100,
            104,
            type="GAIT_MEASUREMENT",
            metricId="CADENCE",
            label="분당 걸음 수",
            unit="steps_per_min",
        )
    ],
    "get_posture_results": [evidence(1, metricId="SHOULDER_LINE_ANGLE", label="어깨선 기울기", value=3.8, unit="deg")],
    "get_gait_results": [],
    "get_exercise_session_history": [
        evidence(
            3,
            type="EXERCISE_RECORD",
            metricId="COMPLETED_REPS",
            label="스쿼트 수행",
            value=12,
            unit="count",
            attribution="PATIENT_REPORTED",
            qualityStatus=None,
            reviewStatus=None,
        )
    ],
    "get_reviewed_transcript": [
        said(4, "왼쪽 무릎이 계단에서 아파요."),
        said(5, "스쿼트는 하루 10회 해 주세요.", "THERAPIST_DOCUMENTED"),
    ],
    "get_confirmed_soap_notes": [soap(6, "왼쪽 무릎 통증을 계단에서 느낀다고 말함.")],
    "get_unresolved_review_items": [
        evidence(
            7,
            type="PATIENT_RECORD",
            metricId="PENDING_TRANSCRIPT",
            label="검토 전 전사",
            value=1,
            unit="records",
            attribution="UNKNOWN_SOURCE",
            qualityStatus=None,
            reviewStatus=None,
        )
    ],
    "search_knowledge": [
        evidence(
            8,
            type="KNOWLEDGE_DOCUMENT",
            label="촬영 안내서",
            quote="촬영은 2 m 거리에서 정면으로 합니다.",
            attribution="UNKNOWN_SOURCE",
            sectionPath=["촬영", "거리"],
            recordedAt=None,
            qualityStatus=None,
            reviewStatus="PUBLISHED",
        )
    ],
}


class FakeGateway:
    """NestJS Gateway와 같은 규칙(멱등·근거 상태·취소)을 메모리로 흉내 낸다."""

    def __init__(self, request: str, *, has_patient: bool = True, tools: dict[str, Any] | None = None, **ctx: Any):
        self.run_id, self.thread_id = str(uuid.uuid4()), str(uuid.uuid4())
        self.request, self.has_patient = request, has_patient
        self.tools = {**DEFAULT_TOOLS, **(tools or {})}
        self.ctx = ctx
        self.store: dict[str, dict[str, Any]] = {}
        self.gone: dict[str, str] = {}
        self.artifacts: dict[str, dict[str, Any]] = {}
        self.drafts: list[tuple[AgentDraftRef, dict[str, Any]]] = []
        self.calls: list[str] = []
        self.queries: list[str] = []
        self.spans: list[dict[str, Any]] = []
        self.statuses: list[str] = []
        self.plans: list[dict[str, Any]] = []
        self.cancelled = False
        self.change_request: str | None = None
        self.delay = 0.0
        self._lock = threading.Lock()

    def req(self, mode: str = "RUN", resume: dict[str, Any] | None = None, **kw: Any) -> AgentExecuteRequest:
        return AgentExecuteRequest.model_validate(
            {
                "mode": mode,
                "runId": self.run_id,
                "threadId": self.thread_id,
                "attemptId": str(uuid.uuid4()),
                "capabilityToken": "c" * 43,
                "graphVersion": "1.0.0",
                "resume": resume,
                **kw,
            }
        )

    def decision(self, decision: str = "APPROVE", **kw: Any) -> dict[str, Any]:
        ref = self.drafts[-1][0]
        return {
            "reviewId": str(uuid.uuid4()),
            "decision": decision,
            "draftVersion": ref.version,
            "draftContentHash": ref.content_sha256,
            **kw,
        }

    def nodes(self) -> list[str]:
        return [s["name"] for s in self.spans if s["kind"] == "NODE" and s["status"] == "COMPLETED"]

    def _alive(self) -> None:
        if self.cancelled:
            raise AgentCancelled()

    # ── Gateway ──

    def context(self) -> AgentRunContext:
        self._alive()
        skills = ["PATIENT_RECORD", "MOTION_ANALYSIS", "CONSULTATION", "KNOWLEDGE_RAG"]
        return AgentRunContext.model_validate(
            {
                "runId": self.run_id,
                "threadId": self.thread_id,
                "request": self.request,
                "hasPatient": self.has_patient,
                "scopeRef": SCOPE,
                "today": TODAY,
                "includeExperimental": False,
                "allowedSkills": skills if self.has_patient else ["KNOWLEDGE_RAG"],
                "changeRequest": self.change_request,
                "draftVersion": len(self.drafts),
                **self.ctx,
            }
        )

    def events(self, status: str | None, spans: list[dict[str, Any]], plan: dict[str, Any] | None = None) -> None:
        self._alive()
        with self._lock:
            if status:
                self.statuses.append(status)
            if plan:
                self.plans.append(plan)
            self.spans += [s for s in spans if s["status"] != "RUNNING"]

    def run_tool(self, tool: Any, call: dict[str, Any]) -> AgentToolResult:
        self._alive()
        time.sleep(self.delay)
        with self._lock:
            self.calls.append(tool.name)
            if "query" in call["arguments"]:
                self.queries.append(call["arguments"]["query"])
        out = self.tools.get(tool.name, [])
        if isinstance(out, AgentError):
            raise out
        if isinstance(out, str):
            raise ToolError(out)
        extra = out if isinstance(out, dict) else {"evidence": out}
        for e in extra["evidence"]:
            self.store[e["evidenceId"]] = e
        return AgentToolResult.model_validate(
            {
                "toolCallId": call["toolCallId"],
                "toolName": tool.name,
                "missing": [],
                "excluded": {},
                "limitations": [],
                "replayed": False,
                **extra,
            }
        )

    def evidence(self, ids: list[str]) -> tuple[list[AgentEvidence], dict[str, str]]:
        self._alive()
        items = [AgentEvidence.model_validate(self.store[i]) for i in ids if i in self.store and i not in self.gone]
        return items, {i: self.gone[i] for i in ids if i in self.gone}

    def put_artifact(self, key: str, content: dict[str, Any]) -> str:
        self._alive()
        self.artifacts[key] = copy.deepcopy(content)
        return sha256_json(content)

    def get_artifact(self, key: str) -> tuple[dict[str, Any], str]:
        self._alive()
        c = copy.deepcopy(self.artifacts[key])
        return c, sha256_json(c)

    def create_draft(self, content: AgentDraftContent, evidence_ids: list[str]) -> AgentDraftRef:
        self._alive()
        body = content.model_dump(mode="json")
        sha = sha256_json(body)
        if self.drafts and self.drafts[-1][0].content_sha256 == sha and not self.change_request:
            return self.drafts[-1][0]
        ref = AgentDraftRef(
            draft_id=uuid.uuid4(),
            version=len(self.drafts) + 1,
            content_sha256=sha,
            evidence_snapshot_hash=sha256_json([self.store[i]["contentHash"] for i in evidence_ids]),
        )
        self.drafts.append((ref, body))
        return ref
