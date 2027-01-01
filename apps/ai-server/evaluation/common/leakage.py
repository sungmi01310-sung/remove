"""Prompt에 평가 문장이 들어갔는지 검사. 검사한 문장의 수와 실제로 센 건수를 그대로 돌려준다(검사하지 않은 항목은 결과에 없다)."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping


def _norm(t: str) -> str:
    return re.sub(r"[^0-9a-z가-힣]", "", unicodedata.normalize("NFC", t).lower())


def prompt_leakage(prompt: str, references: Mapping[str, str], min_chars: int = 12) -> dict:
    """평가 문장의 min_chars 이상 연속 구간이 Prompt 안에 그대로 들어 있는지."""
    p = _norm(prompt)
    hits = []
    for k, v in references.items():
        s = _norm(v)
        if any(s[i : i + min_chars] in p for i in range(0, max(0, len(s) - min_chars + 1))):
            hits.append(k)
    return {"checked": len(references), "minChars": min_chars, "found": len(hits), "examples": hits[:10]}
