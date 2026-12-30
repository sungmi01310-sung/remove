"""Token 예산 계산과 세그먼트 단위 Chunk 분할.

- 추정치: ceil(UTF-8 bytes / 2). 한국어 1글자(3 bytes)를 약 1.5 Token으로 보수적으로 잡는다.
  실제 Token 수는 Provider가 보고한 prompt_eval_count만 기록하고, 이 추정치는 '추정'으로 표시한다.
- 세그먼트는 쪼개지 않는다. Chunk 수가 상한을 넘거나 한 세그먼트가 예산을 넘으면 실패시킨다
  (입력 끝부분을 조용히 잘라내지 않음 — NOTE_INPUT_TOO_LONG).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from app.llm.errors import LlmInputInvalid
from app.llm.prompts import sanitize_segment_text
from app.schemas.therapy_note import NoteSegmentIn

LINE_OVERHEAD_TOKENS = 8  # "[S123][PATIENT] " 등 줄 머리


def estimate_tokens(text: str) -> int:
    return math.ceil(len(text.encode("utf-8")) / 2)


def segment_tokens(seg: NoteSegmentIn) -> int:
    return estimate_tokens(sanitize_segment_text(seg.text)) + LINE_OVERHEAD_TOKENS


@dataclass(frozen=True)
class Budget:
    num_ctx: int
    max_output_tokens: int
    prompt_overhead_tokens: int
    safety_margin_tokens: int = 256

    @property
    def transcript_tokens(self) -> int:
        return self.num_ctx - self.max_output_tokens - self.prompt_overhead_tokens - self.safety_margin_tokens


def chunk_segments(segments: list[NoteSegmentIn], budget: Budget, max_chunks: int) -> list[list[NoteSegmentIn]]:
    limit = budget.transcript_tokens
    if limit <= 0:
        raise LlmInputInvalid("NOTE_BUDGET_MISCONFIGURED")
    usable = [s for s in segments if s.text.strip()]
    if not usable:
        raise LlmInputInvalid("NOTE_INPUT_EMPTY")
    chunks: list[list[NoteSegmentIn]] = []
    cur: list[NoteSegmentIn] = []
    used = 0
    for seg in usable:
        t = segment_tokens(seg)
        if t > limit:
            raise LlmInputInvalid("NOTE_SEGMENT_TOO_LONG")
        if cur and used + t > limit:
            chunks.append(cur)
            cur, used = [], 0
        cur.append(seg)
        used += t
    if cur:
        chunks.append(cur)
    if len(chunks) > max_chunks:
        raise LlmInputInvalid("NOTE_INPUT_TOO_LONG")
    return chunks
