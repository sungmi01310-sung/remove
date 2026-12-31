"""Evidence Aggregator — LLM 없이 규칙으로 근거를 합친다. 원본 기록은 바꾸지 않는다."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from app.agents.errors import AgentError
from app.schemas.agent import AgentEvidence

KST = ZoneInfo("Asia/Seoul")
PERIOD_DAYS = {
    "LAST_7_DAYS": 7,
    "LAST_14_DAYS": 14,
    "LAST_30_DAYS": 30,
    "LAST_90_DAYS": 90,
    "LAST_180_DAYS": 180,
    "LAST_365_DAYS": 365,
}
MEASUREMENTS = {"POSTURE_MEASUREMENT", "MOTION_MEASUREMENT", "GAIT_MEASUREMENT"}
# 기간과 무관하게 볼 수 있는 근거(집계·문서)
_UNDATED = {"KNOWLEDGE_DOCUMENT", "PATIENT_RECORD"}
UNCONFIRMED = {"NOT_REVIEWED", "REJECTED", "DRAFT", "PENDING"}
BAD_QUALITY = {"INSUFFICIENT", "UNAVAILABLE", "INVALID"}


def period_range(period: str, today: str) -> tuple[date, date]:
    end = date.fromisoformat(today)
    return end - timedelta(days=PERIOD_DAYS[period] - 1), end


def local_date(ts: str) -> date:
    return datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone(KST).date()


@dataclass
class Aggregate:
    kept: list[AgentEvidence]
    experimental: list[AgentEvidence]
    excluded: dict[str, int] = field(default_factory=dict)
    conflicts: list[dict[str, object]] = field(default_factory=list)


def aggregate(
    items: list[AgentEvidence],
    unavailable: dict[str, str],
    *,
    scope_ref: str,
    period: str,
    today: str,
    include_experimental: bool,
) -> Aggregate:
    excluded: dict[str, int] = defaultdict(int)
    for state in unavailable.values():
        excluded["SOURCE_CHANGED" if state == "STALE" else "SOURCE_ACCESS_REVOKED"] += 1

    # 다른 환자·기관 범위의 근거가 하나라도 섞이면 골라내지 않고 실행을 끝낸다
    if any(e.scope_ref != scope_ref for e in items):
        raise AgentError("AGENT_CONTEXT_INVALID")

    start, end = period_range(period, today)
    seen: dict[tuple[object, ...], AgentEvidence] = {}
    for e in sorted(items, key=lambda x: x.evidence_id):
        if e.review_status in UNCONFIRMED:
            excluded["NOT_REVIEWED"] += 1
            continue
        if e.type in MEASUREMENTS and e.quality_status in BAD_QUALITY:
            excluded["LOW_QUALITY"] += 1
            continue
        if e.recorded_at and e.type not in _UNDATED and not start <= local_date(e.recorded_at) <= end:
            excluded["OUT_OF_PERIOD"] += 1
            continue
        if e.experimental and not include_experimental:
            excluded["EXPERIMENTAL_MODEL"] += 1
            continue
        # 같은 원본의 같은 항목: 비교 계산이 붙은 쪽, 그다음 최신 버전을 남긴다
        key = (e.type, e.source_id, e.metric_id, e.segment_index, e.chunk_id, e.quote if e.metric_id is None else None)
        prev = seen.get(key)
        if prev is None:
            seen[key] = e
            continue
        excluded["DUPLICATE"] += 1
        rank = lambda x: (x.calculation is not None, x.source_version, x.evidence_id)  # noqa: E731
        if prev.unit == e.unit and rank(e) > rank(prev):
            seen[key] = e
    kept = sorted(seen.values(), key=lambda e: (e.type, e.recorded_at or "", e.evidence_id))
    return Aggregate(
        kept=[e for e in kept if not e.experimental],
        experimental=[e for e in kept if e.experimental],
        excluded=dict(sorted(excluded.items())),
        conflicts=find_conflicts(kept),
    )


def find_conflicts(items: list[AgentEvidence]) -> list[dict[str, object]]:
    """같은 시각·같은 지표인데 값이나 단위가 다른 측정. 어느 쪽이 맞는지 정하지 않고 함께 표시한다."""
    groups: dict[tuple[object, ...], list[AgentEvidence]] = defaultdict(list)
    for e in items:
        if e.type in MEASUREMENTS and e.metric_id and e.recorded_at and e.value is not None and not e.experimental:
            groups[(e.type, e.metric_id, e.recorded_at)].append(e)
    out: list[dict[str, object]] = []
    for g in groups.values():
        if len(g) < 2:
            continue
        reason = (
            "UNIT_MISMATCH"
            if len({e.unit for e in g}) > 1
            else "VALUE_MISMATCH"
            if len({round(e.value or 0.0, 3) for e in g}) > 1
            else None
        )
        if reason:
            out.append({"evidenceIds": [e.evidence_id for e in g], "reason": reason})
    return out
