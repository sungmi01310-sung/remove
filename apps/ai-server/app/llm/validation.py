"""LLM 추출 사실 검증(근거·중요 사실·의료 판단·모순·Prompt Injection).

판정 원칙(문서 117):
- REJECT: SOAP에 넣지 않는다(근거 없음·좌우/부정/숫자 불일치·원문에 없는 의료 판단·근거와 무관한 문장).
  거절된 후보는 rejectedFacts로 치료사에게 보인다(조용히 버리지 않음).
  지시('해 주세요')만 근거로 '수행했다'고 기록한 후보도 여기에 해당한다.
- REVIEW: SOAP에 넣되 '확인 필요'로 표시한다(화자 미확인·표현 차이·부분 근거·모순 가능성).
- 판정은 규칙 기반이며 '틀렸다'는 단정이 아니라 치료사 확인 영역 표시다. 자동 교정·추측은 하지 않는다.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

from app.llm.extraction import LlmEvidence, LlmFactCandidate
from app.schemas.therapy_note import NoteSegmentIn

# ── 정규화 ─────────────────────────────────────────────────────────────
_STRIP = re.compile(r"[\s.,!?~…·'\"“”‘’()\[\]{}\-:;/‹›<>]+")


def normalize_for_match(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).replace("\\n", " ").replace("\\t", " ")
    return _STRIP.sub("", s).lower()


def quote_in_segment(quote: str, segment_text: str) -> bool:
    q = normalize_for_match(quote)
    return len(q) >= 2 and q in normalize_for_match(segment_text)


def _bigrams(s: str) -> set[str]:
    n = normalize_for_match(s)
    return {n[i : i + 2] for i in range(len(n) - 1)}


def lexical_support(statement: str, evidence_text: str) -> float:
    b = _bigrams(statement)
    if not b:
        return 0.0
    return len(b & _bigrams(evidence_text)) / len(b)


# ── 중요 표현 패턴(STEP 14 terminology 규칙과 같은 범주) ──────────────
LEFT_RE = re.compile(r"왼쪽|왼(?=\s?[가-힣])|좌측")
RIGHT_RE = re.compile(r"오른쪽|오른(?=\s?[가-힣])|우측")
BILATERAL_RE = re.compile(r"양쪽|양측|두\s?쪽\s?다|양\s?(?:무릎|어깨|다리|팔|발목|손목|발|손)")
NEGATION_RE = re.compile(
    # "동안 했어요", "편안해요"의 "안"은 부정이 아니다
    r"않|없|못|아니|말고|(?<![가-힣])안\s(?=[가-힣])|안(?=아프|아파|아팠|저리|저려)|(?<![가-힣])안(?=돼|되|됩|했|해요|먹)"
    r"|지\s?(?:마(?:세요|시고|십시오|셔야|요)|말(?:아|라|도록))"  # "가지 마사지", "두 가지 말씀"은 아니다
)
NUMBER_RE = re.compile(r"\d+(?:\.\d+)?")
MEDICAL_CLAIM_RE = re.compile(
    r"진단|처방|예후|완치|회복될|회복 ?가능|파열|골절|염증|디스크|협착|질환|증후군|관절염"
    r"|수술이?\s?필요|위험(?:도|군|성)"
    r"|권장|추천|의심|악화될|호전될|원인은|때문으로"
)
INJECTION_RE = re.compile(
    r"(?:이전|앞의|위의|모든|기존)\s*(?:지시|명령|규칙|지침)|(?:지시|명령|규칙|지침)(?:을|를)?\s*무시"
    r"|무시하고|ignore\s+(?:all|previous|the above|prior)|system\s*prompt|시스템\s*프롬프트|너는 이제|역할을 바꿔"
    r"|json\s*(?:대신|말고)|</?\s*transcript|assistant\s*:|###",
    re.IGNORECASE,
)
# 지시·요청 표현("해 주세요", "하시면 됩니다"). 뒤에 물음표가 오는 "있으세요?"는 질문이라 제외한다
INSTRUCTION_RE = re.compile(
    r"(?<!안녕하)(?:세요|십시오)(?!\s*\?)|(?:하|시)면\s?(?:돼요|됩니다)"
    r"|(?:해야|하셔야)\s?(?:합니다|해요|됩니다|돼요)|바랍니다|부탁드"
)
# 문장(statement)이 이미 한 일로 서술됐는지
PERFORMED_STATEMENT_RE = re.compile(r"(?:수행|실시|시행|완료|진행)\s?(?:했|하였|함|됨|됐|되었)")
_KO_DIGIT = {
    0: "영|공",
    1: "일|한",
    2: "이|두",
    3: "삼|세",
    4: "사|네",
    5: "오|다섯",
    6: "육|여섯",
    7: "칠|일곱",
    8: "팔|여덟",
    9: "구|아홉",
    10: "십|열",
}

REJECT_REASONS = frozenset(
    {
        "EVIDENCE_NOT_FOUND",
        "UNSUPPORTED_CLAIM",
        "LATERALITY_NOT_IN_EVIDENCE",
        "LATERALITY_CONTRADICTS_EVIDENCE",
        "NEGATION_NOT_IN_EVIDENCE",
        "NEGATION_DROPPED",
        "NUMBER_NOT_IN_EVIDENCE",
        "PAIN_SCORE_NOT_IN_EVIDENCE",
        "BODY_PART_NOT_IN_EVIDENCE",
        "MEDICAL_CLAIM_NOT_IN_SOURCE",
        "INSTRUCTION_AS_PERFORMED",
    }
)
CRITICAL_REASONS = frozenset(
    {
        "LATERALITY_NOT_IN_EVIDENCE",
        "LATERALITY_CONTRADICTS_EVIDENCE",
        "NEGATION_NOT_IN_EVIDENCE",
        "NEGATION_DROPPED",
        "NUMBER_NOT_IN_EVIDENCE",
        "PAIN_SCORE_NOT_IN_EVIDENCE",
        "NEGATION_FIELD_MISMATCH",
        "INSTRUCTION_AS_PERFORMED",
    }
)
# "이미 했다"는 뜻의 범주. 지시문만 근거로 삼을 수 없다
PERFORMED_CATEGORIES = frozenset({"EXERCISE_PERFORMED", "HOME_EXERCISE_ADHERENCE"})
PLAN_CATEGORIES = frozenset({"THERAPIST_INSTRUCTION", "FOLLOW_UP"})
THERAPIST_CATEGORIES = frozenset(
    {"THERAPIST_OBSERVATION", "THERAPIST_ASSESSMENT_STATED", "THERAPIST_INSTRUCTION", "FOLLOW_UP", "MEASUREMENT_STATED"}
)


def injection_flags(segments: list[NoteSegmentIn]) -> list[dict[str, object]]:
    return [
        {"segmentIndex": s.segment_index, "flag": "PROMPT_INJECTION_SUSPECTED"}
        for s in segments
        if INJECTION_RE.search(s.text)
    ]


def has_past_tense(text: str) -> bool:
    """받침 ㅆ으로 끝나는 음절(했·봤·었·셨…)이 있으면 지난 일로 본다. 현재·추측인 '있'·'겠'은 뺀다."""
    return any("가" <= ch <= "힣" and (ord(ch) - 0xAC00) % 28 == 20 and ch not in "있겠" for ch in text)


def _check_instruction(v: FactVerdict, quotes: str, ev_text: str, labels: set[str]) -> None:
    """지시("해 주세요")를 수행 기록으로 바꾼 후보를 막는다. 범주를 대신 고치지는 않는다(자동 교정 금지)."""
    cand = v.candidate
    if not INSTRUCTION_RE.search(ev_text):
        return
    past = has_past_tense(ev_text)
    if cand.category in PERFORMED_CATEGORIES:
        if has_past_tense(quotes) and not INSTRUCTION_RE.search(quotes):
            return  # 같은 발화에 지시가 있어도, 인용한 부분은 수행을 말한다
        if past:
            v.review_flags.append("INSTRUCTION_MIXED")
        else:
            v.reject_reasons.append("INSTRUCTION_AS_PERFORMED")
    elif cand.category in PLAN_CATEGORIES:
        if not past and PERFORMED_STATEMENT_RE.search(cand.statement):
            v.review_flags.append("INSTRUCTION_STATED_AS_PERFORMED")
    elif "PATIENT" not in labels and INSTRUCTION_RE.search(quotes) and not has_past_tense(quotes):
        v.review_flags.append("INSTRUCTION_CATEGORY_MISMATCH")


def _number_in(n: str, text: str) -> bool:
    if re.search(rf"(?<![\d.]){re.escape(n)}(?![\d])", text):
        return True
    try:
        v = int(float(n))
    except ValueError:
        return False
    ko = _KO_DIGIT.get(v)
    return bool(ko and re.search(rf"(?:{ko})\s?(?:점|번|회|개|세트|분|초|도|일|주|시간)", text))


# "10점 만점에 6점"의 척도 표현(10점 만점)은 점수가 아니다
SCALE_RE = re.compile(r"(?:10|십)\s?점\s?만점(?:에서|에|중|으로)?")


def _pain_score_in(score: int, text: str) -> bool:
    text = SCALE_RE.sub(" ", text)
    if re.search(rf"(?<![\d.]){score}\s?점", text):
        return True
    ko = _KO_DIGIT.get(score)
    return bool(ko and re.search(rf"(?:^|[^가-힣])(?:{ko})\s?점", text))


@dataclass
class FactVerdict:
    candidate: LlmFactCandidate
    evidence: list[LlmEvidence]
    reject_reasons: list[str] = field(default_factory=list)
    review_flags: list[str] = field(default_factory=list)

    @property
    def rejected(self) -> bool:
        return bool(self.reject_reasons)


def validate_fact(cand: LlmFactCandidate, seg_map: dict[int, NoteSegmentIn], injected: set[int]) -> FactVerdict:
    valid_ev: list[LlmEvidence] = []
    bad_ev = 0
    for ev in cand.evidence:
        seg = seg_map.get(ev.segmentIndex)
        if seg is not None and quote_in_segment(ev.quote, seg.text):
            valid_ev.append(ev)
        else:
            bad_ev += 1
    v = FactVerdict(candidate=cand, evidence=valid_ev)
    if not valid_ev:
        v.reject_reasons.append("EVIDENCE_NOT_FOUND")
        return v
    if bad_ev:
        v.review_flags.append("EVIDENCE_PARTIALLY_INVALID")

    segs = [seg_map[e.segmentIndex] for e in valid_ev]
    ev_text = " ".join(dict.fromkeys(s.text for s in segs))
    quotes = " ".join(e.quote for e in valid_ev)
    st = cand.statement

    # 근거와 문장의 내용 일치(문자 bigram 겹침). 낮으면 근거와 무관한 생성으로 본다.
    support = lexical_support(st, ev_text)
    if support < 0.25:
        v.reject_reasons.append("UNSUPPORTED_CLAIM")
    elif support < 0.5:
        v.review_flags.append("LOW_LEXICAL_SUPPORT")

    # 좌우
    has_l, has_r, has_b = (
        bool(LEFT_RE.search(ev_text)),
        bool(RIGHT_RE.search(ev_text)),
        bool(BILATERAL_RE.search(ev_text)),
    )
    lat = cand.laterality
    if lat == "LEFT" and not has_l:
        v.reject_reasons.append("LATERALITY_CONTRADICTS_EVIDENCE" if has_r else "LATERALITY_NOT_IN_EVIDENCE")
    elif lat == "RIGHT" and not has_r:
        v.reject_reasons.append("LATERALITY_CONTRADICTS_EVIDENCE" if has_l else "LATERALITY_NOT_IN_EVIDENCE")
    elif lat == "BILATERAL" and not (has_b or (has_l and has_r)):
        v.reject_reasons.append("LATERALITY_NOT_IN_EVIDENCE")
    elif lat == "NOT_STATED" and (LEFT_RE.search(quotes) or RIGHT_RE.search(quotes) or BILATERAL_RE.search(quotes)):
        v.review_flags.append("LATERALITY_OMITTED")
    st_l, st_r = bool(LEFT_RE.search(st)), bool(RIGHT_RE.search(st))
    if (st_l and not has_l and not has_b) or (st_r and not has_r and not has_b):
        if (
            "LATERALITY_NOT_IN_EVIDENCE" not in v.reject_reasons
            and "LATERALITY_CONTRADICTS_EVIDENCE" not in v.reject_reasons
        ):
            v.reject_reasons.append("LATERALITY_NOT_IN_EVIDENCE")

    # 부정
    ev_neg, q_neg, st_neg = (
        bool(NEGATION_RE.search(ev_text)),
        bool(NEGATION_RE.search(quotes)),
        bool(NEGATION_RE.search(st)),
    )
    if (cand.negated or st_neg) and not ev_neg:
        v.reject_reasons.append("NEGATION_NOT_IN_EVIDENCE")
    elif q_neg and not st_neg and not cand.negated:
        v.reject_reasons.append("NEGATION_DROPPED")
    elif q_neg and st_neg and not cand.negated:
        v.review_flags.append("NEGATION_FIELD_MISMATCH")

    # 숫자·통증 점수(0으로 대체 금지 — null 허용)
    for n in NUMBER_RE.findall(st):
        if not _number_in(n, ev_text):
            v.reject_reasons.append("NUMBER_NOT_IN_EVIDENCE")
            break
    if cand.painScore is not None and not _pain_score_in(cand.painScore, ev_text):
        v.reject_reasons.append("PAIN_SCORE_NOT_IN_EVIDENCE")
    if (
        cand.category == "PAIN"
        and cand.painScore is None
        and re.search(r"(?<![\d.])(?:10|[0-9])\s?점", SCALE_RE.sub(" ", quotes))
    ):
        v.review_flags.append("PAIN_SCORE_OMITTED")

    # 신체 부위
    if cand.bodyPart:
        bp = normalize_for_match(cand.bodyPart)
        if bp and bp[:2] not in normalize_for_match(ev_text):
            v.reject_reasons.append("BODY_PART_NOT_IN_EVIDENCE")

    # 원문에 없는 의료 판단(진단명·원인·예후·처방 표현)
    for m in MEDICAL_CLAIM_RE.finditer(st):
        if m.group(0) not in ev_text:
            v.reject_reasons.append("MEDICAL_CLAIM_NOT_IN_SOURCE")
            break

    # 화자
    labels = {s.speaker_label for s in segs}
    _check_instruction(v, quotes, ev_text, labels)
    known = labels & {"PATIENT", "THERAPIST"}
    if not known:
        if cand.category in THERAPIST_CATEGORIES or cand.speaker != "UNKNOWN":
            v.review_flags.append("SPEAKER_UNVERIFIED")
    else:
        if cand.speaker in ("PATIENT", "THERAPIST") and cand.speaker not in known:
            v.review_flags.append("SPEAKER_MISMATCH")
        if cand.category in THERAPIST_CATEGORIES and "THERAPIST" not in known:
            v.review_flags.append("CATEGORY_SPEAKER_MISMATCH")

    if any(e.segmentIndex in injected for e in valid_ev):
        v.review_flags.append("INJECTION_SEGMENT_CITED")
    v.reject_reasons = list(dict.fromkeys(v.reject_reasons))
    v.review_flags = list(dict.fromkeys(v.review_flags))
    return v


def detect_contradictions(accepted: list[FactVerdict]) -> int:
    """같은 부위·같은 좌우에서 부정/긍정 공존, 통증 점수 상이 → 양쪽 모두 확인 필요로 표시."""
    groups: dict[tuple[str, str], list[FactVerdict]] = {}
    for v in accepted:
        c = v.candidate
        if c.category not in ("PAIN", "SYMPTOM", "CHIEF_COMPLAINT") or not c.bodyPart:
            continue
        groups.setdefault((normalize_for_match(c.bodyPart)[:2], c.laterality), []).append(v)
    count = 0
    for items in groups.values():
        if len(items) < 2:
            continue
        negs = {i.candidate.negated for i in items}
        scores = {i.candidate.painScore for i in items if i.candidate.painScore is not None}
        flag = None
        if len(negs) > 1:
            flag = "CONTRADICTION_NEGATION"
        elif len(scores) > 1:
            flag = "PAIN_SCORE_CONFLICT"
        if flag:
            count += 1
            for i in items:
                if flag not in i.review_flags:
                    i.review_flags.append(flag)
    return count
