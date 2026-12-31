"""평가용 합성 기록과 메모리 Gateway(문서 149).

NestJS·DB를 거치지 않는다. 실제 Tool 통합은 backend의 agent 테스트와 브라우저 E2E가 따로 확인한다.
"""

from __future__ import annotations

import copy
import json
import threading
import uuid
from pathlib import Path
from typing import Any

from app.agents.errors import AgentCancelled, AgentError, ToolError
from app.agents.llm import sha256_json
from app.agents.tools import AgentToolDefinition
from app.schemas.agent import AgentDraftContent, AgentDraftRef, AgentEvidence, AgentRunContext, AgentToolResult

DATA = Path(__file__).resolve().parents[3] / "evaluation" / "agent"
SCOPE = "ab" * 16
SKILLS = ["PATIENT_RECORD", "MOTION_ANALYSIS", "CONSULTATION", "KNOWLEDGE_RAG"]
_REVIEW = {"REVIEWED_TRANSCRIPT": "FINALIZED", "CONFIRMED_SOAP": "APPROVED", "KNOWLEDGE_DOCUMENT": "PUBLISHED"}
_MEASURED = {"POSTURE_MEASUREMENT", "GAIT_MEASUREMENT", "MOTION_MEASUREMENT"}


def load(name: str) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((DATA / name).read_text(encoding="utf-8"))
    return data


def to_evidence(r: dict[str, Any]) -> dict[str, Any]:
    kind, by = r["type"], r.get("by")
    measured = kind in _MEASURED
    at = f"{r['day']}T01:00:00.000Z" if r.get("day") else None
    calc = None
    if "previous" in r:
        delta = round(r["value"] - r["previous"], 4)
        calc = {
            "calculationId": f"calc:{r['evidenceId']}",
            "previousValue": r["previous"],
            "latestValue": r["value"],
            "delta": delta,
            "relativeChange": None if r["unit"] == "deg" else round(delta / r["previous"], 4),
            "previousRecordedAt": f"{r['previousDay']}T01:00:00.000Z",
            "comparability": "COMPARABLE",
            "reasons": [],
        }
    body: dict[str, Any] = {
        "evidenceId": r["evidenceId"],
        "type": kind,
        "scopeRef": r.get("scopeRef", SCOPE),
        "sourceId": str(uuid.uuid5(uuid.NAMESPACE_OID, r["evidenceId"])),
        "sourceVersion": "1",
        "recordedAt": at,
        "qualityStatus": "GOOD" if measured else None,
        "reviewStatus": _REVIEW.get(kind, "REVIEWED" if measured else None),
        "attribution": "MEASURED_RESULT"
        if measured
        else {"PATIENT": "PATIENT_REPORTED", "THERAPIST": "THERAPIST_DOCUMENTED"}.get(by or "", "UNKNOWN_SOURCE"),
        "metricId": r.get("metricId") or (r["evidenceId"] if "value" in r else None),
        "label": r["label"],
        "value": r.get("value"),
        "unit": r.get("unit"),
        "calculation": calc,
        "quote": r.get("quote"),
        "speaker": by if kind == "REVIEWED_TRANSCRIPT" else None,
        "segmentIndex": int(r["evidenceId"][1:]) if kind == "REVIEWED_TRANSCRIPT" else None,
        "startMs": None,
        "endMs": None,
        "documentId": None,
        "documentVersionId": None,
        "chunkId": None,
        "page": None,
        "sectionPath": r.get("section", []),
        "experimental": False,
        "limitations": [],
    }
    return {**body, "contentHash": sha256_json({k: v for k, v in body.items() if k != "evidenceId"})}


