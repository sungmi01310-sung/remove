"""Step · Stride · Cadence · Stance/Swing Proxy · 변동성(문서 90).

모든 함수는 확정 이벤트 목록(시간 ms)만으로 계산한다 — 수학 Fixture로 직접 검증할 수 있다.

Step Count
    estimatedStepCount = 확정 INITIAL_CONTACT_PROXY 수(관측 구간 안에서 검출된 것만). 품질 부족이면 None.
Step Time(반대쪽 발의 연속 Contact, 같은 구간)
    LEFT_STEP_TIME  = 이전 RIGHT Contact → 현재 LEFT Contact
    RIGHT_STEP_TIME = 이전 LEFT Contact → 현재 RIGHT Contact
    같은 발 연속·다른 구간·범위 밖(공백·누락 의심)은 계산하지 않는다(사유 기록).
Stride Time = 같은 발 연속 Contact 사이 시간(같은 구간).
Cadence(STEPS_PER_MINUTE) = 60 × 유효 Step Interval 수 / 유효 Step Interval 총 시간(초).
    이벤트 수가 아니라 Interval 수를 쓴다. 관측 공백(다른 구간 사이)은 분모에 들어가지 않는다.
    유효 Interval < minStepIntervals 이면 None.
Stance/Swing Proxy(같은 발 IC1 < FO < IC2, 같은 구간, FO 정확히 1개)
    stance = FO − IC1, swing = IC2 − FO, stride = IC2 − IC1, % = 100 × stance/stride, 100 × swing/stride.
    임상적 체중 지지 측정이 아니다. 누락 구간을 채우지 않는다.
변동성: median·IQR·MAD·표본 표준편차(STEP 09 robust_summary 재사용),
    CV = 100 × std / mean — 표본 ≥ minCyclesForVariability 이고 mean > 0 일 때만. 아니면 None.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

from app.analysis.gait.registry import GaitConfig
from app.utils.statistics import robust_summary


@dataclass(frozen=True)
class Ev:
    event_id: str
    event_type: str  # INITIAL_CONTACT_PROXY | FOOT_OFF_PROXY
    side: str
    segment_id: int
    t_ms: float


@dataclass
class StepInterval:
    name: str  # LEFT_STEP_TIME | RIGHT_STEP_TIME
    side: str  # 끝(현재) Contact의 발
    segment_id: int
    start_event_id: str
    end_event_id: str
    start_ms: float
    end_ms: float
    duration_ms: float
    valid: bool
    reason: str | None


@dataclass
class Cycle:
    cycle_id: str
    side: str
    segment_id: int
    start_contact_event_id: str | None
    end_contact_event_id: str | None
    foot_off_event_id: str | None
    start_ms: float
    end_ms: float
    duration_ms: float | None
    status: str  # COMPLETE | PARTIAL | INTERRUPTED | LIMITED
    stride_time_valid: bool
    stance_ms: float | None = None
    swing_ms: float | None = None
    stance_percent: float | None = None
    swing_percent: float | None = None
    flags: list[str] = field(default_factory=list)


def _ics(events: list[Ev]) -> list[Ev]:
    return sorted([e for e in events if e.event_type == "INITIAL_CONTACT_PROXY"], key=lambda e: (e.segment_id, e.t_ms))


def step_intervals(events: list[Ev], cfg: GaitConfig) -> list[StepInterval]:
    out: list[StepInterval] = []
    ics = _ics(events)
    for a, b in zip(ics[:-1], ics[1:], strict=False):
        if a.segment_id != b.segment_id:
            continue  # 다른 구간 사이는 Interval이 아니다(관측 공백)
        dur = b.t_ms - a.t_ms
        name = f"{b.side}_STEP_TIME"
        reason = None
        if a.side == b.side:
            reason = "SAME_SIDE_CONSECUTIVE_CONTACT"
        elif dur < cfg.min_step_time_ms:
            reason = "STEP_TIME_BELOW_RANGE"
        elif dur > cfg.max_step_time_ms:
            reason = "STEP_TIME_ABOVE_RANGE_POSSIBLE_MISSED_EVENT"
        out.append(
            StepInterval(
                name, b.side, b.segment_id, a.event_id, b.event_id, a.t_ms, b.t_ms, dur, reason is None, reason
            )
        )
    return out


def cadence(intervals: list[StepInterval], cfg: GaitConfig) -> dict[str, Any]:
    valid = [s for s in intervals if s.valid]
    total_s = sum(s.duration_ms for s in valid) / 1000.0
    n = len(valid)
    value = 60.0 * n / total_s if n >= cfg.min_step_intervals and total_s > 0 else None
    mean_step = (total_s * 1000.0 / n) if n else None
    return {
        "unit": "STEPS_PER_MINUTE",
        "value": value,
        "validStepIntervalCount": n,
        "totalValidStepIntervalDurationMs": total_s * 1000.0 if n else None,
        "meanStepTimeMs": mean_step,
        "minimumRequiredIntervals": cfg.min_step_intervals,
        "unavailableReason": None if value is not None else "INSUFFICIENT_VALID_STEP_INTERVALS",
    }


def build_cycles(
    events: list[Ev],
    segments: list[tuple[int, float, float, str]],
    cfg: GaitConfig,
    stride_period_hint_ms: float | None = None,
) -> list[Cycle]:
    """segments: [(segmentId, startMs, endMs, startedBy)].

    같은 발 연속 Contact → Stride 후보, 앞뒤 잘린 부분 구간은 PARTIAL/INTERRUPTED.
    """
    out: list[Cycle] = []
    for side in ("LEFT", "RIGHT"):
        other = "RIGHT" if side == "LEFT" else "LEFT"
        for seg_id, s_start, s_end, started_by in segments:
            ics = sorted(
                [
                    e
                    for e in events
                    if e.side == side and e.segment_id == seg_id and e.event_type == "INITIAL_CONTACT_PROXY"
                ],
                key=lambda e: e.t_ms,
            )
            fos = [e for e in events if e.side == side and e.segment_id == seg_id and e.event_type == "FOOT_OFF_PROXY"]
            opp = [
                e
                for e in events
                if e.side == other and e.segment_id == seg_id and e.event_type == "INITIAL_CONTACT_PROXY"
            ]
            k = len([c for c in out if c.side == side])
            if not ics:
                continue
            # 시작이 잘린 부분 구간(첫 Contact 이전)
            first = ics[0]
            if first.t_ms > s_start:
                status = "INTERRUPTED" if started_by not in ("START",) else "PARTIAL"
                out.append(
                    Cycle(
                        f"{side[0]}-C{k:03d}",
                        side,
                        seg_id,
                        None,
                        first.event_id,
                        None,
                        s_start,
                        first.t_ms,
                        None,
                        status,
                        False,
                        flags=["START_TRUNCATED"],
                    )
                )
                k += 1
            for a, b in zip(ics[:-1], ics[1:], strict=False):
                dur = b.t_ms - a.t_ms
                between_fo = [f for f in fos if a.t_ms < f.t_ms < b.t_ms]
                between_opp = [o for o in opp if a.t_ms < o.t_ms < b.t_ms]
                flags: list[str] = []
                stride_ok = True
                if dur < cfg.min_stride_time_ms or dur > cfg.max_stride_time_ms:
                    flags.append("STRIDE_TIME_OUT_OF_RANGE")
                    stride_ok = False
                if stride_period_hint_ms and dur > cfg.stride_missed_event_ratio * stride_period_hint_ms:
                    flags.append("POSSIBLE_MISSED_EVENT")
                    stride_ok = False
                if len(between_opp) == 0:
                    flags.append("OPPOSITE_CONTACT_NOT_OBSERVED")
                elif len(between_opp) > 1:
                    flags.append("MULTIPLE_OPPOSITE_CONTACTS")
                    stride_ok = False
                fo = between_fo[0] if len(between_fo) == 1 else None
                if not between_fo:
                    flags.append("FOOT_OFF_NOT_DETECTED")
                elif len(between_fo) > 1:
                    flags.append("MULTIPLE_FOOT_OFF")
                status = "COMPLETE" if stride_ok and fo is not None else "LIMITED"
                cyc = Cycle(
                    f"{side[0]}-C{k:03d}",
                    side,
                    seg_id,
                    a.event_id,
                    b.event_id,
                    fo.event_id if fo else None,
                    a.t_ms,
                    b.t_ms,
                    dur,
                    status,
                    stride_ok,
                    flags=flags,
                )
                if status == "COMPLETE" and fo is not None:
                    cyc.stance_ms = fo.t_ms - a.t_ms
                    cyc.swing_ms = b.t_ms - fo.t_ms
                    cyc.stance_percent = 100.0 * cyc.stance_ms / dur
                    cyc.swing_percent = 100.0 * cyc.swing_ms / dur
                out.append(cyc)
                k += 1
            last = ics[-1]
            if last.t_ms < s_end:
                out.append(
                    Cycle(
                        f"{side[0]}-C{k:03d}",
                        side,
                        seg_id,
                        last.event_id,
                        None,
                        None,
                        last.t_ms,
                        s_end,
                        None,
                        "PARTIAL",
                        False,
                        flags=["END_TRUNCATED"],
                    )
                )
    return out


def stride_possible_missed(cycles: list[Cycle], cfg: GaitConfig) -> None:
    """같은 발 Stride 중앙값 대비 비정상적으로 긴 Stride를 POSSIBLE_MISSED_EVENT로 표시(값을 고치지 않음)."""
    for side in ("LEFT", "RIGHT"):
        durs = [c.duration_ms for c in cycles if c.side == side and c.stride_time_valid and c.duration_ms]
        if len(durs) < 3:
            continue
        med = float(np.median(durs))
        for c in cycles:
            if (
                c.side == side
                and c.stride_time_valid
                and c.duration_ms
                and c.duration_ms > cfg.stride_missed_event_ratio * med
            ):
                c.flags.append("POSSIBLE_MISSED_EVENT")
                c.stride_time_valid = False
                c.status = "LIMITED"
                c.stance_ms = c.swing_ms = c.stance_percent = c.swing_percent = None


def variability(values: list[float], cfg: GaitConfig, unit: str) -> dict[str, Any]:
    arr = np.asarray(values, dtype=np.float64)
    s = robust_summary(arr, outlier_min_samples=10**9)  # 이상치 제외 없이 원래 값 그대로 요약
    cv = None
    if s.valid_samples >= cfg.min_cycles_for_variability and s.mean and s.mean > 0 and s.std is not None:
        cv = 100.0 * s.std / s.mean
    return {
        "unit": unit,
        "sampleCount": s.valid_samples,
        "mean": s.mean,
        "median": s.median,
        "q1": s.q1,
        "q3": s.q3,
        "iqr": s.iqr,
        "mad": s.mad,
        "standardDeviation": s.std,
        "coefficientOfVariationPercent": cv,
        "minimumSamplesForCv": cfg.min_cycles_for_variability,
    }
