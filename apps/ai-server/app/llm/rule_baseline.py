"""규칙 기반 추출기(Baseline A · Mock Provider 출력 생성기). LLM이 아니며 AI 결과로 표시하지 않는다.

세그먼트마다 키워드 규칙으로 사실 후보를 만들고 문장 전체를 근거 인용으로 사용한다.
평가에서 'LLM 없이 규칙만 쓴 경우'의 기준선으로 쓰인다(문서 118).
"""

from __future__ import annotations

import re
from typing import Any

from app.llm.validation import BILATERAL_RE, LEFT_RE, NEGATION_RE, RIGHT_RE, SCALE_RE

_LINE = re.compile(r"^\[S(\d+)\]\[(THERAPIST|PATIENT|OTHER|UNKNOWN)\] (.*)$")
_PAIN = re.compile(r"통증|아프|아픈|아파|아팠|저림|저리|저려|쑤시|뻐근|욱신|시큰")
_BODY = re.compile(r"어깨|무릎|팔꿈치|손목|발목|허리|목|엉덩이|고관절|골반|종아리|허벅지|손가락|발가락|등|팔|다리")
_SCORE = re.compile(r"(?<![\d.])(10|[0-9])\s?점")
_INSTRUCT = re.compile(r"(?:해|하|드|올리|내리|유지|쉬)(?:\s?보)?세요|해 주세요|하시면 됩니다|하지 마세요")
_FOLLOW = re.compile(r"다음\s?(?:주|시간|번|방문|진료|치료)|[월화수목금토일]요일에\s?(?:오|뵙)")
_ADHERENCE = re.compile(r"(?:운동|스트레칭|홈\s?운동|숙제).{0,12}(?:했|못\s?했|안\s?했|하고\s?있|빠졌|꾸준)")
_LIMIT = re.compile(r"(?:힘들|어렵|못\s?하|불편|안\s?돼|안\s?되)")
_GOAL = re.compile(r"(?:싶어요|싶습니다|목표)")


def _lat(text: str) -> str:
    if BILATERAL_RE.search(text) or (LEFT_RE.search(text) and RIGHT_RE.search(text)):
        return "BILATERAL"
    if LEFT_RE.search(text):
        return "LEFT"
    if RIGHT_RE.search(text):
        return "RIGHT"
    return "NOT_STATED"


def extract_segment(index: int, speaker: str, text: str) -> list[dict[str, Any]]:
    t = text.strip()
    if not t:
        return []
    spk = speaker if speaker in ("PATIENT", "THERAPIST") else "UNKNOWN"
    body = _BODY.search(t)
    score = _SCORE.search(SCALE_RE.sub(" ", t))
    base = {
        "statement": t[:300],
        "bodyPart": body.group(0) if body else None,
        "laterality": _lat(t),
        "negated": bool(NEGATION_RE.search(t)),
        "painScore": None,
        "speaker": spk,
        "evidence": [{"segmentIndex": index, "quote": t[:300]}],
    }
    if speaker == "THERAPIST":
        if _FOLLOW.search(t):
            return [{**base, "category": "FOLLOW_UP"}]
        if _INSTRUCT.search(t):
            return [{**base, "category": "THERAPIST_INSTRUCTION"}]
        return []
    if _PAIN.search(t):
        return [{**base, "category": "PAIN", "painScore": int(score.group(1)) if score else None}]
    if _ADHERENCE.search(t):
        return [{**base, "category": "HOME_EXERCISE_ADHERENCE"}]
    if _GOAL.search(t):
        return [{**base, "category": "PATIENT_GOAL"}]
    if _LIMIT.search(t) and body:
        return [{**base, "category": "FUNCTIONAL_LIMITATION"}]
    return []


def extract_from_rendered(user_message: str) -> list[dict[str, Any]]:
    """Prompt의 <transcript> 구역 줄을 읽어 후보를 만든다(Mock Provider 전용)."""
    out: list[dict[str, Any]] = []
    inside = False
    for line in user_message.splitlines():
        if line.strip() == "<transcript>":
            inside = True
            continue
        if line.strip() == "</transcript>":
            break
        if not inside:
            continue
        m = _LINE.match(line)
        if m:
            out.extend(extract_segment(int(m.group(1)), m.group(2), m.group(3)))
    return out[:40]
