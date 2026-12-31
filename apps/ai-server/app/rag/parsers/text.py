"""TXT Parser. 번호 제목("1. 개요", "제2장 …")만 제목 후보로 본다."""

from __future__ import annotations

import re

from app.rag.parsers.base import DocumentParser, ParsedDocument, ParserLimits, build_sections, check_text, decode_text

# 번호 제목: "1. 개요" "2.1 촬영 거리" "제3장 점검". 문장처럼 끝나는 줄(다./요./까?)은 번호 목록으로 보고 제외한다
NUMBERED_HEADING = re.compile(
    r"^(?:제\s?(?P<ko>\d{1,2})\s?(?P<unit>[장절조])|(?P<num>\d{1,2}(?:\.\d{1,2}){0,3})\.?)\s+(?P<title>\S.{0,48})$"
)
_SENTENCE_END = re.compile(r"(?:[다요까죠음함됨임]\s?[.?!]|[.?!:;,])$")
_KO_LEVEL = {"장": 1, "절": 2, "조": 3}


def numbered_heading(line: str) -> tuple[int, str] | None:
    s = line.strip()
    m = NUMBERED_HEADING.match(s)
    if not m or _SENTENCE_END.search(s):
        return None
    level = _KO_LEVEL[m["unit"]] if m["unit"] else m["num"].count(".") + 1
    return level, s


def line_spans(text: str) -> list[tuple[int, int]]:
    """줄 구간(줄바꿈 문자 제외). \\r\\n·\\r·\\n 모두 줄 끝으로 본다."""
    out, pos = [], 0
    for m in re.finditer(r"\r\n|\r|\n", text):
        out.append((pos, m.start()))
        pos = m.end()
    out.append((pos, len(text)))
    return out


def numbered_headings(text: str) -> list[tuple[int, int, str]]:
    found = []
    for s, e in line_spans(text):
        h = numbered_heading(text[s:e])
        if h:
            found.append((s, h[0], h[1]))
    # 번호 목록("1. 사과")이 연속된 경우: 바로 다음 줄도 같은 수준의 번호 줄이면 목록으로 보고 제목에서 뺀다
    starts = {s for s, _, _ in found}
    lines = [s for s, e in line_spans(text) if text[s:e].strip()]
    pos = {s: i for i, s in enumerate(lines)}
    level_at = {s: lv for s, lv, _ in found}

    def adjacent(s: int, step: int) -> bool:
        j = pos[s] + step
        return 0 <= j < len(lines) and lines[j] in starts and level_at[lines[j]] == level_at[s]

    return [(s, lv, t) for s, lv, t in found if not (adjacent(s, 1) or adjacent(s, -1))]


class PlainTextParser(DocumentParser):
    source_format = "TXT"
    name = "remove-text"
    version = "1.0.0"

    def parse(self, data: bytes, limits: ParserLimits) -> ParsedDocument:
        text = decode_text(data)
        check_text(text, limits)
        return ParsedDocument(
            self.source_format, self.name, self.version, text, [], build_sections(numbered_headings(text), len(text))
        )
