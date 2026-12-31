"""Citation Integrity 검증: 인용문이 '그 출처 Chunk'의 원문에 실제로 있는지, 위치가 하나로 정해지는지 확인한다.

인용문이 존재한다는 것이 주장 전체를 의미상 뒷받침한다는 보장은 아니다(Semantic Support는 별도 평가).
문서 공개 상태·사용자 권한(7·8번)은 결과 저장 직전과 조회 시점에 NestJS가 DB에서 다시 확인한다.
"""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass
from typing import Literal

from app.rag.contexts.builder import ContextSource

MIN_QUOTE_CHARS = 6  # 공백 제외
CitationStatus = Literal["VERIFIED", "AMBIGUOUS", "REJECTED"]

_EQUIV = {"‹": "<", "›": ">", "“": '"', "”": '"', "‘": "'", "’": "'", "–": "-", "—": "-", "。": ".", "，": ","}
_INVISIBLE = {"\u200b", "\u200c", "\u200d", "\u2060", "\ufeff", "\u00ad"}


@dataclass(frozen=True)
class CitationCheck:
    source_id: str
    quote: str
    status: CitationStatus
    reason: str | None
    source: ContextSource | None = None
    # 문서 버전 원문 기준 위치. VERIFIED일 때만 채운다
    start: int | None = None
    end: int | None = None


def compact_with_offsets(text: str) -> tuple[str, list[tuple[int, int]]]:
    """공백을 모두 뺀 비교용 문자열과 각 글자의 원문 구간. PDF 줄바꿈 위치가 달라도 같은 문장으로 본다."""
    out: list[str] = []
    offs: list[tuple[int, int]] = []
    i, n = 0, len(text)
    while i < n:
        j = i + 1
        while j < n and (unicodedata.combining(text[j]) or "\u1160" <= text[j] <= "\u11ff"):
            j += 1
        for ch in unicodedata.normalize("NFC", text[i:j]):
            if ch.isspace() or ch in _INVISIBLE:
                continue
            out.append(_EQUIV.get(ch, ch))
            offs.append((i, j))
        i = j
    return "".join(out), offs


def find_quote(source_text: str, quote: str) -> list[tuple[int, int]]:
    hay, offs = compact_with_offsets(source_text)
    needle, _ = compact_with_offsets(quote)
    if not needle:
        return []
    spans = []
    at = hay.find(needle)
    while at >= 0:
        spans.append((offs[at][0], offs[at + len(needle) - 1][1]))
        at = hay.find(needle, at + 1)
    return spans


def check_citation(source_id: str, quote: str, sources: dict[str, ContextSource]) -> CitationCheck:
    src = sources.get(source_id)
    if src is None:
        return CitationCheck(source_id, quote, "REJECTED", "SOURCE_NOT_IN_CONTEXT")
    if len(compact_with_offsets(quote)[0]) < MIN_QUOTE_CHARS:
        return CitationCheck(source_id, quote, "REJECTED", "QUOTE_TOO_SHORT", src)
    spans = find_quote(src.candidate.content, quote)
    if not spans:
        return CitationCheck(source_id, quote, "REJECTED", "QUOTE_NOT_FOUND", src)
    if len(spans) > 1:
        # 첫 위치를 임의로 고르지 않는다
        return CitationCheck(source_id, quote, "AMBIGUOUS", "QUOTE_LOCATION_AMBIGUOUS", src)
    s, e = spans[0]
    base = src.candidate.source_start
    # 사용자에게 보이는 인용문은 모델이 쓴 글자가 아니라 원문에서 다시 잘라 낸 글자다
    return CitationCheck(source_id, src.candidate.content[s:e], "VERIFIED", None, src, base + s, base + e)
