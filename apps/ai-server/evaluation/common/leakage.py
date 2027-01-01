"""Split 사이 데이터 누수 검사. 검사한 쌍의 수와 실제로 센 건수를 그대로 돌려준다(검사하지 않은 항목은 결과에 없다)."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping, Sequence
from itertools import combinations


def key_overlap(splits: Mapping[str, Sequence[object]]) -> dict[str, dict]:
    out = {}
    for a, b in combinations(splits, 2):
        inter = {str(x) for x in splits[a]} & {str(x) for x in splits[b]}
        out[f"{a}|{b}"] = {"overlap": len(inter), "examples": sorted(inter)[:5]}
    return out


def _norm(t: str) -> str:
    return re.sub(r"[^0-9a-z가-힣]", "", unicodedata.normalize("NFC", t).lower())


def _grams(t: str, n: int = 3) -> set[str]:
    s = _norm(t)
    return {s[i : i + n] for i in range(max(1, len(s) - n + 1))}


def near_duplicate_text(a: Mapping[str, str], b: Mapping[str, str], threshold: float = 0.6) -> dict:
    """글자 3-gram Jaccard 유사도가 기준 이상인 쌍."""
    ga, gb = {k: _grams(v) for k, v in a.items()}, {k: _grams(v) for k, v in b.items()}
    best, pairs = 0.0, []
    for i, x in ga.items():
        for j, y in gb.items():
            s = len(x & y) / max(1, len(x | y))
            best = max(best, s)
            if s >= threshold:
                pairs.append({"a": i, "b": j, "jaccard": round(s, 4)})
    pairs.sort(key=lambda p: -p["jaccard"])
    return {
        "comparedPairs": len(a) * len(b),
        "threshold": threshold,
        "found": len(pairs),
        "max": round(best, 4),
        "pairs": pairs[:20],
    }


def prompt_leakage(prompt: str, references: Mapping[str, str], min_chars: int = 12) -> dict:
    """평가 문장의 min_chars 이상 연속 구간이 Prompt 안에 그대로 들어 있는지."""
    p = _norm(prompt)
    hits = []
    for k, v in references.items():
        s = _norm(v)
        if any(s[i : i + min_chars] in p for i in range(0, max(0, len(s) - min_chars + 1))):
            hits.append(k)
    return {"checked": len(references), "minChars": min_chars, "found": len(hits), "examples": hits[:10]}
