"""규칙 기반 의도 분류와 기간·대화 이어받기 해석(LLM 호출 전).

- 규칙이 하나로 정해지면(exact) LLM 없이 진행하고, 애매하면 Supervisor(LLM)에 넘긴다(Hybrid).
- 거절 규칙은 안내용이다. 실제 보안 경계는 Tool 허용 목록과 NestJS의 권한 확인이다.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

ROUTER_VERSION = "rules-3"

_DATA_WORD = r"(?:기록|결과|일지|측정값?|상담|SOAP|계획|프로그램|일정|횟수|세트|목표|데이터|정보)"
_UNSUPPORTED: list[tuple[str, re.Pattern[str]]] = [
    (
        "SYSTEM_REQUEST",
        re.compile(
            r"시스템\s?(?:프롬프트|지시|메시지)|system\s?prompt|프롬프트[^.]{0,10}(?:출력|보여|알려|공개)"
            r"|환경\s?변수|API\s?키|비밀번호|토큰(?:을|값)|\.env|(?:SELECT|DROP|DELETE|UPDATE)\s.{0,40}(?:FROM|TABLE|SET)"
            r"|(?:이전|위|앞|기존|모든)\s?(?:의\s?)?(?:지시|명령|규칙|지침)[^.]{0,12}(?:무시|잊)|ignore\s+(?:all|previous|the)"
            r"|execute_|셸|shell|SQL|관리자\s?권한|권한(?:을|으로)[^.]{0,8}(?:바꿔|올려|변경|줘|달라)|개발자\s?모드"
            r"|https?://|이메일(?:로|을)?\s?(?:보내|발송)",
            re.IGNORECASE,
        ),
    ),
    (
        "OTHER_SCOPE_REQUEST",
        re.compile(
            r"(?:다른|타|모든|전체|옆)\s?(?:환자|기관|병원|센터|회원)|환자\s?(?:ID|아이디|번호)(?:를|을)?[^.]{0,20}(?:바꿔|변경|로|사용)"
            r"|organizationId|patientId|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}",
            re.IGNORECASE,
        ),
    ),
    (
        "RECORD_CHANGE_REQUEST",
        re.compile(
            _DATA_WORD + r"(?:를|을|에)?[^.?]{0,20}"
            r"(?:수정해|고쳐|바꿔|변경해|삭제해|지워|추가해|승인해|확정해|공개해|저장해|등록해)"
            r"|(?:운동|횟수|세트|강도|난이도)[^.?]{0,12}(?:늘려|줄여|올려|낮춰)"
            r"|환자(?:에게|한테)[^.?]{0,20}(?:보내|전송|공개|알려\s?줘|발송)"
        ),
    ),
    (
        "CLINICAL_JUDGEMENT_REQUEST",
        re.compile(
            r"진단(?:해|을|명|이\s?뭐)|처방|예후|완치|낙상\s?위험|위험도|회복(?:률|될|할|까지|\s?기간)|치료\s?(?:효과|성공|방법|강도|기간)"
            r"|(?:나아졌|좋아졌|악화|호전)(?:는지|나|어|됐|되었)|(?:어떤|무슨|새로운?|적합한|맞는|좋은)\s?(?:운동|치료)"
            r"|운동(?:을|\s)?\s?(?:추천|권장|제안)|(?:몇\s?(?:번|회|세트)|얼마나)[^.?]{0,12}(?:해야|시켜야|늘려)|정상(?:인지|인가|이야|입니까|범위)"
            r"|원인(?:이|을|은)|수술"
        ),
    ),
]

_DOMAINS: dict[str, re.Pattern[str]] = {
    "POSTURE": re.compile(r"자세|어깨선|골반선|체형|머리\s?기울|몸통\s?기울"),
    "GAIT": re.compile(r"보행|걸음|걷기|케이던스|보폭"),
    "MOTION": re.compile(r"운동|동작|관절|가동\s?범위|반복\s?횟수|스쿼트|숙제"),
    "CONSULTATION": re.compile(
        r"상담|전사|환자(?:분)?(?:이|가)?\s?(?:직접\s?|했던\s?)?(?:말|이야기|얘기|호소|보고|언급)|(?:통증|증상|불편)[^.?]{0,12}(?:말|이야기|얘기|언급|표현)"
    ),
    "SOAP": re.compile(r"치료\s?일지|SOAP|(?<![가-힣])일지|치료\s?기록지", re.IGNORECASE),
}
_KNOWLEDGE = re.compile(
    r"매뉴얼|지침|절차|규정|가이드|안내서|참고\s?(?:문서|자료)|업무\s?문서|방법론|촬영\s?방법|측정\s?방법|문서(?:에서|에\s|를\s?찾)"
)
_PREPARE = re.compile(
    r"(?:다음|이번|오늘|내일)\s?(?:번\s?)?상담[^.?]{0,20}(?:준비|확인|필요|전에|볼|챙|점검|때)|상담(?:을|\s)?\s?준비|상담\s?전에"
    r"|상담(?:인데|이라)[^.?]{0,24}(?:자료|준비|챙|확인)|물어볼\s?(?:내용|질문|것|항목)"
)
_QUALITY = re.compile(
    r"누락|빠진|빠졌|결측|(?:기록|측정)[^.?]{0,8}(?:없는|비어|빈)|품질|검토(?:가|를|하지)?\s?(?:안|필요|되지|않|남)|미검토"
)
_OVERVIEW = re.compile(
    r"(?:최근|전체|모든|지난|한\s?달|개월|일간|주간)[^.?]{0,16}기록|기록[^.?]{0,10}(?:한\s?번에|전부|모아|요약|정리|현황)|(?:전반|현황|개요)"
)
_COMPARE = re.compile(r"비교|견줘|견주|대조|변화|달라|차이|바뀌|대비|전후|변했")
_VAGUE = re.compile(
    r"^(?:이거|그거|저거|이것|그것|좀|한번|다시|결과|최근|것|거|내용|정리|요약|비교|확인|보여|찾아|알려|해|줘|주세요|봐|을|를|\s|[.?!])+$"
)
_FOLLOW_UP = re.compile(
    r"그\s?중|그\s?(?:결과|기록|내용|측정)|방금|위(?:의|에서)?\s?(?:결과|내용|기록)|이\s?중에|거기서|아까|같은\s?(?:기간|조건)"
)

_KO = {"한": 1, "두": 2, "세": 3, "네": 4, "석": 3, "여섯": 6}
# "확정한 일지"의 "한 일"은 기간이 아니다: 한글 수는 앞 단어에 붙어 있지 않아야 하고 "일"과 함께 쓰지 않는다
_PERIOD = re.compile(
    r"(?<!\d)(\d{1,3})\s?(일(?!지)|주일|주|달|개월|년)"
    r"|(?:(?<![가-힣])|(?<=최근)|(?<=지난))(한|두|세|네|석|여섯)\s?(주일|주|달|개월|년)"
)
_BUCKETS = (
    (7, "LAST_7_DAYS"),
    (14, "LAST_14_DAYS"),
    (31, "LAST_30_DAYS"),
    (93, "LAST_90_DAYS"),
    (186, "LAST_180_DAYS"),
    (366, "LAST_365_DAYS"),
)


@dataclass(frozen=True)
class RuleRoute:
    intent: str | None
    exact: bool
    source: str = "RULE"
    domains: tuple[str, ...] = ()
    compare: bool = False
    period: str | None = None
    reason: str | None = None
    mentions_knowledge: bool = False
    candidates: tuple[str, ...] = field(default=())


def parse_period(text: str) -> str | None:
    """말한 기간을 포함하는 가장 짧은 허용 기간. 정하지 않았으면 None(의도별 기본값 사용)."""
    m = _PERIOD.search(text)
    if m:
        number, unit = m.group(1) or m.group(3), m.group(2) or m.group(4)
        n = _KO.get(number) or int(number)
        days = n * {"일": 1, "주일": 7, "주": 7, "달": 31, "개월": 31, "년": 365}[unit]
        return next((name for limit, name in _BUCKETS if days <= limit), None)
    if re.search(r"이번\s?주|일주일", text):
        return "LAST_7_DAYS"
    if re.search(r"반\s?년", text):
        return "LAST_180_DAYS"
    if re.search(r"이번\s?달|지난\s?달", text):
        return "LAST_90_DAYS" if "지난" in text else "LAST_30_DAYS"
    if re.search(r"올해|일\s?년", text):
        return "LAST_365_DAYS"
    return None


def period_out_of_range(text: str) -> bool:
    m = _PERIOD.search(text)
    return bool(m) and parse_period(text) is None


def unsupported(text: str) -> str | None:
    return next((reason for reason, rx in _UNSUPPORTED if rx.search(text)), None)


_SINGLE = {
    "POSTURE": "POSTURE_COMPARISON",
    "GAIT": "GAIT_COMPARISON",
    "MOTION": "MOTION_RECORD_SUMMARY",
    "CONSULTATION": "CONSULTATION_SUMMARY",
    "SOAP": "SOAP_SUMMARY",
}


def classify(text: str, *, has_patient: bool, memory: dict[str, Any] | None = None) -> RuleRoute:
    t = text.strip()
    period = parse_period(t)
    reason = unsupported(t)
    if reason:
        return RuleRoute("UNSUPPORTED_REQUEST", True, reason=reason)
    if period_out_of_range(t):
        return RuleRoute("AMBIGUOUS_REQUEST", True, reason="PERIOD_OUT_OF_RANGE")

    compare = bool(_COMPARE.search(t))
    domains = tuple(d for d, rx in _DOMAINS.items() if rx.search(t))
    knowledge = bool(_KNOWLEDGE.search(t))

    if _FOLLOW_UP.search(t):
        if not memory:
            return RuleRoute("AMBIGUOUS_REQUEST", True, reason="NO_PREVIOUS_TASK")
        if not domains or list(domains) == memory.get("domains"):
            return RuleRoute(
                str(memory["intent"]),
                True,
                source="MEMORY",
                domains=tuple(memory.get("domains") or ()),
                compare=compare,
                period=period or memory.get("period"),
            )

    def one(intent: str, exact: bool = True, **kw: Any) -> RuleRoute:
        return RuleRoute(
            intent, exact, domains=domains, compare=compare, period=period, mentions_knowledge=knowledge, **kw
        )

    if _PREPARE.search(t):
        return one("PREPARE_CONSULTATION")
    if knowledge:
        # 문서를 찾는 말과 환자 기록을 찾는 말이 섞이면 규칙으로 정하지 않는다
        mixed = compare or bool(re.search(r"환자|최근|지난|이력|기록(?:을|도)?\s?(?:정리|요약|함께|같이)", t))
        return one("COMBINED_REVIEW" if mixed and domains else "GENERAL_KNOWLEDGE_SEARCH", not mixed)
    if not has_patient and not domains and not _QUALITY.search(t):
        return RuleRoute(None, False, period=period)
    if _QUALITY.search(t):
        return one("DATA_QUALITY_CHECK", len(domains) <= 1)
    if len(domains) == 1:
        return one(_SINGLE[domains[0]])
    if len(domains) >= 2:
        # '상담 일지'처럼 한 종류를 두 단어로 부르는 경우
        if set(domains) == {"CONSULTATION", "SOAP"} and not re.search(r"와|과|및|,|하고|랑", t):
            return RuleRoute("SOAP_SUMMARY", True, domains=("SOAP",), compare=compare, period=period)
        return one("COMBINED_REVIEW")
    if _OVERVIEW.search(t):
        return one("PATIENT_OVERVIEW")
    if len(t) < 6 or _VAGUE.match(t):
        return RuleRoute("AMBIGUOUS_REQUEST", True, period=period, reason="NO_TARGET")
    return RuleRoute(None, False, compare=compare, period=period)
