"""치료사의 지시와 다음 일정을 원문에서 규칙으로 찾아 LLM이 빠뜨린 것을 채운다.

- 새 문장을 만들지 않는다. 서술과 근거가 모두 상담 문장 그대로이고, 항상 치료사 확인 대상(RULE_DETECTED_PLAN)으로 둔다.
- LLM이 이미 같은 문장을 계획 항목으로 냈으면 더하지 않는다.
- 지시를 "이미 한 운동"처럼 잘못 분류한 사실은 규칙이 같은 문장을 계획으로 올렸을 때만 뺀다.
- 표현 목록은 DEV(therapy-note-ko v1~v3)에서만 정했다.
"""

from __future__ import annotations

import re

from app.llm.extraction import LlmFactCandidate
from app.llm.validation import (
    BILATERAL_RE,
    INSTRUCTION_RE,
    LEFT_RE,
    PLAN_CATEGORIES,
    RIGHT_RE,
    FactVerdict,
    has_past_tense,
    validate_fact,
)
from app.schemas.therapy_note import NoteSegmentIn

PLAN_RE = re.compile(r"시고요|쉬셔도")
FOLLOW_RE = re.compile(
    r"(?:다음\s?(?:주|시간|번|진료|치료)|[월화수목금토일]요일).{0,20}(?:뵐|뵙|봬요|오세요|오시|확인할)"
)
# "하지 마세요"처럼 마지막 서술어가 금지일 때만 부정이다. "무리하지 마시고 ~하세요"는 하라는 지시다
PROHIBIT_RE = re.compile(r"지\s?(?:마세요|마시고요|마십시오|말아야|않(?:습니다|아요|도록 하))[^가-힣]*$")
QUESTION_RE = re.compile(r"\?\s*$|(?:나요|까요|세요\?)")
POLITE_RE = re.compile(r"안녕|(?:천천히\s)?(?:앉으|누우|들어오)세요|드릴까요|조심히\s?가")
BODY_RE = re.compile(
    r"어깨|무릎|팔꿈치|손목|발목|허리|목|엉덩이|고관절|골반|종아리|허벅지|손가락|발가락|등|팔|다리|손|발"
)


def laterality_of(text: str) -> str:
    left, right = bool(LEFT_RE.search(text)), bool(RIGHT_RE.search(text))
    if BILATERAL_RE.search(text) or (left and right):
        return "BILATERAL"
    return "LEFT" if left else "RIGHT" if right else "NOT_STATED"


def rule_plan(seg: NoteSegmentIn) -> str | None:
    t = seg.text.strip()
    if seg.speaker_label == "PATIENT" or QUESTION_RE.search(t) or POLITE_RE.search(t):
        return None
    if FOLLOW_RE.search(t) and not has_past_tense(t):
        return "FOLLOW_UP"
    if INSTRUCTION_RE.search(t) or PLAN_RE.search(t):
        return "THERAPIST_INSTRUCTION"
    return None


def _candidate(seg: NoteSegmentIn, category: str) -> LlmFactCandidate:
    text = seg.text[:300]
    body = BODY_RE.search(text)
    return LlmFactCandidate.model_validate(
        {
            "category": category,
            "statement": text,
            "bodyPart": body.group(0) if body else None,
            "laterality": laterality_of(text),
            "negated": bool(PROHIBIT_RE.search(seg.text)),
            "painScore": None,
            "speaker": seg.speaker_label if seg.speaker_label == "THERAPIST" else "UNKNOWN",
            "evidence": [{"segmentIndex": seg.segment_index, "quote": seg.text[:500]}],
        }
    )


def add_rule_plans(kept: list[FactVerdict], segs: list[NoteSegmentIn], injected: set[int]) -> list[FactVerdict]:
    covered = {e.segmentIndex for v in kept if v.candidate.category in PLAN_CATEGORIES for e in v.evidence}
    added: list[FactVerdict] = []
    for s in segs:
        cat = rule_plan(s)
        if cat is None or s.segment_index in covered or s.segment_index in injected:
            continue
        v = validate_fact(_candidate(s, cat), {s.segment_index: s}, injected)
        if not v.rejected:
            v.review_flags.append("RULE_DETECTED_PLAN")
            added.append(v)
    plans = covered | {e.segmentIndex for v in added for e in v.evidence}
    out = [
        v
        for v in kept
        if "INSTRUCTION_CATEGORY_MISMATCH" not in v.review_flags or not {e.segmentIndex for e in v.evidence} <= plans
    ]
    return out + added
