"""문서 청킹. 세 전략(고정 토큰·문단·섹션 구조)을 같은 인터페이스로 제공한다.

- 토큰 수는 임베딩 모델의 실제 Tokenizer로 센다(글자 수 추정 아님).
- 모든 Chunk는 원문 [source_start, source_end) 연속 구간이다. content == source_text[source_start:source_end].
- 모델 최대 길이를 넘는 설정은 조용히 줄이지 않고 CHUNK_CONFIG_EXCEEDS_MODEL로 거부한다.
"""

from __future__ import annotations

import hashlib
import json
import re
from bisect import bisect_left
from dataclasses import asdict, dataclass
from typing import Literal, Protocol

from app.rag.errors import DocumentRejected, RagInputInvalid
from app.rag.normalization import NormalizedText
from app.rag.parsers.base import ParsedDocument, pages_for_span

CHUNKER_VERSION = "1.0.0"
MAX_CHUNKS = 5000
HEADER_TOKEN_BUDGET = 64
SAFETY_TOKENS = 8

ChunkStrategy = Literal["FIXED_TOKEN", "PARAGRAPH", "SECTION"]


class TokenOffsets(Protocol):
    def offsets(self, text: str) -> list[tuple[int, int]]: ...


@dataclass(frozen=True)
class ChunkConfig:
    strategy: ChunkStrategy
    size: int
    overlap: int

    def __post_init__(self) -> None:
        if self.size < 32 or not 0 <= self.overlap < self.size / 2:
            raise RagInputInvalid("CHUNK_CONFIG_INVALID")

    def config_hash(self, tokenizer_id: str) -> str:
        body = asdict(self) | {"chunker": CHUNKER_VERSION, "tokenizer": tokenizer_id}
        return hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()


@dataclass(frozen=True)
class Chunk:
    index: int
    content: str
    search_text: str
    source_start: int
    source_end: int
    page_start: int | None
    page_end: int | None
    section_path: tuple[str, ...]
    token_count: int
    content_hash: str


_BOUNDARY = re.compile(r"(?<=[.?!])(?<!\d\.)[ ]+|\n+")
_LINE_START = re.compile(r"\s*(?:[-*•·▪◦]\s|\d{1,2}[.)]\s|[①-⑳]|\||#{1,6}\s|제\s?\d{1,2}\s?[장절조])")
_LINE_END = re.compile(r"[.?!:;|]\s*$")


def split_units(text: str, start: int, end: int) -> list[tuple[int, int]]:
    """문장·목록·표 행 단위 구간. PDF 줄바꿈처럼 문장 중간에서 바뀐 줄은 끊지 않는다."""
    units: list[tuple[int, int]] = []
    s = start
    for m in _BOUNDARY.finditer(text, start, end):
        if m.group().startswith("\n") and "\n\n" not in m.group():
            prev = text[text.rfind("\n", start, m.start()) + 1 : m.start()] if m.start() > start else ""
            if not (_LINE_END.search(prev) or _LINE_START.match(text, m.end()) or _LINE_START.match(prev)):
                continue
        if m.start() > s:
            units.append((s, m.start()))
        s = m.end()
    if s < end:
        units.append((s, end))
    return [(a, b) for a, b in units if text[a:b].strip()]


class _TokenIndex:
    def __init__(self, offsets: list[tuple[int, int]]) -> None:
        self.offs = [(s, e) for s, e in offsets if e > s]
        self.starts = [s for s, _ in self.offs]

    def count(self, s: int, e: int) -> int:
        return bisect_left(self.starts, e) - bisect_left(self.starts, s)

    def windows(self, s: int, e: int, size: int, overlap: int) -> list[tuple[int, int]]:
        lo, hi = bisect_left(self.starts, s), bisect_left(self.starts, e)
        out = []
        i = lo
        while i < hi:
            j = min(i + size, hi)
            out.append((self.offs[i][0], self.offs[j - 1][1]))
            if j == hi:
                break
            i = j - overlap
        return out


