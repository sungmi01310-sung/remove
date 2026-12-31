"""검색용 텍스트 정규화(원문 위치 추적 포함).

- 원문(text)은 바꾸지 않는다. 검색·임베딩에는 `normalized`, 인용에는 원문을 쓴다.
- `offsets[i]`는 normalized[i]가 시작된 원문 위치다. 정규화 구간 → 원문 구간을 항상 되돌릴 수 있다.
- 부정 표현·좌우·숫자·단위·버전·특수기호는 건드리지 않는다. NFKC는 "㎝→cm", "①→1"처럼 글자를 바꾸므로 쓰지 않고
  NFC(분해된 한글 자모 결합)만 적용한다.
- 여러 페이지에 반복되는 머리말·꼬리말은 첫 번째만 남기고 검색 텍스트에서 제외한다(원문에는 남는다).
"""

from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass

from app.rag.parsers.base import ParsedDocument, ParsedPage
from app.rag.parsers.text import line_spans

NORMALIZER_VERSION = "ko-nfc-1.0.0"

_INVISIBLE = {"\u200b", "\u200c", "\u200d", "\u2060", "\ufeff", "\u00ad"}
_DIGITS = re.compile(r"\d+")
_MIN_PAGES_FOR_REPEAT = 3
_REPEAT_RATIO = 0.6
_EDGE_LINES = 2


@dataclass(frozen=True)
class NormalizedText:
    text: str
    offsets: list[int]
    source_length: int
    dropped_spans: list[tuple[int, int]]

    def to_source(self, start: int, end: int) -> tuple[int, int]:
        """정규화 구간 [start, end) → 원문 구간. 끝은 다음 글자가 시작된 원문 위치를 넘지 않게 뒤 공백을 뺀다."""
        if not 0 <= start < end <= len(self.text):
            raise ValueError("invalid normalized span")
        s = self.offsets[start]
        e = self.offsets[end] if end < len(self.offsets) else self.source_length
        # 제외된 머리말 구간이 끝에 붙어 있으면 그 앞에서 자른다
        for ds, de in self.dropped_spans:
            if s < ds < e and de >= e:
                e = ds
        return s, e


def _joins_previous(ch: str) -> bool:
    return unicodedata.combining(ch) != 0 or "\u1160" <= ch <= "\u11ff"


def repeated_edge_lines(text: str, pages: list[ParsedPage]) -> list[tuple[int, int]]:
    """여러 페이지의 맨 위·아래 줄에 반복되는 문구(숫자만 다른 줄 포함). 첫 등장은 남기고 나머지 구간을 돌려준다."""
    if len(pages) < _MIN_PAGES_FOR_REPEAT:
        return []
    seen: dict[str, list[tuple[int, int, int]]] = defaultdict(list)
    for p in pages:
        lines = [
            (p.start + s, p.start + e)
            for s, e in line_spans(text[p.start : p.end])
            if text[p.start + s : p.start + e].strip()
        ]
        for s, e in dict.fromkeys(lines[:_EDGE_LINES] + lines[-_EDGE_LINES:]):
            seen[_DIGITS.sub("#", " ".join(text[s:e].split()))].append((p.page_number, s, e))
    drop: list[tuple[int, int]] = []
    for hits in seen.values():
        if len({n for n, _, _ in hits}) >= max(_MIN_PAGES_FOR_REPEAT, _REPEAT_RATIO * len(pages)):
            drop += [(s, e) for _, s, e in hits[1:]]
    return sorted(drop)


def normalize(doc: ParsedDocument) -> NormalizedText:
    src = doc.text
    dropped = repeated_edge_lines(src, doc.pages)
    out: list[str] = []
    offs: list[int] = []

    def emit(s: str, at: int) -> None:
        out.append(s)
        offs.append(at)

    n = len(src)
    i = 0
    d = 0
    newlines = 0  # 연속 줄바꿈 수
    space_at: int | None = None  # 아직 내보내지 않은 공백의 원문 위치
    while i < n:
        while d < len(dropped) and dropped[d][1] <= i:
            d += 1
        if d < len(dropped) and dropped[d][0] <= i < dropped[d][1]:
            i = dropped[d][1]
            continue
        ch = src[i]
        if ch in "\r\n\u2028\u2029\f\v":
            at = i
            i += 2 if ch == "\r" and i + 1 < n and src[i + 1] == "\n" else 1
            space_at = None
            newlines += 1
            if out and newlines <= 2:
                emit("\n", at)
            continue
        if ch in _INVISIBLE:
            i += 1
            continue
        if ch.isspace() or unicodedata.category(ch) == "Cc":
            if space_at is None:
                space_at = i
            i += 1
            continue
        if space_at is not None:
            if out:  # 줄 머리 들여쓰기(목록·코드 블록)도 공백 하나로 줄여 남긴다
                emit(" ", space_at)
            space_at = None
        newlines = 0
        j = i + 1
        while j < n and _joins_previous(src[j]):
            j += 1
        for c in unicodedata.normalize("NFC", src[i:j]):
            emit(c, i)
        i = j
    while out and out[-1].isspace():
        out.pop()
        offs.pop()
    return NormalizedText("".join(out), offs, n, dropped)
