"""Repetition Segmentation — 반복 후보 → 반복 동작별 결과(시간 구간·각도·각속도·관측 품질).

- 모든 반복 구간은 시간 순서이고 서로 겹치지 않아야 한다. 위반은 알고리즘 불변식 오류(SegmentationError).
- 각도 값은 Metric 원래 공간(굽힘 추정값 등)으로 보고한다. 기준은 Smoothed이며 Raw(실제 관측만) 범위를 함께 둔다.
- repetitionCount는 COMPLETED만 센다(countedNumber 1..n).
  PARTIAL·INTERRUPTED·REJECTED_BY_ANALYSIS_RULE은 목록에만 남는다.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import NDArray

from app.analysis.exercise.exceptions import SegmentationError
from app.analysis.exercise.state_machine import RepCandidate
from app.analysis.exercise.time_series import Segment

FloatArray = NDArray[np.float64]


def _f(x: float | None) -> float | None:
    if x is None:
        return None
    v = float(x)
    return v if np.isfinite(v) else None


def _mean_finite(v: FloatArray) -> float | None:
    v = v[np.isfinite(v)]
    return float(np.mean(v)) if v.size else None


def build_repetitions(
    candidates: list[RepCandidate],
    segments: dict[int, Segment],
    smoothed: dict[int, FloatArray],
    velocity: dict[int, FloatArray],
) -> list[dict[str, Any]]:
    reps: list[dict[str, Any]] = []
    for c in sorted(candidates, key=lambda r: (segments[r.segment_id].t[r.start_pos], r.segment_id)):
        seg = segments[c.segment_id]
        t = seg.t
        if not (0 <= c.start_pos <= c.peak_pos <= c.end_pos < t.size):
            raise SegmentationError("repetition positions out of order")
        sl = slice(c.start_pos, c.end_pos + 1)
        y = smoothed[c.segment_id][sl]
        raw_obs = seg.raw[sl][seg.observed[sl]]
        vel = velocity[c.segment_id]
        started, peak, ended = float(t[c.start_pos]), float(t[c.peak_pos]), float(t[c.end_pos])
        ascent_v = vel[c.start_pos + 1 : c.peak_pos + 1]
        descent_v = vel[c.peak_pos + 1 : c.end_pos + 1]
        all_v = vel[c.start_pos + 1 : c.end_pos + 1]
        abs_v = np.abs(all_v[np.isfinite(all_v)])
        missing = int((~seg.observed[sl]).sum())
        flags = list(c.reasons)
        if missing:
            flags.append("INTERPOLATED_FRAME")
        if c.status == "INTERRUPTED":
            flags.append("INTERRUPTED_REPETITION")
        hold = (c.top_last_t - c.top_first_t) if c.top_first_t is not None and c.top_last_t is not None else None
        reps.append(
            {
                "repetitionIndex": len(reps) + 1,
                "countedNumber": None,
                "status": c.status,
                "segmentId": c.segment_id,
                "startedAtMs": started,
                "peakAtMs": peak,
                "endedAtMs": ended,
                "durationMs": ended - started,
                "ascentDurationMs": peak - started,
                "descentDurationMs": ended - peak,
                "peakHoldDurationMs": _f(hold),
                "minimumAngle": _f(np.min(y)),
                "maximumAngle": _f(np.max(y)),
                "observedAngleRange": _f(np.max(y) - np.min(y)),
                "rawObservedMinimumAngle": _f(np.min(raw_obs)) if raw_obs.size else None,
                "rawObservedMaximumAngle": _f(np.max(raw_obs)) if raw_obs.size else None,
                "meanAbsoluteAngularVelocity": _f(np.mean(abs_v)) if abs_v.size else None,
                "peakAngularVelocity": _f(np.max(abs_v)) if abs_v.size else None,
                "ascentMeanAngularVelocity": _mean_finite(ascent_v),
                "descentMeanAngularVelocity": _mean_finite(descent_v),
                "observationCoverage": _f(c.observation_coverage),
                "frameCount": int(c.end_pos - c.start_pos + 1),
                "missingFrameCount": missing,
                "qualityFlags": sorted(set(flags)),
            }
        )
    assert_non_overlapping(reps)
    n = 0
    for r in reps:
        if r["status"] == "COMPLETED":
            n += 1
            r["countedNumber"] = n
    return reps


def assert_non_overlapping(reps: list[dict[str, Any]]) -> None:
    prev_end = -np.inf
    for r in reps:
        if not r["startedAtMs"] <= r["peakAtMs"] <= r["endedAtMs"]:
            raise SegmentationError("repetition timestamps out of order")
        if r["startedAtMs"] < prev_end:
            raise SegmentationError("repetition segments overlap")
        prev_end = r["endedAtMs"]
