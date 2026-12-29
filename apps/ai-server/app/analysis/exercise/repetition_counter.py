"""Exercise Repetition Counter — 분석 구간마다 상태 머신을 실행해 반복 후보를 모은다.

- 단순히 경계값을 넘을 때마다 세지 않는다: FSM + Hysteresis + Dwell + 최소 진폭 + 최소/최대 반복 시간 + 관측 비율.
- repetitionCount는 COMPLETED 후보만 센다. 짧은 구간(SHORT_SEGMENT)은 반복 분석에서 제외하되 구간 경계로 취급한다
  (그 앞 구간에서 진행 중이던 반복은 INTERRUPTED).
- 입력 각도는 Smoothing된 Primary Metric이며 s = sign·각도 공간으로 바꿔 실행한다.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.analysis.exercise.registry import ExerciseAnalysisDefinition
from app.analysis.exercise.state_machine import FsmConfig, RepCandidate, RepetitionStateMachine, Transition
from app.analysis.exercise.time_series import Segment


@dataclass
class CountingResult:
    candidates: list[RepCandidate]
    transitions: list[Transition]
    analyzed_segment_ids: list[int]


def fsm_config(d: ExerciseAnalysisDefinition) -> FsmConfig:
    se, sx, tx, te = d.excursion_thresholds()
    return FsmConfig(
        start_enter=se,
        start_exit=sx,
        target_exit=tx,
        target_enter=te,
        min_dwell_ms=d.min_dwell_ms,
        min_amplitude=d.min_amplitude_deg,
        min_rep_duration_ms=d.min_rep_duration_ms,
        max_rep_duration_ms=d.max_rep_duration_ms,
        min_observation_coverage=d.min_observation_coverage,
    )


def count_repetitions(
    d: ExerciseAnalysisDefinition, segments: list[Segment], smoothed: dict[int, NDArray[np.float64]]
) -> CountingResult:
    fsm = RepetitionStateMachine(fsm_config(d))
    sign = d.direction_sign
    candidates: list[RepCandidate] = []
    analyzed: list[int] = []
    for k, seg in enumerate(segments):
        last = k == len(segments) - 1
        if not seg.analyzable:
            # 짧은 구간은 분석하지 않는다. 앞 구간은 last=False로 끝났으므로 진행 중 반복은 이미 INTERRUPTED 처리됨
            continue
        analyzed.append(seg.segment_id)
        s = sign * smoothed[seg.segment_id]
        candidates.extend(fsm.run_segment(seg.segment_id, seg.t, s, seg.observed, last=last))
    return CountingResult(candidates=candidates, transitions=fsm.transitions, analyzed_segment_ids=analyzed)
