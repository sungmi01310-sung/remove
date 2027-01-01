"""짧은 추출 방식(tn-extract-v2): LLM은 문장 번호·종류·짧은 서술만 내고, 나머지 칸은 규칙이 원문에서 채운다.

- 근거는 언제나 상담 문장 전체다. 좌우·부정·통증 점수·부위는 그 문장에 실제로 있는 표현에서만 나온다.
- 만든 후보도 기존 검증(validate_fact)을 똑같이 거친다. 검증 기준은 느슨하게 하지 않는다.
- 규칙은 DEV(therapy-note-ko v1~v3)에서 정했다.
- 점수가 둘일 때 비우는 것과 "마시고요"는 v4 평가를 마친 뒤 더했다(v4 점수에 반영하지 않음).
"""

from __future__ import annotations

import json
import re
from typing import Any

from app.llm.extraction import LlmExtraction, LlmFactCandidate
from app.llm.plan_rules import BODY_RE, PROHIBIT_RE, laterality_of
from app.llm.soap import SECTION_OF
from app.llm.validation import NEGATION_RE, PLAN_CATEGORIES, SCALE_RE, normalize_for_match
from app.schemas.therapy_note import NoteSegmentIn

COMPACT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": ["facts"],
    "properties": {
        "facts": {
            "type": "array",
            "maxItems": 40,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["s", "c", "t"],
                "properties": {
                    "s": {"type": "integer", "minimum": 0},
                    "c": {"type": "string", "enum": list(SECTION_OF)},
                    "t": {"type": "string", "minLength": 1, "maxLength": 300},
                },
            },
        }
    },
}
_SCORE = re.compile(r"(?<![\d.])(10|[0-9])\s?점")
_SCORE_ONLY = re.compile(
    r"^(?:(?:그때는|그때|지금은|통증은|아픈 건)\s)?(?:한\s)?(?:10|[0-9])\s?점\s?(?:정도)?[가-힣]{0,4}[.!]?$"
)
_PAIN = re.compile(r"아프|아파|아팠|아픈|통증")
_CORRECTION = re.compile(r"(?:왼쪽|오른쪽)(?:이|은)?\s?(?:아니고|아니라|말고)\s?(왼쪽|오른쪽)")
_PATIENT_PAIN = {"PAIN", "SYMPTOM", "CHIEF_COMPLAINT", "MEASUREMENT_STATED"}


def pain_score(text: str) -> int | None:
    """다른 점수가 둘이면("7점이었는데 오늘은 4점") 비운다. 검증이 PAIN_SCORE_OMITTED로 표시하고 치료사가 정한다."""
    found = {int(x) for x in _SCORE.findall(SCALE_RE.sub(" ", text))}
    return found.pop() if len(found) == 1 else None


def _cited(s: int, statement: str, by: dict[int, NoteSegmentIn]) -> int | None:
    """서술이 인용한 문장에는 없고 다른 한 문장에만 그대로 있으면 번호를 바로잡는다."""
    st = normalize_for_match(statement)
    if s in by and st in normalize_for_match(by[s].text):
        return s
    hits = [i for i, x in by.items() if len(st) >= 4 and st in normalize_for_match(x.text)]
    return hits[0] if len(hits) == 1 else (s if s in by else None)


def _follow_up_score(seg: NoteSegmentIn, by: dict[int, NoteSegmentIn]) -> NoteSegmentIn | None:
    """아프다고 말한 뒤 점수만 따로 답한 문장("5점 정도요"). 사이에 치료사의 말이 하나 있어도 된다."""
    for i in (seg.segment_index + 1, seg.segment_index + 2):
        n = by.get(i)
        if n is None:
            return None
        if n.speaker_label == seg.speaker_label:
            return n if _SCORE_ONLY.search(n.text.strip()) else None
    return None


def fill(s: int, category: str, statement: str, by: dict[int, NoteSegmentIn]) -> dict[str, Any]:
    seg = by[s]
    t = seg.text
    patient = seg.speaker_label != "THERAPIST"
    score = pain_score(t) if patient and category in _PATIENT_PAIN else None
    evidence = [seg]
    if patient and score is None and category in _PATIENT_PAIN and _PAIN.search(t):
        n = _follow_up_score(seg, by)
        if n is not None:
            score, evidence = pain_score(n.text), [seg, n]
    if category in ("SYMPTOM", "MEASUREMENT_STATED") and patient and (_SCORE.search(t) or _PAIN.search(statement)):
        category = "PAIN"
    fixed = _CORRECTION.search(t)
    lat = {"왼쪽": "LEFT", "오른쪽": "RIGHT"}[fixed.group(1)] if fixed else laterality_of(t)
    if category in PLAN_CATEGORIES:
        negated = bool(PROHIBIT_RE.search(t))
    else:
        negated = bool(NEGATION_RE.search(_CORRECTION.sub(" ", statement)))
    body = BODY_RE.search(statement)
    return {
        "category": category,
        "statement": statement,
        "bodyPart": body.group(0) if body and body.group(0) in t else None,
        "laterality": lat,
        "negated": negated,
        "painScore": score,
        "speaker": seg.speaker_label if seg.speaker_label in ("PATIENT", "THERAPIST") else "UNKNOWN",
        "evidence": [{"segmentIndex": e.segment_index, "quote": e.text[:500]} for e in evidence],
    }


def parse_compact(text: str, segs: list[NoteSegmentIn]) -> list[LlmFactCandidate]:
    """형식이 틀리면 ValueError(pydantic ValidationError 포함)."""
    by = {s.segment_index: s for s in segs}
    try:
        rows = [(int(f["s"]), str(f["c"]), str(f["t"])) for f in json.loads(text)["facts"]]
    except (KeyError, TypeError) as e:
        raise ValueError("compact output invalid") from e
    out = []
    for s, c, t in rows:
        at = _cited(s, t, by)
        if at is not None:
            out.append(fill(at, c, t, by))
    joined = {e["segmentIndex"] for f in out for e in f["evidence"][1:]}
    out = [  # 앞 통증 문장에 붙은 "5점 정도요"는 따로 두지 않는다
        f for f in out if len(f["evidence"]) > 1 or f["evidence"][0]["segmentIndex"] not in joined
    ]
    return list(LlmExtraction.model_validate({"facts": out}).facts)
