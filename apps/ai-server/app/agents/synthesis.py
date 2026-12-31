"""Report Synthesis Agent — 전사·일지 원문 근거만 LLM으로 정리한다.

측정값·건수·문서 인용은 LLM에 보내지 않고 서버가 직접 문장으로 만든다(숫자 오류·CPU 시간 감소).
"""

from __future__ import annotations

import re
from typing import Any

from app.agents.budget import AgentBudget
from app.agents.llm import AgentLlm, SpanSink
from app.agents.rendering import TEXT_TYPES, day, section_of, speaker_label
from app.llm.validation import INJECTION_RE
from app.rag.validation.grounding import overlap_ratio
from app.schemas.agent import AgentEvidence

PROMPT = "report-synthesis-v1"
REPAIR_PROMPT = "report-repair-v1"
MAX_STATEMENTS = 8
_FILLER = re.compile(
    r"^(?:네+|예+|아+|음+|어+|그렇(?:군요|죠)|알겠(?:습니다|어요)|감사합니다|안녕하세요|안녕히\s?가세요)[.!?~\s]*$"
)
_KIND = {"REVIEWED_TRANSCRIPT": "상담 전사", "CONFIRMED_SOAP": "치료 일지"}


def select_context(items: list[AgentEvidence], budget: AgentBudget) -> tuple[list[AgentEvidence], dict[str, int]]:
    """LLM에 넣을 원문 근거를 고른다. 최근 기록부터 넣고, 넘치면 버린 수를 돌려준다(조용히 자르지 않음)."""
    skipped = {"CONTEXT_LIMIT": 0, "INJECTION_SUSPECTED": 0}
    picked: list[AgentEvidence] = []
    chars = 0
    text = [e for e in items if e.type in TEXT_TYPES and e.quote and not _FILLER.match(e.quote.strip())]
    # 승인된 일지를 먼저, 같은 종류 안에서는 최근 기록부터
    text.sort(key=lambda e: e.evidence_id)
    text.sort(key=lambda e: e.recorded_at or "", reverse=True)
    text.sort(key=lambda e: e.type != "CONFIRMED_SOAP")
    for e in text:
        if INJECTION_RE.search(e.quote or ""):
            skipped["INJECTION_SUSPECTED"] += 1
            continue
        size = len(e.quote or "")
        if len(picked) >= budget.max_llm_evidence or chars + size > budget.max_context_chars:
            skipped["CONTEXT_LIMIT"] += 1
            continue
        picked.append(e)
        chars += size
    picked.sort(key=lambda e: (e.recorded_at or "", e.type, e.evidence_id))
    return picked, {k: v for k, v in skipped.items() if v}


def _safe(text: str) -> str:
    return " ".join(text.replace("<", "〈").replace(">", "〉").replace("|", "/").split())


def render_records(items: list[AgentEvidence]) -> str:
    return "\n".join(
        f"{e.evidence_id} | {day(e.recorded_at)} | {_KIND[e.type]}·{speaker_label(e)} | {_safe(e.quote or '')}"
        for e in items
    )


def statement_schema(ids: list[str]) -> dict[str, Any]:
    # 주어진 번호만 고를 수 있게 형식에서 제한한다. 출력은 코드로 다시 검사한다
    return {
        "type": "object",
        "properties": {
            "statements": {
                "type": "array",
                "maxItems": MAX_STATEMENTS,
                "items": {
                    "type": "object",
                    "properties": {
                        "text": {"type": "string", "maxLength": 300},
                        "evidenceIds": {
                            "type": "array",
                            "items": {"type": "string", "enum": ids},
                            "minItems": 1,
                            "maxItems": 4,
                        },
                    },
                    "required": ["text", "evidenceIds"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["statements"],
        "additionalProperties": False,
    }


def parse_statements(data: Any) -> list[dict[str, Any]]:
    if not isinstance(data, dict) or set(data) != {"statements"} or not isinstance(data["statements"], list):
        raise ValueError("shape")
    out = []
    for s in data["statements"][:MAX_STATEMENTS]:
        if not isinstance(s, dict) or set(s) != {"text", "evidenceIds"} or not isinstance(s["text"], str):
            raise ValueError("statement")
        ids = s["evidenceIds"]
        if not isinstance(ids, list) or any(not isinstance(i, str) or len(i) > 12 for i in ids):
            raise ValueError("ids")
        text = " ".join(s["text"].split())[:300]
        if text:
            # 없는 번호도 여기서 고치지 않는다 → 검증 단계에서 INVALID_CITATION으로 뺀다
            out.append({"text": text, "evidenceIds": list(dict.fromkeys(ids))[:4]})
    return out


def _as_claims(statements: list[dict[str, Any]], items: list[AgentEvidence]) -> list[dict[str, Any]]:
    by_id = {e.evidence_id: e for e in items}
    out: list[dict[str, Any]] = []
    for s in statements:
        src = next((by_id[i] for i in s["evidenceIds"] if i in by_id), None)
        section = section_of(src) if src else "CONSULTATION_RECORD"
        # 전사와 일지가 같은 일을 말하면 한 번만 쓰고 근거를 합친다
        same = next((c for c in out if overlap_ratio(s["text"], c["text"]) >= 0.8), None)
        if same:
            same["evidenceIds"] = list(dict.fromkeys([*same["evidenceIds"], *s["evidenceIds"]]))[:12]
            continue
        out.append({"section": section, "text": s["text"], "evidenceIds": s["evidenceIds"], "origin": "LLM"})
    return out


def synthesize(
    llm: AgentLlm,
    *,
    request: str,
    change_request: str | None,
    items: list[AgentEvidence],
    used: int,
    tokens: int,
    spans: SpanSink,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    statements, usage = llm.call(
        node="synthesize_response",
        prompt_version=PROMPT,
        values={
            "max_statements": str(MAX_STATEMENTS),
            "request": _safe(request),
            "change": f"치료사의 수정 요청: <change>{_safe(change_request)}</change>" if change_request else "",
            "records": render_records(items),
        },
        schema=statement_schema([e.evidence_id for e in items]),
        parse=parse_statements,
        used_calls=used,
        max_output_tokens=tokens,
        spans=spans,
    )
    return _as_claims(statements, items), usage


def repair(
    llm: AgentLlm, *, failed: list[dict[str, Any]], items: list[AgentEvidence], used: int, tokens: int, spans: SpanSink
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    ids = {i for c in failed for i in c["evidenceIds"]}
    subset = [e for e in items if e.evidence_id in ids] or items
    lines = [f"- {_safe(c['text'])} (근거 {', '.join(c['evidenceIds'])}; 이유 {', '.join(c['flags'])})" for c in failed]
    statements, usage = llm.call(
        node="repair_response",
        prompt_version=REPAIR_PROMPT,
        values={"failed": "\n".join(lines), "records": render_records(subset)},
        schema=statement_schema([e.evidence_id for e in subset]),
        parse=parse_statements,
        used_calls=used,
        max_output_tokens=tokens,
        spans=spans,
    )
    return _as_claims(statements, subset), usage
