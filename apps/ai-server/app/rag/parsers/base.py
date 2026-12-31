"""문서 Parser 공통 계약.

`ParsedDocument.text`가 인용의 기준 원문이다. 페이지·섹션은 모두 이 문자열의 [start, end) 구간이므로
어떤 인용이든 (문서 버전, 원문 위치) → 페이지·섹션으로 되돌릴 수 있다.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from bisect import bisect_right
from dataclasses import asdict, dataclass, field
from typing import Any

from app.rag.errors import DocumentRejected


@dataclass(frozen=True)
class ParserLimits:
    max_pages: int = 200
    max_characters: int = 1_000_000


@dataclass(frozen=True)
class ParsedPage:
    page_number: int
    start: int
    end: int


@dataclass(frozen=True)
class ParsedSection:
    """제목 줄부터 다음 제목 직전까지. path는 상위 제목을 포함한 경로."""

    level: int
    title: str
    path: tuple[str, ...]
    start: int
    end: int


@dataclass
class ParsedDocument:
    source_format: str
    parser_name: str
    parser_version: str
    text: str
    pages: list[ParsedPage]
    sections: list[ParsedSection]
    warnings: list[str] = field(default_factory=list)

    def to_json(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_json(cls, d: dict[str, Any]) -> ParsedDocument:
        return cls(
            source_format=d["source_format"],
            parser_name=d["parser_name"],
            parser_version=d["parser_version"],
            text=d["text"],
            pages=[ParsedPage(**p) for p in d["pages"]],
            sections=[
                ParsedSection(s["level"], s["title"], tuple(s["path"]), s["start"], s["end"]) for s in d["sections"]
            ],
            warnings=list(d["warnings"]),
        )


class DocumentParser(ABC):
    source_format: str
    name: str
    version: str

    @abstractmethod
    def parse(self, data: bytes, limits: ParserLimits) -> ParsedDocument: ...


def decode_text(data: bytes) -> str:
    """UTF-8(BOM 허용)만 받는다. 다른 인코딩을 추측해 글자가 바뀐 문서를 만들지 않는다."""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise DocumentRejected("TEXT_ENCODING_INVALID") from exc
    if "\x00" in text:
        raise DocumentRejected("TEXT_ENCODING_INVALID")
    return text


def check_text(text: str, limits: ParserLimits) -> None:
    if not text.strip():
        raise DocumentRejected("DOCUMENT_EMPTY")
    if len(text) > limits.max_characters:
        raise DocumentRejected("DOCUMENT_TOO_LONG")


def build_sections(headings: list[tuple[int, int, str]], length: int) -> list[ParsedSection]:
    """[(시작 위치, 수준, 제목)] → 겹치지 않는 섹션 목록. 첫 제목 앞의 본문은 path가 빈 섹션이 된다."""
    out: list[ParsedSection] = []
    if not headings or headings[0][0] > 0:
        out.append(ParsedSection(0, "", (), 0, headings[0][0] if headings else length))
    stack: list[tuple[int, str]] = []
    for i, (start, level, title) in enumerate(headings):
        while stack and stack[-1][0] >= level:
            stack.pop()
        stack.append((level, title))
        end = headings[i + 1][0] if i + 1 < len(headings) else length
        out.append(ParsedSection(level, title, tuple(t for _, t in stack), start, end))
    return [s for s in out if s.end > s.start]


def pages_for_span(pages: list[ParsedPage], start: int, end: int) -> tuple[int, int] | None:
    """원문 구간이 걸친 (시작 페이지, 끝 페이지). 페이지 개념이 없는 형식은 None."""
    if not pages:
        return None
    starts = [p.start for p in pages]
    first = pages[max(0, bisect_right(starts, start) - 1)]
    last = pages[max(0, bisect_right(starts, max(start, end - 1)) - 1)]
    return first.page_number, last.page_number
