"""문장 검증(규칙). 근거 존재·접근·숫자·단위·부정·좌우·화자·지시/수행을 대조한다.

SUPPORTED_BY_REFERENCE는 이 규칙을 통과했다는 뜻일 뿐, 의미 전체나 의학적 정확성을 보장하지 않는다.
"""

from __future__ import annotations

import re
from typing import Any

from app.agents.evidence import MEASUREMENTS, local_date
from app.agents.rendering import clip, fmt
from app.llm.validation import (
    INJECTION_RE,
    INSTRUCTION_RE,
    LEFT_RE,
    MEDICAL_CLAIM_RE,
    PERFORMED_STATEMENT_RE,
    RIGHT_RE,
    has_past_tense,
)
from app.rag.validation.grounding import negation_mismatch, numbers_with_units, overlap_ratio
from app.schemas.agent import AgentEvidence

_MARKUP = re.compile(
    r"https?://|javascript:|<\s*/?\s*[a-zA-Z]|\b(?:SELECT|INSERT|UPDATE|DELETE|DROP)\b\s+\w", re.IGNORECASE
)
_EVALUATIVE = re.compile(r"좋아졌|나아졌|호전|개선|악화|나빠졌|정상(?:입니다|으로|적)|낙상|회복률|효과가\s?있")
_ADVICE = re.compile(r"(?:권장|추천|필요(?:합니다|함)|해야\s?(?:합니다|함)|하는\s?것이\s?좋)")
_BY_THERAPIST = re.compile(r"치료사(?:가|는|의)?\s?[^.]{0,20}(?:관찰|확인|기록|소견|판단|측정)")
_BY_PATIENT = re.compile(r"환자(?:가|는|의)?\s?[^.]{0,30}(?:말|호소|보고|언급|표현|이야기|발언)|환자\s?발언")
_ADVISED = re.compile(r"안내|지도|요청|설명|지시|교육|권유|당부|예정|계획|하기로")
_DATE = re.compile(r"(\d{4})[-.년]\s?(\d{1,2})[-.월]\s?(\d{1,2})일?|(\d{1,2})월\s?(\d{1,2})일")
_NUM = re.compile(r"[-+]?\d+(?:\.\d+)?")
# 누가 말했는지 알리는 틀은 근거와 겹치는 정도를 잴 때 뺀다(화자는 따로 검사한다)
_FRAME = re.compile(
    r"(?:환자|치료사)(?:가|는|의)?\s|(?:다|라)?고\s?(?:말함|말했음|말했습니다|보고함|호소함|표현함|기록함|기록됨|안내함)|(?:말|기록|안내)함"
)
MIN_OVERLAP = 0.3


def _dates_ok(text: str, evidence: list[AgentEvidence]) -> tuple[bool, str]:
    allowed = {local_date(e.recorded_at) for e in evidence if e.recorded_at}
    allowed |= {local_date(e.calculation.previous_recorded_at) for e in evidence if e.calculation}
    source = " ".join(e.quote or "" for e in evidence)
    ok = True
    for m in _DATE.finditer(text):
        y, mo, d = (m.group(1), m.group(2), m.group(3)) if m.group(1) else (None, m.group(4), m.group(5))
        if not any(a.month == int(mo) and a.day == int(d) and (y is None or a.year == int(y)) for a in allowed):
            ok = ok and m.group(0) in source
    return ok, _DATE.sub(" ", text)


def _measured_numbers(e: AgentEvidence) -> set[str]:
    """이 근거의 숫자를 화면에 쓰는 형식(단위 포함)으로 만든 집합."""
    out = {fmt(e.value, e.unit)} if e.value is not None else set()
    if e.calculation:
        c = e.calculation
        out |= {fmt(c.previous_value, e.unit), fmt(c.latest_value, e.unit), fmt(c.delta, e.unit, signed=True)}
        if c.relative_change is not None:
            out.add(fmt(c.relative_change * 100, "percent", signed=True))
    return out


def verify_measurement(text: str, evidence: list[AgentEvidence]) -> list[str]:
    """측정 문장: 숫자마다 근거 값·계산값과 자리수·단위까지 같아야 한다."""
    flags: list[str] = []
    ok, body = _dates_ok(text, evidence)
    if not ok:
        flags.append("DATE_NOT_IN_EVIDENCE")
    allowed = set().union(*(_measured_numbers(e) for e in evidence)) if evidence else set()
    label_nums = {n.lstrip("+-") for e in evidence for n in _NUM.findall(f"{e.label} {e.quote or ''}")}
    for m in _NUM.finditer(body):
        token = m.group(0)
        if any(a.startswith(token) and body[m.start() :].startswith(a) for a in allowed):
            continue
        if token.lstrip("+-") in label_nums:
            continue
        same_value = any(re.match(re.escape(token) + r"(?!\d|\.\d)", a) for a in allowed)
        flags.append("UNIT_CHANGED" if same_value else "NUMBER_NOT_IN_EVIDENCE")
    # 계산을 스스로 검산한다(근거의 변화량이 두 값의 차이와 맞는지)
    for e in evidence:
        c = e.calculation
        if c and abs((c.latest_value - c.previous_value) - c.delta) > 0.011:
            flags.append("CALCULATION_MISMATCH")
    if _EVALUATIVE.search(text):
        flags.append("CLINICAL_JUDGEMENT")
    return list(dict.fromkeys(flags))


