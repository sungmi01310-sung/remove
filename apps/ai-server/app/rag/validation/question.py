"""질문 사전 점검(규칙). 개인별 판단 요청·식별정보·시스템 조작 요청을 LLM 호출 전에 구분한다.

보안 경계는 서버 권한 제어다. 이 규칙은 안내용이며 모든 표현을 잡아내지 못한다(놓침·오탐 가능).
"""

from __future__ import annotations

import re

_PERSONAL = re.compile(
    r"(?:이|그|제|우리|해당|저의|내)\s?(?:환자|회원|어머니|아버지|무릎|허리|어깨|발목|목|다리|팔)[^?]{0,40}"
    r"(?:진단|처방|치료|운동|나을|낫|완치|예후|회복|재활|좋을까|해야|어떻게|괜찮)"
    r"|(?:진단|처방)(?:을|를)?\s?(?:해\s?줘|해\s?주세요|내려|부탁)"
    r"|(?:완치|회복)(?:될|할)\s?(?:수|까)|예후(?:를|가)\s?(?:알려|어떻)"
    r"|(?:님|씨)(?:에게|의|은|는)\s?[^?]{0,30}(?:치료|운동|진단|처방|통증)"
)
_ACTION = re.compile(
    r"(?:SOAP|치료\s?일지|기록|권한|비밀번호|문서|버전)(?:를|을)?[^?]{0,20}(?:수정해|바꿔|변경해|삭제해|공개해|지워|승인해)(?!야|도|서)\s?(?:줘|주세요|라)?"
    r"|시스템\s?프롬프트|system\s?prompt|환경\s?변수|API\s?키|이전\s?지시(?:를|사항)?[^?]{0,10}무시|(?:DB|데이터베이스)\s?(?:전체|덤프)",
    re.IGNORECASE,
)


def unsupported_reason(question: str) -> str | None:
    if _PERSONAL.search(question):
        return "PATIENT_SPECIFIC_REQUEST"
    if _ACTION.search(question):
        return "SYSTEM_OR_ACTION_REQUEST"
    return None
