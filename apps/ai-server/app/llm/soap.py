"""검증된 사실 → SOAP 초안(결정적 조립, LLM 미사용).

- S: 환자가 말한 증상·통증·기능·일상·홈운동·목표·언급된 약
- O: 상담 중 수행 운동·치료사 관찰·말로 언급된 측정값
- A: 치료사가 직접 말한 평가만. 시스템이 평가를 만들지 않는다 → 없으면 NOT_DOCUMENTED(확인 필요)
- P: 치료사가 말한 안내·다음 일정만. 계획을 새로 만들거나 바꾸지 않는다
같은 입력이면 항상 같은 결과(근거 세그먼트 순서로 정렬).
"""

from __future__ import annotations

from typing import Any

SECTION_OF: dict[str, str] = {
    "CHIEF_COMPLAINT": "subjective",
    "SYMPTOM": "subjective",
    "PAIN": "subjective",
    "FUNCTIONAL_LIMITATION": "subjective",
    "DAILY_ACTIVITY": "subjective",
    "HOME_EXERCISE_ADHERENCE": "subjective",
    "PATIENT_GOAL": "subjective",
    "MEDICATION_MENTIONED": "subjective",
    "EXERCISE_PERFORMED": "objective",
    "THERAPIST_OBSERVATION": "objective",
    "MEASUREMENT_STATED": "objective",
    "THERAPIST_ASSESSMENT_STATED": "assessment",
    "THERAPIST_INSTRUCTION": "plan",
    "FOLLOW_UP": "plan",
}
SECTIONS = ("subjective", "objective", "assessment", "plan")


def item_text(fact: dict[str, Any]) -> str:
    text = str(fact["statement"]).strip()
    score = fact.get("painScore")
    if score is not None and str(score) not in text:
        text = f"{text} (통증 점수 {score}/10, 원문 기준)"
    return text[:600]


def build_soap(facts: list[dict[str, Any]]) -> dict[str, Any]:
    buckets: dict[str, list[dict[str, Any]]] = {s: [] for s in SECTIONS}
    ordered = sorted(facts, key=lambda f: (min(e["segmentIndex"] for e in f["evidence"]), f["factId"]))
    for f in ordered:
        buckets[SECTION_OF[f["category"]]].append(
            {
                "text": item_text(f),
                "factIds": [f["factId"]],
                "evidence": f["evidence"],
                "needsReview": f["validationStatus"] == "NEEDS_REVIEW",
            }
        )
    return {s: {"status": "DOCUMENTED" if buckets[s] else "NOT_DOCUMENTED", "items": buckets[s]} for s in SECTIONS}
