"""주장 근거 검증(규칙 기반). 숫자·단위·부정·좌우·버전·개인별 지시를 인용문과 대조한다.

한계: 문자열 규칙이므로 의미 전체의 지원 여부를 판정하지 못한다. 의심되면 답변에서 제외하는 쪽을 택한다.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from app.rag.citations.validator import CitationCheck, compact_with_offsets

_NUM = re.compile(r"(?<![\w.])v?(\d+(?:[.,]\d+)*)\s*([%℃°㎝㎜㎏a-zA-Z가-힣]{0,6})")
# 긴 단위부터 비교한다
_UNITS = (
    "영업일",
    "개월",
    "시간",
    "페이지",
    "글자",
    "프레임",
    "세션",
    "주일",
    "MiB",
    "GiB",
    "fps",
    "FPS",
    "dpi",
    "cm",
    "mm",
    "kg",
    "MB",
    "GB",
    "KB",
    "ms",
    "px",
    "분",
    "초",
    "일",
    "주",
    "년",
    "월",
    "회",
    "명",
    "개",
    "건",
    "도",
    "점",
    "장",
    "단계",
    "배",
    "번",
    "자",
    "층",
    "호",
    "가지",
    "m",
    "s",
    "%",
    "°",
    "㎝",
    "㎜",
    "㎏",
    "℃",
)
_KO_NUM = {
    "한": "1",
    "두": "2",
    "세": "3",
    "네": "4",
    "다섯": "5",
    "여섯": "6",
    "일곱": "7",
    "여덟": "8",
    "아홉": "9",
    "열": "10",
}
_KO_COUNT = re.compile(
    r"(?<![가-힣])(한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s?(번|명|개|가지|달|주|시간|장|건|단계|회)"
)
_NEG = re.compile(
    r"않|아니|아닌|아닙|못하|못한|못합|못\s|없|금지|불가|불필요|제외|말아|마십시오|마세요|삼가|안\s(?:된|되|됩|한|하|합)|비활성|거부|미지원"
)
# 부정이 아닌 '없이' 표현
_NOT_NEG = re.compile(r"(?:빠짐|틀림|어김|끊임|관계|상관)\s?없이")
# 문장 끝, 빈 줄, 목록 항목에서 나눈다. PDF 줄바꿈 하나는 문장 중간일 수 있어 나누지 않는다
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+|(?<=。)\s*|\n\s*\n|\n(?=\s*(?:[-*•]|\d+[.)]))")
# '경우'의 '우'를 오른쪽으로 읽지 않도록 한 글자 표기는 앞에 한글이 없을 때만 본다
_LEFT = re.compile(r"왼|좌측|좌우|(?<![가-힣])좌\b|\bL\b")
_RIGHT = re.compile(r"오른|우측|좌우|(?<![가-힣])우\b|\bR\b")
_MARKUP = re.compile(r"<\s*/?\s*[a-zA-Z][^>]*>|javascript:|https?://|on\w+\s*=", re.IGNORECASE)
_DIRECTIVE = re.compile(
    r"(?:환자|당신|귀하|회원)[^.]{0,30}(?:진단(?:됩|합|할 수|입)|처방(?:합|하십|하세|을 권)"
    r"|(?:운동|치료)[^.]{0,12}(?:권장|추천|하십시오|하세요|실시해야))"
    r"|(?:완치|호전)(?:될|됩|할)|예후(?:는|가)\s"
)
_VERSION = re.compile(r"(?:버전\s*|v)(\d+(?:\.\d+)*)|(\d+(?:\.\d+)*)\s*판\b", re.IGNORECASE)
MIN_OVERLAP = 0.3


@dataclass
class ClaimVerdict:
    text: str
    citations: list[CitationCheck]
    reject_reasons: list[str] = field(default_factory=list)
    review_flags: list[str] = field(default_factory=list)
    support_overlap: float = 0.0

    @property
    def accepted(self) -> bool:
        return not self.reject_reasons


def numbers_with_units(text: str) -> set[tuple[str, str]]:
    out: set[tuple[str, str]] = set()
    for m in _NUM.finditer(text):
        num = m.group(1).replace(",", "").rstrip(".")
        num = re.sub(r"\.0+$", "", num)
        tail = m.group(2)
        out.add((num, next((u for u in _UNITS if tail.startswith(u)), "")))
    for m in _KO_COUNT.finditer(text):
        out.add((_KO_NUM[m.group(1)], m.group(2)))
    return out


def _bigrams(text: str) -> set[str]:
    t = re.sub(r"[^0-9a-zA-Z가-힣]", "", compact_with_offsets(text)[0]).lower()
    return {t[i : i + 2] for i in range(len(t) - 1)}


def overlap_ratio(claim: str, evidence: str) -> float:
    a = _bigrams(claim)
    return round(len(a & _bigrams(evidence)) / len(a), 3) if a else 0.0


def _negated(text: str) -> bool:
    return bool(_NEG.search(_NOT_NEG.sub("", text)))


def negation_mismatch(claim: str, evidence: str) -> bool:
    """주장의 문장마다 가장 비슷한 근거 문장과 부정 여부를 비교한다.

    통째로 비교하면 원문을 그대로 옮긴 여러 문장도 버리고, 한 문장만 뒤집힌 주장은 놓칠 수 있다.

    인용문에 다른 문장이 함께 들어 있어도 그 문장의 부정 표현 때문에 맞는 주장을 버리지 않는다.
    비슷한 정도가 거의 같은 문장끼리 부정 여부가 갈리면 확인할 수 없으므로 불일치로 본다.
    """
    sentences = [s for s in _SENTENCE_END.split(evidence) if s.strip()] or [evidence]
    for part in (p for p in _SENTENCE_END.split(claim) if p.strip()):
        scored = [(overlap_ratio(part, s), s) for s in sentences]
        best = max(score for score, _ in scored)
        if any(_negated(s) != _negated(part) for score, s in scored if score >= best - 0.1):
            return True
    return False


def validate_claim(text: str, checks: list[CitationCheck], source_headers: str = "") -> ClaimVerdict:
    v = ClaimVerdict(text, checks)
    if _MARKUP.search(text):
        v.reject_reasons.append("MARKUP_OR_URL")
    if not checks:
        v.reject_reasons.append("NO_CITATION")
        return v
    good = [c for c in checks if c.status == "VERIFIED"]
    if not good:
        first = next((c for c in checks if c.status == "AMBIGUOUS"), checks[0])
        v.reject_reasons.append(first.reason or "NO_VERIFIED_CITATION")
        return v
    evidence = "\n\n".join(c.quote for c in good)
    ev_nums = numbers_with_units(evidence)
    head_nums = {n for n, _ in numbers_with_units(source_headers)}
    ev_values = {n for n, _ in ev_nums}
    for num, unit in sorted(numbers_with_units(text)):
        if (num, unit) in ev_nums:
            continue
        if num not in ev_values:
            if num not in head_nums:
                v.reject_reasons.append("NUMBER_NOT_IN_EVIDENCE")
        elif unit and any(n == num and u and u != unit for n, u in ev_nums):
            v.reject_reasons.append("UNIT_CHANGED")
    if negation_mismatch(text, evidence):
        v.reject_reasons.append("NEGATION_MISMATCH")
    for pat in (_LEFT, _RIGHT):
        if pat.search(text) and not pat.search(evidence):
            v.reject_reasons.append("LATERALITY_NOT_IN_EVIDENCE")
    versions = {a or b for a, b in _VERSION.findall(text)}
    if versions - {a or b for a, b in _VERSION.findall(evidence + " " + source_headers)}:
        v.reject_reasons.append("VERSION_NOT_IN_EVIDENCE")
    if _DIRECTIVE.search(text) and not _DIRECTIVE.search(evidence):
        v.reject_reasons.append("PATIENT_SPECIFIC_ADVICE")
    v.support_overlap = overlap_ratio(text, evidence + " " + source_headers)
    if v.support_overlap < MIN_OVERLAP:
        v.reject_reasons.append("LOW_TEXT_SUPPORT")
    elif v.support_overlap < 0.5:
        v.review_flags.append("WEAK_TEXT_SUPPORT")
    v.reject_reasons = list(dict.fromkeys(v.reject_reasons))
    return v