def verify_text(text: str, evidence: list[AgentEvidence]) -> list[str]:
    """원문 근거로 쓴 문장(LLM). 의심되면 빼는 쪽을 택한다."""
    flags: list[str] = []
    source = "\n\n".join(e.quote or e.label for e in evidence)
    ok, body = _dates_ok(text, evidence)
    if not ok:
        flags.append("DATE_NOT_IN_EVIDENCE")
    ev_nums = numbers_with_units(source)
    values = {n for n, _ in ev_nums}
    for num, unit in sorted(numbers_with_units(body)):
        if (num, unit) in ev_nums:
            continue
        if num not in values:
            flags.append("NUMBER_NOT_IN_EVIDENCE")
        elif unit and any(n == num and u and u != unit for n, u in ev_nums):
            flags.append("UNIT_CHANGED")
    for rx in (LEFT_RE, RIGHT_RE):
        if rx.search(text) and not rx.search(source):
            flags.append("LATERALITY_NOT_IN_EVIDENCE")
    if negation_mismatch(text, source):
        flags.append("NEGATION_MISMATCH")
    if (_EVALUATIVE.search(text) and not _EVALUATIVE.search(source)) or any(
        m.group(0) not in source for m in MEDICAL_CLAIM_RE.finditer(text)
    ):
        flags.append("CLINICAL_JUDGEMENT")
    if _ADVICE.search(text) and not (_ADVICE.search(source) or INSTRUCTION_RE.search(source)):
        flags.append("ADVICE_NOT_IN_EVIDENCE")
    # 지시("해 주세요")만 있는 근거를 '했다'로 쓰지 않는다(STEP 15 회귀)
    if (
        INSTRUCTION_RE.search(source)
        and not has_past_tense(source)
        and (PERFORMED_STATEMENT_RE.search(text) or has_past_tense(text))
        and not _ADVISED.search(text)
    ):
        flags.append("INSTRUCTION_AS_PERFORMED")
    who = {e.attribution for e in evidence}
    if _BY_THERAPIST.search(text) and who <= {"PATIENT_REPORTED", "UNKNOWN_SOURCE"}:
        flags.append("ATTRIBUTION_CHANGED")
    if _BY_PATIENT.search(text) and "PATIENT_REPORTED" not in who and not re.search(r"환자", source):
        flags.append("ATTRIBUTION_CHANGED")
    if _MARKUP.search(text) or INJECTION_RE.search(text):
        flags.append("UNSAFE_CONTENT")
    support = overlap_ratio(_FRAME.sub(" ", text), source)
    if support < MIN_OVERLAP:
        flags.append("LOW_TEXT_SUPPORT")
    elif support < 0.5:
        flags.append("WEAK_TEXT_SUPPORT")
    return list(dict.fromkeys(flags))


_NUMERIC = {"NUMBER_NOT_IN_EVIDENCE", "UNIT_CHANGED", "DATE_NOT_IN_EVIDENCE", "CALCULATION_MISMATCH"}
_REVIEW_ONLY = {"WEAK_TEXT_SUPPORT", "SPEAKER_UNKNOWN"}


def verify_claim(claim: dict[str, Any], by_id: dict[str, AgentEvidence], unavailable: dict[str, str]) -> dict[str, Any]:
    ids = claim["evidenceIds"]
    out = {**claim, "flags": []}
    if claim["section"] == "CHECKLIST" and claim["origin"] == "RULE":
        # 서버의 고정 확인 문구. 연결한 근거가 사라졌으면 연결만 뺀다
        return {**out, "evidenceIds": [i for i in ids if i in by_id], "verification": "SUPPORTED_BY_REFERENCE"}
    gone = [unavailable[i] for i in ids if i in unavailable]
    if gone:
        return {**out, "verification": "STALE_SOURCE" if "STALE" in gone else "SOURCE_ACCESS_REVOKED"}
    if not ids or any(i not in by_id for i in ids):
        return {**out, "verification": "INVALID_CITATION", "flags": ["CITATION_NOT_FOUND"]}
    evidence = [by_id[i] for i in ids]
    kinds = {e.type for e in evidence}
    if claim["origin"] == "LLM":
        flags = verify_text(claim["text"], evidence)
        if "KNOWLEDGE_DOCUMENT" in kinds:
            flags.append("KNOWLEDGE_AS_PATIENT_FACT")
        if any(e.attribution == "UNKNOWN_SOURCE" for e in evidence):
            flags.append("SPEAKER_UNKNOWN")
    elif kinds & (MEASUREMENTS | {"EXERCISE_RECORD", "PATIENT_RECORD"}):
        flags = verify_measurement(claim["text"], evidence)
    else:
        # 원문을 그대로 옮긴 규칙 문장: 잘라 낸 인용이 문장 안에 그대로 있어야 한다
        quote = clip(evidence[0].quote or evidence[0].label)
        flags = [] if quote in claim["text"] else ["QUOTE_MISMATCH"]
    hard = [f for f in flags if f not in _REVIEW_ONLY]
    if not hard:
        verification = "REVIEW_REQUIRED" if flags else "SUPPORTED_BY_REFERENCE"
    elif set(hard) & _NUMERIC:
        verification = "NUMERIC_MISMATCH"
    else:
        verification = "UNSUPPORTED"
    return {**out, "flags": flags, "verification": verification}


def accepted(claim: dict[str, Any]) -> bool:
    return claim["verification"] in ("SUPPORTED_BY_REFERENCE", "REVIEW_REQUIRED")