class RecordGateway:
    """합성 기록을 돌려주는 Gateway. 호출한 Tool·사용량을 채점용으로 남긴다."""

    def __init__(
        self, request: str, profile: dict[str, Any], documents: list[dict[str, Any]], *, has_patient: bool = True
    ) -> None:
        self.run_id, self.thread_id = str(uuid.uuid4()), str(uuid.uuid4())
        self.request, self.has_patient = request, has_patient
        self.profile, self.documents = copy.deepcopy(profile), copy.deepcopy(documents)
        self.calls: list[dict[str, Any]] = []
        self.spans: list[dict[str, Any]] = []
        self.drafts: list[tuple[AgentDraftRef, dict[str, Any]]] = []
        self.unavailable: dict[str, str] = {}
        self.fatal: str | None = None
        self.change_request: str | None = None
        self._store: dict[str, dict[str, Any]] = {}
        self._artifacts: dict[str, dict[str, Any]] = {}
        self._lock = threading.Lock()

    def _alive(self) -> None:
        if self.fatal == "AGENT_RUN_CANCELLED":
            raise AgentCancelled()
        if self.fatal:
            raise AgentError(self.fatal)

    def context(self) -> AgentRunContext:
        self._alive()
        return AgentRunContext.model_validate(
            {
                "runId": self.run_id,
                "threadId": self.thread_id,
                "request": self.request,
                "hasPatient": self.has_patient,
                "scopeRef": SCOPE,
                "today": load("tasks_v1.json")["today"],
                "includeExperimental": False,
                "allowedSkills": SKILLS if self.has_patient else ["KNOWLEDGE_RAG"],
                "changeRequest": self.change_request,
                "draftVersion": len(self.drafts),
            }
        )

    def events(self, status: str | None, spans: list[dict[str, Any]], plan: dict[str, Any] | None = None) -> None:
        self._alive()
        with self._lock:
            self.spans += [s for s in spans if s["status"] != "RUNNING"]

    def run_tool(self, tool: AgentToolDefinition, call: dict[str, Any]) -> AgentToolResult:
        self._alive()
        with self._lock:
            self.calls.append({"name": tool.name, "arguments": call["arguments"]})
        if tool.name == "search_knowledge":
            q = call["arguments"]["query"]
            out: Any = [d for d in self.documents if any(k in q for k in d["keywords"])]
        else:
            out = self.profile.get(tool.name, [])
        if isinstance(out, dict) and "error" in out:
            raise ToolError(out["error"])
        extra = {"missing": [{**x, "detail": None} for x in out.get("missing", [])]} if isinstance(out, dict) else {}
        rows = [to_evidence(r) for r in (out.get("records", []) if isinstance(out, dict) else out)]
        with self._lock:
            self._store.update({e["evidenceId"]: e for e in rows})
        return AgentToolResult.model_validate(
            {
                "toolCallId": call["toolCallId"],
                "toolName": tool.name,
                "evidence": rows,
                "missing": [],
                "excluded": {},
                "limitations": [],
                "replayed": False,
                **extra,
            }
        )

    def evidence(self, ids: list[str]) -> tuple[list[AgentEvidence], dict[str, str]]:
        self._alive()
        ok = [
            AgentEvidence.model_validate(self._store[i]) for i in ids if i in self._store and i not in self.unavailable
        ]
        return ok, {i: self.unavailable[i] for i in ids if i in self.unavailable}

    def put_artifact(self, key: str, content: dict[str, Any]) -> str:
        self._alive()
        self._artifacts[key] = copy.deepcopy(content)
        return sha256_json(content)

    def get_artifact(self, key: str) -> tuple[dict[str, Any], str]:
        self._alive()
        c = copy.deepcopy(self._artifacts[key])
        return c, sha256_json(c)

    def create_draft(self, content: AgentDraftContent, evidence_ids: list[str]) -> AgentDraftRef:
        self._alive()
        body = content.model_dump(mode="json")
        ref = AgentDraftRef(
            draft_id=uuid.uuid4(),
            version=len(self.drafts) + 1,
            content_sha256=sha256_json(body),
            evidence_snapshot_hash=sha256_json([self._store[i]["contentHash"] for i in evidence_ids]),
        )
        self.drafts.append((ref, body))
        return ref
