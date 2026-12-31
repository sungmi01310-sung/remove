"""Context Builder: 순위 순서대로 중복을 빼고 토큰 예산 안에서 출처 ID를 붙인다.

예산을 넘는 Chunk는 자르지 않고 통째로 제외하며 사유를 남긴다(인용 위치가 깨지지 않게).
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from app.llm.budget import estimate_tokens
from app.llm.prompts import sanitize_segment_text
from app.rag.retrieval.ranking import Candidate, RankedCandidate

MAX_OVERLAP_RATIO = 0.5


@dataclass(frozen=True)
class ContextSource:
    source_id: str
    ranked: RankedCandidate
    rendered: str
    tokens: int

    @property
    def candidate(self) -> Candidate:
        return self.ranked.candidate


@dataclass(frozen=True)
class ExcludedCandidate:
    chunk_id: str
    reason: str


@dataclass(frozen=True)
class BuiltContext:
    sources: list[ContextSource]
    excluded: list[ExcludedCandidate]
    tokens: int
    budget: int

    @property
    def text(self) -> str:
        return "\n\n".join(s.rendered for s in self.sources)


def _overlaps(a: Candidate, b: Candidate) -> bool:
    if a.document_version_id != b.document_version_id:
        return False
    common = min(a.source_end, b.source_end) - max(a.source_start, b.source_start)
    return common > MAX_OVERLAP_RATIO * min(a.source_end - a.source_start, b.source_end - b.source_start)


def _digest(c: Candidate) -> str:
    return hashlib.sha256("".join(c.content.split()).encode()).hexdigest()


def render_source(source_id: str, c: Candidate) -> str:
    """원문 줄바꿈은 유지하고 제어 문자·구분자('<','>')만 바꾼다."""
    body = "\n".join(sanitize_segment_text(line) for line in c.content.splitlines() if line.strip())
    page = f"{c.page_start}" if c.page_start == c.page_end else f"{c.page_start}-{c.page_end}"
    head = [f"SOURCE_ID: {source_id}", f"TITLE: {sanitize_segment_text(c.title)}"]
    if c.section_path:
        head.append(f"SECTION: {sanitize_segment_text(' > '.join(c.section_path))}")
    if c.page_start is not None:
        head.append(f"PAGE: {page}")
    return "\n".join([*head, "CONTENT:", body])


def build_context(
    ranked: Sequence[RankedCandidate],
    budget_tokens: int,
    max_sources: int,
    count_tokens: Callable[[str], int] = estimate_tokens,
) -> BuiltContext:
    sources: list[ContextSource] = []
    excluded: list[ExcludedCandidate] = []
    seen: set[str] = set()
    used = 0
    for r in ranked:
        c = r.candidate
        h = _digest(c)
        if h in seen:
            excluded.append(ExcludedCandidate(c.chunk_id, "DUPLICATE_CONTENT"))
            continue
        if any(_overlaps(c, s.candidate) for s in sources):
            excluded.append(ExcludedCandidate(c.chunk_id, "OVERLAPPING_CHUNK"))
            continue
        if len(sources) >= max_sources:
            excluded.append(ExcludedCandidate(c.chunk_id, "SOURCE_LIMIT"))
            continue
        sid = f"S{len(sources) + 1}"
        rendered = render_source(sid, c)
        t = count_tokens(rendered) + 2
        if used + t > budget_tokens:
            excluded.append(ExcludedCandidate(c.chunk_id, "TOKEN_BUDGET"))
            continue
        seen.add(h)
        used += t
        sources.append(ContextSource(sid, r, rendered, t))
    return BuiltContext(sources, excluded, used, budget_tokens)
