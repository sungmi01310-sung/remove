"""Markdown Parser. 제목 수준·코드 블록·목록을 원문 그대로 보존하고 섹션 경로만 추출한다.

HTML은 해석·실행하지 않고 일반 문자로 둔다. 링크 주소로 접속하지 않는다.
"""

from __future__ import annotations

import re

from app.rag.parsers.base import DocumentParser, ParsedDocument, ParserLimits, build_sections, check_text, decode_text
from app.rag.parsers.text import line_spans

_ATX = re.compile(r"^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$")
_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")


def markdown_headings(text: str) -> tuple[list[tuple[int, int, str]], bool]:
    """(제목 목록, 닫히지 않은 코드 블록 여부). 코드 블록 안의 '# …'은 제목이 아니다."""
    out: list[tuple[int, int, str]] = []
    fence: str | None = None
    for s, e in line_spans(text):
        line = text[s:e]
        f = _FENCE.match(line)
        if f:
            mark = f.group(1)
            if fence is None:
                fence = mark
            elif mark[0] == fence[0] and len(mark) >= len(fence):
                fence = None
            continue
        if fence is None and (m := _ATX.match(line)):
            out.append((s, len(m.group(1)), m.group(2).strip()))
    return out, fence is not None


class MarkdownParser(DocumentParser):
    source_format = "MARKDOWN"
    name = "remove-markdown"
    version = "1.0.0"

    def parse(self, data: bytes, limits: ParserLimits) -> ParsedDocument:
        text = decode_text(data)
        check_text(text, limits)
        heads, unclosed = markdown_headings(text)
        doc = ParsedDocument(self.source_format, self.name, self.version, text, [], build_sections(heads, len(text)))
        if unclosed:
            doc.warnings.append("UNCLOSED_CODE_BLOCK")
        return doc
