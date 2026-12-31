"""서로 다른 문서의 숫자 불일치 감지(결정적 규칙). 어느 쪽이 맞는지 고르지 않고 두 근거를 함께 보여준다."""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.rag.contexts.builder import ContextSource
from app.rag.validation.grounding import numbers_with_units

MIN_SIMILARITY = 0.4
_SENT = re.compile(r"[^.?!\n]+(?:\.(?=\d)[^.?!\n]*)*[.?!]?")


@dataclass(frozen=True)
class SourceConflict:
    a: ContextSource
    a_span: tuple[int, int]
    b: ContextSource
    b_span: tuple[int, int]


def _key(sentence: str) -> set[str]:
    t = re.sub(r"[^a-zA-Z가-힣]", "", re.sub(r"\d+(?:[.,]\d+)*", "", sentence)).lower()
    return {t[i : i + 2] for i in range(len(t) - 1)}


def sentences(text: str) -> list[tuple[int, int]]:
    out = []
    for m in _SENT.finditer(text):
        s, e = m.span()
        while s < e and text[s].isspace():
            s += 1
        while e > s and text[e - 1].isspace():
            e -= 1
        if e - s >= 8:
            out.append((s, e))
    return out


def detect_numeric_conflicts(sources: list[ContextSource], focus: set[tuple[str, int, int]]) -> list[SourceConflict]:
    """focus: 답변이 인용한 (sourceId, chunk 내부 시작, 끝).

    인용한 문장과 비슷하지만 같은 단위의 숫자가 다른 '다른 문서'의 문장을 찾는다.
    """
    found: list[SourceConflict] = []
    seen: set[frozenset[str]] = set()
    for a in sources:
        ta = a.candidate.content
        for s, e in sentences(ta):
            if not any(sid == a.source_id and fs < e and fe > s for sid, fs, fe in focus):
                continue
            na = {(u, n) for n, u in numbers_with_units(ta[s:e]) if u}
            ka = _key(ta[s:e])
            if not na or not ka:
                continue
            for b in sources:
                if b.candidate.document_id == a.candidate.document_id:
                    continue
                pair = frozenset((a.source_id, b.source_id))
                if pair in seen:
                    continue
                tb = b.candidate.content
                for bs, be in sentences(tb):
                    nb = {(u, n) for n, u in numbers_with_units(tb[bs:be]) if u}
                    kb = _key(tb[bs:be])
                    if not nb or not kb or len(ka & kb) / len(ka | kb) < MIN_SIMILARITY:
                        continue
                    units = {u for u, _ in na} & {u for u, _ in nb}
                    if any({n for x, n in na if x == u}.isdisjoint({n for x, n in nb if x == u}) for u in units):
                        seen.add(pair)
                        found.append(SourceConflict(a, (s, e), b, (bs, be)))
                        break
    return found
