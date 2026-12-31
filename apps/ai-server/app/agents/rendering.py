"""근거 값으로 문장·확인 항목을 만드는 규칙(LLM 없음).

숫자는 근거에 있는 값과 서버가 계산한 변화량만 쓴다. 좋아졌다·나빠졌다는 평가는 하지 않는다.
측정하지 못한 값(null)은 0이 아니라 '값 없음'으로 쓴다.
"""

from __future__ import annotations

from typing import Any

from app.agents.evidence import MEASUREMENTS, Aggregate, local_date
from app.schemas.agent import AgentEvidence

_UNIT = {
    "deg": "°",
    "count": "회",
    "times": "회",
    "records": "건",
    "ms": "ms",
    "steps_per_min": "걸음/분",
    "percent": "%",
    "ratio": "",
    "normalized_coordinate": "",
    "score": "점",
    "seconds": "초",
    "minutes": "분",
}
# 반올림: 각도·시간·비율 모두 저장된 값을 소수 둘째 자리까지만 표시한다(계산은 저장된 값으로 서버가 한다)
DECIMALS = 2


def fmt(value: float | None, unit: str | None, *, signed: bool = False) -> str:
    if value is None:
        return "값 없음"
    v = round(value, DECIMALS)
    text = f"{v:+.{DECIMALS}f}" if signed else f"{v:.{DECIMALS}f}"
    text = text.rstrip("0").rstrip(".")
    if text in ("+0", "-0", "0", ""):
        text = "0"
    return text + _UNIT.get(unit or "", f" {unit}" if unit else "")


def day(ts: str | None) -> str:
    return local_date(ts).isoformat() if ts else "날짜 없음"


def comparison_text(e: AgentEvidence) -> str:
    c = e.calculation
    if c is None:
        raise ValueError("calculation is required")
    text = (
        f"{e.label}: {day(c.previous_recorded_at)} {fmt(c.previous_value, e.unit)} → "
        f"{day(e.recorded_at)} {fmt(c.latest_value, e.unit)}, 변화량 {fmt(c.delta, e.unit, signed=True)}"
    )
    if c.relative_change is not None:
        text += f" ({fmt(c.relative_change * 100, 'percent', signed=True)})"
    return text + (". 측정 조건이 달라 참고용입니다" if c.comparability == "COMPARISON_LIMITED" else "")


def rule_text(e: AgentEvidence) -> str:
    if e.calculation is not None:
        return comparison_text(e)
    if e.type == "PATIENT_RECORD":
        if e.value is not None:
            return f"{e.label}: {fmt(e.value, e.unit)}"
        return f"{e.label}: {e.quote or day(e.recorded_at)}"
    if e.type in MEASUREMENTS or e.type == "EXERCISE_RECORD":
        tail = f": {fmt(e.value, e.unit)}" if e.metric_id else ""
        if e.quote:
            tail += f" ({e.quote})" if tail else f": {e.quote}"
        return f"{day(e.recorded_at)} {e.label}{tail}"
    if e.type == "KNOWLEDGE_DOCUMENT":
        where = " > ".join(e.section_path[-2:])
        return f"{e.label}{f' ({where})' if where else ''}: {clip(e.quote or '')}"
    return f"{day(e.recorded_at)} {speaker_label(e)}: {clip(e.quote or e.label)}"


def clip(text: str, limit: int = 380) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def speaker_label(e: AgentEvidence) -> str:
    return {
        "PATIENT_REPORTED": "환자 발언",
        "THERAPIST_OBSERVED": "치료사 관찰 기록",
        "THERAPIST_DOCUMENTED": "치료사 기록",
        "MEASURED_RESULT": "측정 결과",
    }.get(e.attribution, "화자 미확인")


def section_of(e: AgentEvidence) -> str:
    if e.experimental:
        return "EXPERIMENTAL_REFERENCE"
    if e.calculation is not None:
        return "MEASUREMENT_COMPARISON"
    return {
        "PATIENT_RECORD": "DATA_QUALITY" if (e.metric_id or "").startswith("PENDING_") else "RECORD_OVERVIEW",
        "EXERCISE_RECORD": "EXERCISE_HISTORY",
        "REVIEWED_TRANSCRIPT": "CONSULTATION_RECORD",
        "CONFIRMED_SOAP": "SOAP_RECORD",
        "KNOWLEDGE_DOCUMENT": "KNOWLEDGE",
    }.get(e.type, "MEASUREMENT_HISTORY")


