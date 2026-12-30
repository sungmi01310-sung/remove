"""중요 표현 표시(규칙 기반) + 선택적 도메인 용어 Prompt.

- 확인이 중요한 표현(좌우·부정·숫자/횟수·통증·신체 부위·시간·약물·가능 여부)의 위치를 표시한다.
  표시는 "치료사가 확인할 영역"이라는 뜻이며 틀렸다는 판정이 아니다. 자동 교정·추측은 하지 않는다.
- 도메인 Prompt에는 용어 목록만 넣는다(환자 이름·상담 원문·평가 정답 문장 금지). 기본값은 사용 안 함 —
  음성에 없는 용어 삽입 위험을 평가(문서 112)한 뒤 켜도록 설정으로 분리한다.
"""

from __future__ import annotations

import re

PROMPT_VERSION = "ko-rehab-terms-v1"
DOMAIN_PROMPT = (
    "재활 상담 기록. 도수치료, 물리치료, 가동범위, 굽힘, 폄, 굴곡, 신전, 외전, 내전, 통증, 저림, 불편감, "
    "재활 운동, 어깨, 팔꿈치, 손목, 무릎, 발목, 왼쪽, 오른쪽, ROM, Range of Motion."
)
DOMAIN_TERMS = [t.strip() for t in DOMAIN_PROMPT.split(".", 1)[1].replace(".", "").split(",") if t.strip()]

_KO_NUM = (
    "(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|열한|열두|스물|스무|서른|마흔|쉰|일|이|삼|사|오|육|칠|팔|구|십|백|천)+"
)
_COUNTER = "(?:번|회|점|분|초|시간|시|개|세트|주|일|달|개월|년|도|가지|걸음|킬로|kg|cm)"
RULES: list[tuple[str, re.Pattern[str]]] = [
    (
        "LATERALITY",
        re.compile(
            r"왼쪽|오른쪽|좌측|우측|양쪽|양측|왼(?=\s?(?:팔|다리|손|발|무릎|어깨))|오른(?=\s?(?:팔|다리|손|발|무릎|어깨))"
        ),
    ),
    ("NEGATION", re.compile(r"않|없|못\s?하|못(?=\s)|아니|안\s(?=[가-힣])|말고")),
    ("NUMBER_OR_COUNT", re.compile(rf"\d+(?:[.,]\d+)?\s?{_COUNTER}?|{_KO_NUM}\s?{_COUNTER}")),
    ("PAIN", re.compile(r"통증|아프|아픈|아파|아팠|저림|저리|저려|불편|쑤시|뻐근|욱신")),
    (
        "BODY_PART",
        re.compile(r"어깨|무릎|팔꿈치|손목|발목|허리|목|엉덩이|고관절|골반|종아리|허벅지|손가락|발가락|등|팔|다리"),
    ),
    (
        "TIME_OR_DATE",
        re.compile(
            r"어제|오늘|내일|그저께|모레|지난주|다음 ?주|이번 ?주|[월화수목금토일]요일"
            r"|오전|오후|이전|이후|전에|후에|\d+월|\d+일"
        ),
    ),
    ("MEDICATION", re.compile(r"진통제|소염제|약을|약은|약이|복용|처방")),
    ("POSSIBILITY", re.compile(r"불가능|가능|할 수 없|할 수 있|수 없|수 있")),
]


def critical_spans(text: str) -> list[dict[str, object]]:
    out: list[dict[str, object]] = []
    for cat, pat in RULES:
        for m in pat.finditer(text):
            if m.group(0).strip():
                out.append({"category": cat, "start": m.start(), "end": m.end(), "text": m.group(0)})
    out.sort(key=lambda s: (s["start"], s["category"]))  # type: ignore[return-value]
    return out