def _pack(idx: _TokenIndex, units: list[tuple[int, int]], size: int, overlap: int) -> list[tuple[int, int]]:
    """단위를 size 이하로 묶는다. 겹침은 직전 Chunk의 마지막 단위들(합계 ≤ overlap 토큰)."""
    pieces: list[tuple[int, int]] = []
    for s, e in units:  # 한 단위가 한도를 넘으면 토큰 창으로 나눈다
        pieces += [(s, e)] if idx.count(s, e) <= size else idx.windows(s, e, size, 0)
    out: list[tuple[int, int]] = []
    i = 0
    while i < len(pieces):
        j = i + 1
        while j < len(pieces) and idx.count(pieces[i][0], pieces[j][1]) <= size:
            j += 1
        out.append((pieces[i][0], pieces[j - 1][1]))
        if j >= len(pieces):
            break
        k = j
        while k - 1 > i and idx.count(pieces[k - 1][0], pieces[j - 1][1]) <= overlap:
            k -= 1
        # 겹침을 포함하면 다음 단위가 들어가지 않는 경우 겹침을 줄인다(진행 보장)
        while k < j and idx.count(pieces[k][0], pieces[j][1]) > size:
            k += 1
        i = k
    return out


def _section_ranges(doc: ParsedDocument, norm: NormalizedText) -> list[tuple[int, int, tuple[str, ...]]]:
    """섹션의 정규화 구간. 본문이 없는 상위 제목은 다음 섹션 앞에 붙여 누락되지 않게 한다."""
    out: list[tuple[int, int, tuple[str, ...]]] = []
    carry: int | None = None
    for i, sec in enumerate(doc.sections):
        s = bisect_left(norm.offsets, sec.start)
        e = bisect_left(norm.offsets, sec.end)
        body = norm.text[s:e].strip()
        if not body:
            continue
        s = carry if carry is not None else s
        if sec.title and "\n" not in body and i + 1 < len(doc.sections):
            carry = s
            continue
        carry = None
        out.append((s, e, sec.path))
    if carry is not None:
        out.append((carry, len(norm.text), doc.sections[-1].path))
    return out


def _header(title: str, path: tuple[str, ...], tok: TokenOffsets) -> str:
    text = " > ".join([" ".join(title.split()), *(p for p in path if p)])
    offs = tok.offsets(text)
    return text if len(offs) <= HEADER_TOKEN_BUDGET else text[: offs[HEADER_TOKEN_BUDGET - 1][1]]


def chunk_document(
    doc: ParsedDocument,
    norm: NormalizedText,
    title: str,
    cfg: ChunkConfig,
    tok: TokenOffsets,
    max_input_tokens: int,
) -> list[Chunk]:
    if cfg.size > max_input_tokens:
        raise RagInputInvalid("CHUNK_CONFIG_EXCEEDS_MODEL")
    # 제목 머리글까지 합쳐 모델 한도를 넘지 않도록 본문 예산을 정한다(512 설정은 머리글만큼 줄어든다)
    size = min(cfg.size, max_input_tokens - HEADER_TOKEN_BUDGET - SAFETY_TOKENS)
    text = norm.text
    if not text:
        raise DocumentRejected("DOCUMENT_EMPTY")
    idx = _TokenIndex(tok.offsets(text))
    spans: list[tuple[int, int, tuple[str, ...]]] = []
    if cfg.strategy == "FIXED_TOKEN":
        spans = [(s, e, ()) for s, e in idx.windows(0, len(text), size, cfg.overlap)]
    elif cfg.strategy == "PARAGRAPH":
        spans = [(s, e, ()) for s, e in _pack(idx, split_units(text, 0, len(text)), size, cfg.overlap)]
    else:
        for s, e, path in _section_ranges(doc, norm):
            spans += [(a, b, path) for a, b in _pack(idx, split_units(text, s, e), size, cfg.overlap)]
    if len(spans) > MAX_CHUNKS:
        raise DocumentRejected("DOCUMENT_TOO_MANY_CHUNKS")

    chunks: list[Chunk] = []
    for s, e, path in spans:
        while e > s and text[e - 1].isspace():
            e -= 1
        while s < e and text[s].isspace():
            s += 1
        if s == e:
            continue
        src_s, src_e = norm.to_source(s, e)
        while src_e > src_s and doc.text[src_e - 1].isspace():
            src_e -= 1
        content = doc.text[src_s:src_e]
        pages = pages_for_span(doc.pages, src_s, src_e)
        search = f"{_header(title, path, tok)}\n{text[s:e]}"
        chunks.append(
            Chunk(
                index=len(chunks),
                content=content,
                search_text=search,
                source_start=src_s,
                source_end=src_e,
                page_start=pages[0] if pages else None,
                page_end=pages[1] if pages else None,
                section_path=path,
                token_count=idx.count(s, e),
                content_hash=hashlib.sha256(search.encode()).hexdigest(),
            )
        )
    if not chunks:
        raise DocumentRejected("DOCUMENT_EMPTY")
    return chunks