SECTION_ORDER = (
    "RECORD_OVERVIEW",
    "MEASUREMENT_COMPARISON",
    "MEASUREMENT_HISTORY",
    "EXERCISE_HISTORY",
    "CONSULTATION_RECORD",
    "SOAP_RECORD",
    "KNOWLEDGE",
    "DATA_QUALITY",
    "CHECKLIST",
    "EXPERIMENTAL_REFERENCE",
)
TEXT_TYPES = {"REVIEWED_TRANSCRIPT", "CONFIRMED_SOAP"}
_KIND_LABEL = {
    "POSTURE": "자세 측정",
    "GAIT": "보행 측정",
    "MOTION": "운동 동작 분석",
    "EXERCISE_PLAN": "운동 계획",
    "EXERCISE_LOG": "운동 수행 기록",
    "CONSULTATION": "상담 기록",
    "TRANSCRIPT": "확정 전사본",
    "SOAP": "확정 치료 일지",
    "KNOWLEDGE": "업무 문서",
}


def missing_text(kind: str, reason: str) -> str:
    name = _KIND_LABEL.get(kind, kind)
    return {
        "NO_RECORD": f"{name}: 기간 안에 기록이 없습니다",
        "NOT_REVIEWED": f"{name}: 치료사 검토 전 기록만 있어 제외했습니다",
        "ONLY_ONE_RECORD": f"{name}: 기록이 1건뿐이라 비교할 수 없습니다",
        "NOT_COMPARABLE": f"{name}: 측정 조건이 달라 비교할 수 없습니다",
        "TOOL_FAILED": f"{name}: 조회에 실패해 기록이 있는지 확인하지 못했습니다",
    }[reason]


def rule_claims(agg: Aggregate, *, include_text: bool) -> list[dict[str, Any]]:
    """규칙 문장. 전사·일지 원문은 LLM이 정리하는 의도에서는 뺀다(중복 방지)."""
    out = []
    for e in [*agg.kept, *agg.experimental]:
        if e.type in TEXT_TYPES and not include_text:
            continue
        out.append(
            {
                "section": section_of(e),
                "text": rule_text(e)[:600],
                "evidenceIds": [e.evidence_id],
                "origin": "RULE",
            }
        )
    return out


def checklist(agg: Aggregate, missing: list[dict[str, Any]], failures: list[dict[str, str]]) -> list[dict[str, Any]]:
    """기록에서 확인할 항목. 치료 방법을 권하는 문장은 만들지 않는다."""
    items: list[tuple[str, list[str]]] = []
    limited = [e.evidence_id for e in agg.kept if e.calculation and e.calculation.comparability == "COMPARISON_LIMITED"]
    if limited:
        items.append(("이전 측정과 촬영 방향·측정 조건이 같은지 확인", limited))
    low = [e.evidence_id for e in agg.kept if e.type in MEASUREMENTS and e.quality_status not in (None, "GOOD", "OK")]
    if low:
        items.append(("측정 품질 제한이 있는 기록을 원본 화면에서 확인", low[:12]))
    for m in missing:
        if m["reason"] != "TOOL_FAILED":
            items.append((missing_text(m["kind"], m["reason"]) + " — 기록 여부 확인", []))
    if failures:
        items.append(("조회하지 못한 기록을 원본 화면에서 직접 확인", []))
    reported = [e.evidence_id for e in agg.kept if e.attribution == "PATIENT_REPORTED" and e.type in TEXT_TYPES]
    if reported:
        items.append(("상담에서 환자가 말한 내용의 현재 상태를 치료사가 다시 확인", reported[:12]))
    pending = [e.evidence_id for e in agg.kept if (e.metric_id or "").startswith("PENDING_") and (e.value or 0) > 0]
    if pending:
        items.append(("아직 검토하지 않은 전사·일지·분석 결과 확인", pending))
    return [{"section": "CHECKLIST", "text": t, "evidenceIds": ids, "origin": "RULE"} for t, ids in items]
