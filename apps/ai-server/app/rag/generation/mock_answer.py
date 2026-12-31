"""Mock Provider 전용: 첫 번째 문서의 첫 문장을 그대로 옮긴 답변. AI 결과가 아니며 품질 평가에 쓰지 않는다."""

from __future__ import annotations

import re
from typing import Any

_FIRST = re.compile(r"SOURCE_ID: *(S\d+).*?CONTENT:?\s*(.*?)(?=\n\[?/?SOURCE|\n</|\Z)", re.S)
_SENTENCE = re.compile(r"[^\n#]{8,}?(?:다|요)\.")


def answer_from_rendered(user_message: str) -> dict[str, Any]:
    m = _FIRST.search(user_message)
    s = _SENTENCE.search(m.group(2)) if m else None
    if not m or not s:
        return {"status": "INSUFFICIENT_EVIDENCE", "claims": [], "limitations": []}
    quote = s.group(0).strip()
    return {
        "status": "ANSWERED",
        "claims": [{"text": quote, "citations": [{"sourceId": m.group(1), "quote": quote}]}],
        "limitations": [],
    }
