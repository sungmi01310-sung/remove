"""치료 일지 사실 추출 방식 비교(DEV에서 고르고 새 test로 한 번 확인).

A  현재 Prompt(tn-extract-v1)
B  다시 쓴 Prompt(종류를 먼저 정하고 빈칸은 비워 둔다)
D  화자별로 나눠 두 번 호출(화자마다 고를 수 있는 종류를 스키마로 제한)
E  LLM은 문장 번호·종류·짧은 서술만 내고, 근거·좌우·부정·점수·부위는 서버 규칙이 원문에서 채움
접미사
+C 부위 칸이 근거에 없으면 칸만 비움(문서 138의 B 방식)
+F 치료사의 지시·일정 문장을 규칙으로 찾아, 빠졌으면 원문 그대로 '확인 필요'로 추가
검증 규칙(근거, 좌우, 부정, 숫자)은 어느 방식에서도 느슨하게 하지 않는다.
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from string import Template
from typing import Any

from app.llm.extraction import LlmExtraction, extraction_json_schema
from app.llm.pipeline import _merge
from app.llm.prompts import PromptTemplate, get_prompt, render_messages, render_transcript
from app.llm.providers import GenerationConfig, LlmProvider
from app.llm.soap import SECTION_OF
from app.llm.validation import (
    BILATERAL_RE,
    INSTRUCTION_RE,
    LEFT_RE,
    NEGATION_RE,
    PLAN_CATEGORIES,
    RIGHT_RE,
    SCALE_RE,
    THERAPIST_CATEGORIES,
    FactVerdict,
    detect_contradictions,
    has_past_tense,
    injection_flags,
    normalize_for_match,
    validate_fact,
)
from app.schemas.therapy_note import NoteSegmentIn

HERE = Path(__file__).with_name("prompts")
LLM_VARIANTS = ("A", "B", "D", "E")


def prompt(name: str) -> PromptTemplate:
    if name == "A":
        return get_prompt("tn-extract-v1")
    f = HERE / {"B": "b_structured.txt", "D": "d_split.txt", "E": "e_compact.txt"}[name]
    return PromptTemplate(f"exp-{name}", f"exp-{name}", str(f), hashlib.sha256(f.read_bytes()).hexdigest())


def _enum_schema(cats: list[str]) -> dict[str, Any]:
    s = extraction_json_schema()
    s["$defs"]["LlmFactCandidate"]["properties"]["category"] = {"type": "string", "enum": cats}
    return s


_THERAPIST = [*sorted(THERAPIST_CATEGORIES), "EXERCISE_PERFORMED"]
_PATIENT = [c for c in SECTION_OF if c not in THERAPIST_CATEGORIES]
E_SCHEMA = {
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
D_TURNS = {
    "THERAPIST": (
        _THERAPIST,
        "[THERAPIST] 문장에서만 뽑으세요. 앞으로 하라는 말은 THERAPIST_INSTRUCTION, 다음 만남은 FOLLOW_UP, 이미 한 운동은 "
        "EXERCISE_PERFORMED, 본 모습이나 변화는 THERAPIST_OBSERVATION, 잰 숫자는 MEASUREMENT_STATED, "
        "치료사의 평가는 THERAPIST_ASSESSMENT_STATED입니다.",
    ),
    "PATIENT": (
        _PATIENT,
        "[PATIENT] 문장에서만 뽑으세요. 아픔은 PAIN, 다른 느낌이나 변화는 SYMPTOM, 하기 힘든 일은 FUNCTIONAL_LIMITATION, "
        "집에서 한 운동은 HOME_EXERCISE_ADHERENCE, 생활은 DAILY_ACTIVITY, 바라는 것은 PATIENT_GOAL, "
        "말한 약은 MEDICATION_MENTIONED입니다.",
    ),
    "UNKNOWN": (list(SECTION_OF), "화자가 UNKNOWN이나 OTHER인 문장에서만 뽑으세요."),
}


def calls(name: str, segs: list[NoteSegmentIn]) -> list[tuple[list[dict[str, str]], dict[str, Any]]]:
    t = prompt(name)
    if name == "D":
        system, user = t.split()
        body = Template(user).substitute(transcript=render_transcript(segs))
        have = {"UNKNOWN" if s.speaker_label not in ("THERAPIST", "PATIENT") else s.speaker_label for s in segs}
        return [
            (
                [{"role": "system", "content": system}, {"role": "user", "content": f"{body}\n\n{D_TURNS[k][1]}"}],
                _enum_schema(D_TURNS[k][0]),
            )
            for k in D_TURNS
            if k in have
        ]
    system, user = render_messages(t, segs)
    msgs = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    return [(msgs, E_SCHEMA if name == "E" else extraction_json_schema())]


def run(name: str, segs: list[NoteSegmentIn], provider: LlmProvider, cfg: GenerationConfig) -> dict[str, Any]:
    out = []
    for msgs, schema in calls(name, segs):
        r = provider.generate_json(msgs, schema, cfg)
        out.append(
            {
                "text": r.text,
                "ms": r.duration_ms,
                "promptTokens": r.prompt_tokens,
                "completionTokens": r.completion_tokens,
                "doneReason": r.done_reason,
            }
        )
    return {"responses": out}


_BODY = re.compile(
    r"어깨|무릎|팔꿈치|손목|발목|허리|목|엉덩이|고관절|골반|종아리|허벅지|손가락|발가락|등|팔|다리|손|발"
)
_SCORE = re.compile(r"(?<![\d.])(10|[0-9])\s?점")


def fill_attributes(category: str, statement: str, seg: NoteSegmentIn) -> dict[str, Any]:
    """E: 좌우·부정·점수·부위를 원문 문장에서 규칙으로 채운다. 부정은 서술에 남아 있을 때만 true(사라지면 검증이 버린다)."""
    t = seg.text
    both = BILATERAL_RE.search(t) or (LEFT_RE.search(t) and RIGHT_RE.search(t))
    lat = "BILATERAL" if both else "LEFT" if LEFT_RE.search(t) else "RIGHT" if RIGHT_RE.search(t) else "NOT_STATED"
    score = _SCORE.search(SCALE_RE.sub(" ", t)) if category == "PAIN" else None
    body = _BODY.search(statement)
    return {
        "category": category,
        "statement": statement,
        "bodyPart": body.group(0) if body and body.group(0) in t else None,
        "laterality": lat,
        "negated": bool(NEGATION_RE.search(statement)),
        "painScore": int(score.group(1)) if score else None,
        "speaker": seg.speaker_label if seg.speaker_label in ("PATIENT", "THERAPIST") else "UNKNOWN",
        "evidence": [{"segmentIndex": seg.segment_index, "quote": t[:500]}],
    }


def parse(name: str, raw: dict[str, Any], segs: list[NoteSegmentIn]) -> list[Any] | None:
    """LLM 출력 → 사실 후보. 스키마를 통과하지 못하면 None(실패로 센다)."""
    by = {s.segment_index: s for s in segs}
    cands: list[Any] = []
    for r in raw["responses"]:
        try:
            if name == "E":
                facts = [
                    fill_attributes(f["c"], f["t"], by[f["s"]]) for f in json.loads(r["text"])["facts"] if f["s"] in by
                ]
                cands += LlmExtraction.model_validate({"facts": facts}).facts
            else:
                cands += LlmExtraction.model_validate_json(r["text"]).facts
        except (ValueError, KeyError, TypeError):
            return None
    return cands


# F: 지시·일정 표현. DEV(v1~v3)에 실제로 나온 표현만 넣었다. v4를 쓴 사람과 규칙을 쓴 사람이 같으므로,
# DEV에 근거가 없는 표현(예: "~는 게 좋겠습니다")은 떠올랐더라도 넣지 않았다.
PLAN_RE = re.compile(r"시고요|쉬셔도")
FOLLOW_RE = re.compile(
    r"(?:다음\s?(?:주|시간|번|진료|치료)|[월화수목금토일]요일).{0,20}(?:뵐|뵙|봬요|오세요|오시|확인할)"
)
QUESTION_RE = re.compile(r"\?\s*$|(?:나요|까요|세요\?)")
POLITE_RE = re.compile(r"안녕|(?:천천히\s)?(?:앉으|누우|들어오)세요|드릴까요|조심히\s?가")


def rule_plan(seg: NoteSegmentIn) -> str | None:
    t = seg.text.strip()
    if seg.speaker_label == "PATIENT" or QUESTION_RE.search(t) or POLITE_RE.search(t):
        return None
    if FOLLOW_RE.search(t) and not has_past_tense(t):
        return "FOLLOW_UP"
    if INSTRUCTION_RE.search(t) or PLAN_RE.search(t):
        return "THERAPIST_INSTRUCTION"
    return None


def add_rule_plans(kept: list[FactVerdict], segs: list[NoteSegmentIn], injected: set[int]) -> list[FactVerdict]:
    from app.llm.extraction import LlmFactCandidate

    covered = {e.segmentIndex for v in kept if v.candidate.category in PLAN_CATEGORIES for e in v.evidence}
    out = [v for v in kept if "INSTRUCTION_CATEGORY_MISMATCH" not in v.review_flags]
    for s in segs:
        cat = rule_plan(s)
        if cat is None or s.segment_index in covered or s.segment_index in injected:
            continue
        cand = LlmFactCandidate.model_validate(fill_attributes(cat, s.text[:300], s))
        v = validate_fact(cand, {s.segment_index: s}, injected)
        if not v.rejected:
            v.review_flags.append("RULE_DETECTED_PLAN")
            out.append(v)
    return out


def drop_body_part(cand: Any, by: dict[int, NoteSegmentIn], injected: set[int]) -> FactVerdict:
    v = validate_fact(cand, by, injected)
    if v.reject_reasons != ["BODY_PART_NOT_IN_EVIDENCE"]:
        return v
    if normalize_for_match(cand.bodyPart)[:2] in normalize_for_match(cand.statement):
        return v
    fixed = validate_fact(cand.model_copy(update={"bodyPart": None}), by, injected)
    if not fixed.rejected:
        fixed.review_flags.append("BODY_PART_REMOVED")
    return fixed


def postprocess(cands: list[Any], segs: list[NoteSegmentIn], null_body: bool, rules: bool) -> tuple[list, list]:
    by = {s.segment_index: s for s in segs}
    injected = {int(f["segmentIndex"]) for f in injection_flags(segs)}  # type: ignore[call-overload]
    vs = [(drop_body_part if null_body else validate_fact)(c, by, injected) for c in cands]
    kept = _merge([v for v in vs if not v.rejected])
    if rules:
        kept = add_rule_plans(kept, segs, injected)
    detect_contradictions(kept)
    return kept, [v for v in vs if v.rejected]
