"""Mock Provider용 결정적 응답(개발·테스트 전용, AI 결과가 아니다)."""

from __future__ import annotations

import re
from typing import Any

from app.agents.routing import classify

_ROW = re.compile(r"^(E\d{3,6}) \| (\S+) \| ([^|]+) \| (.+)$", re.MULTILINE)


def mock_plan(user: str) -> dict[str, Any]:
    m = re.search(r"<request>(.*?)</request>", user, re.DOTALL)
    route = classify(m.group(1) if m else "", has_patient="선택함" in user)
    intent = route.intent or "PATIENT_OVERVIEW"
    if "선택하지 않음" in user and intent != "UNSUPPORTED_REQUEST":
        intent = "GENERAL_KNOWLEDGE_SEARCH"
    return {"intent": intent, "period": route.period, "toolNames": []}


def mock_statements(user: str) -> dict[str, Any]:
    out = []
    for eid, _date, kind, text in _ROW.findall(user)[:6]:
        prefix = "환자가 말한 내용" if "환자" in kind else "기록된 내용"
        out.append({"text": f"{prefix}: {text.strip()}"[:300], "evidenceIds": [eid]})
    return {"statements": out}
