"""반복 동작 Finite State Machine — Hysteresis + Dwell Time(실제 시간) (문서 68).

상태:
    UNINITIALIZED  시작 구간 미확인(영상이 운동 중간에서 시작해도 바로 세지 않음)
    READY          시작 구간이 minDwellMs 동안 관찰됨
    MOVING_UP      시작 구간 이탈(s > startExit) — 목표 방향으로 이동 중
    TOP_REACHED    목표 구간(s ≥ targetEnter)이 minDwellMs 동안 관찰됨
    MOVING_DOWN    목표 구간 이탈(s < targetExit) — 시작 구간으로 복귀 중
    COMPLETED      복귀 구간(s ≤ startEnter) minDwellMs 확인 + 진폭·시간·관측 조건 통과 → 1회 (일시 상태, 곧 READY)
    INTERRUPTED    긴 공백·관측 품질 문제로 판단 불가. 새 시작 구간이 확인되어야 다시 분석

s 공간: s = sign·각도(sign = +1 INCREASING, −1 DECREASING). 경계값은 항상
    startEnter < startExit < targetExit < targetEnter
이므로 하나의 상태 머신으로 두 방향을 처리한다.

Hysteresis: 진입값과 이탈값을 다르게 두어 경계 근처 노이즈로 상태가 반복 전환되지 않게 한다.
Dwell Time: 프레임 수가 아니라 '구간 안에서 처음 관찰된 실제 관측 시각 ~ 마지막 실제 관측 시각'.
    - 보간 프레임은 Dwell을 시작하거나 확정하지 않는다(끊지도 않음).
    - 구간 경계(긴 공백)를 넘지 않으므로 공백 시간이 Dwell로 인정되지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum

import numpy as np
from numpy.typing import NDArray


class State(StrEnum):
    UNINITIALIZED = "UNINITIALIZED"
    READY = "READY"
    MOVING_UP = "MOVING_UP"
    TOP_REACHED = "TOP_REACHED"
    MOVING_DOWN = "MOVING_DOWN"
    COMPLETED = "COMPLETED"
    INTERRUPTED = "INTERRUPTED"


ACTIVE_STATES = frozenset({State.MOVING_UP, State.TOP_REACHED, State.MOVING_DOWN})


@dataclass(frozen=True)
class Transition:
    t_ms: float
    segment_id: int
    from_state: str
    to_state: str
    reason: str


@dataclass
class RepCandidate:
    """상태 머신이 찾은 반복 후보. 위치(pos)는 구간 배열 인덱스."""

    segment_id: int
    start_pos: int
    end_pos: int
    peak_pos: int
    status: str  # COMPLETED | PARTIAL | INTERRUPTED | REJECTED_BY_ANALYSIS_RULE
    reasons: list[str] = field(default_factory=list)
    top_first_t: float | None = None
    top_last_t: float | None = None
    observation_coverage: float | None = None


@dataclass(frozen=True)
class FsmConfig:
    start_enter: float
    start_exit: float
    target_exit: float
    target_enter: float
    min_dwell_ms: float
    min_amplitude: float
    min_rep_duration_ms: float
    max_rep_duration_ms: float
    min_observation_coverage: float

    def __post_init__(self) -> None:
        if not self.start_enter < self.start_exit < self.target_exit < self.target_enter:
            raise ValueError("FSM thresholds must satisfy startEnter < startExit < targetExit < targetEnter")


class RepetitionStateMachine:
    """구간 단위로 실행한다. 구간이 바뀌면 진행 중 반복은 INTERRUPTED(마지막 구간이면 PARTIAL)."""

    def __init__(self, cfg: FsmConfig) -> None:
        self.cfg = cfg
        self.state = State.UNINITIALIZED
        self.transitions: list[Transition] = []

    # ── 내부 도우미 ──
    def _go(self, t: float, seg: int, to: State, reason: str) -> None:
        if to != self.state:
            self.transitions.append(Transition(float(t), seg, self.state.value, to.value, reason))
            self.state = to

    def run_segment(
        self,
        segment_id: int,
        t: NDArray[np.float64],
        s: NDArray[np.float64],
        observed: NDArray[np.bool_],
        *,
        last: bool,
    ) -> list[RepCandidate]:
        c = self.cfg
        out: list[RepCandidate] = []
        n = int(s.size)
        if n == 0:
            return out
        # 새 구간: 이전 구간에서 진행 중이던 반복은 이미 종료 처리됨. 시작 구간을 다시 확인해야 함
        if self.state not in (State.UNINITIALIZED, State.INTERRUPTED):
            self._go(t[0], segment_id, State.UNINITIALIZED, "NEW_SEGMENT")
        run_first_t: float | None = None  # 현재 Dwell 런의 첫 실제 관측 시각
        run_first_pos: int | None = None
        last_rest_pos = 0  # READY에서 s ≤ startExit 였던 마지막 위치(반복 시작 경계)
        rep_start = rep_peak = 0
        rep_min = rep_max = 0.0
        top_first: float | None = None
        top_last: float | None = None

        def reset_run() -> None:
            nonlocal run_first_t, run_first_pos
            run_first_t = None
            run_first_pos = None

        def dwell_ok(i: int) -> bool:
            """i가 실제 관측이면 런을 시작/연장하고 Dwell 충족 여부를 반환."""
            nonlocal run_first_t, run_first_pos
            if not observed[i]:
                return False
            if run_first_t is None:
                run_first_t, run_first_pos = float(t[i]), i
            return float(t[i]) - run_first_t >= c.min_dwell_ms

        def finish(i_end: int, status: str, reasons: list[str]) -> RepCandidate:
            seg_obs = observed[rep_start : i_end + 1]
            cov = float(seg_obs.mean()) if seg_obs.size else None
            return RepCandidate(segment_id, rep_start, i_end, rep_peak, status, reasons, top_first, top_last, cov)

        def begin_rep(i: int) -> None:
            nonlocal rep_start, rep_peak, rep_min, rep_max, top_first, top_last
            rep_start = last_rest_pos
            window = s[rep_start : i + 1]
            rep_min = float(np.min(window))
            rep_max = float(np.max(window))
            rep_peak = rep_start + int(np.argmax(window))
            top_first = top_last = None

        for i in range(n):
            si = float(s[i])
            ti = float(t[i])
            if self.state in ACTIVE_STATES:
                if si > rep_max:
                    rep_max, rep_peak = si, i
                rep_min = min(rep_min, si)
                if ti - float(t[rep_start]) > c.max_rep_duration_ms:
                    out.append(finish(i, "REJECTED_BY_ANALYSIS_RULE", ["REP_TOO_LONG"]))
                    reset_run()
                    self._go(ti, segment_id, State.UNINITIALIZED, "REP_TOO_LONG")
                    continue

            if self.state in (State.UNINITIALIZED, State.INTERRUPTED):
                if si <= c.start_enter:
                    if dwell_ok(i):
                        last_rest_pos = i
                        self._go(ti, segment_id, State.READY, "START_ZONE_DWELL")
                else:
                    reset_run()
                continue

            if self.state == State.READY:
                if si <= c.start_exit:
                    last_rest_pos = i
                    continue
                begin_rep(i)
                reset_run()
                self._go(ti, segment_id, State.MOVING_UP, "START_EXIT_CROSSED")
                # 같은 샘플이 바로 목표 구간일 수 있으므로 MOVING_UP 처리로 이어진다

            if self.state == State.MOVING_UP:
                if si >= c.target_enter:
                    if observed[i]:
                        top_first = ti if top_first is None else top_first
                        top_last = ti
                    if dwell_ok(i):
                        reset_run()
                        self._go(ti, segment_id, State.TOP_REACHED, "TARGET_ZONE_DWELL")
                    continue
                reset_run()
                if si <= c.start_enter:
                    amplitude = rep_max - rep_min
                    if amplitude >= c.min_amplitude:
                        out.append(finish(i, "PARTIAL", ["TARGET_ZONE_NOT_CONFIRMED"]))
                    self._go(ti, segment_id, State.UNINITIALIZED, "RETURNED_WITHOUT_TARGET")
                    if dwell_ok(i):  # dwell 0이면 즉시 READY
                        last_rest_pos = i
                        self._go(ti, segment_id, State.READY, "START_ZONE_DWELL")
                continue

            if self.state == State.TOP_REACHED:
                if si >= c.target_enter and observed[i]:
                    top_last = ti
                if si >= c.target_exit:
                    continue
                reset_run()
                self._go(ti, segment_id, State.MOVING_DOWN, "TARGET_EXIT_CROSSED")

            if self.state == State.MOVING_DOWN:
                if si >= c.target_enter:
                    # 다시 목표 구간으로 올라감(경계 노이즈) — 횟수 증가 없이 TOP 상태로 복귀
                    reset_run()
                    if observed[i]:
                        top_last = ti
                    self._go(ti, segment_id, State.TOP_REACHED, "TARGET_REENTERED")
                    continue
                if si <= c.start_enter:
                    if dwell_ok(i):
                        end_pos = int(run_first_pos if run_first_pos is not None else i)
                        rep = finish(end_pos, "COMPLETED", [])
                        reasons = self._validate(t, s, rep)
                        if reasons:
                            rep.status = "REJECTED_BY_ANALYSIS_RULE"
                            rep.reasons = reasons
                        self._go(ti, segment_id, State.COMPLETED, "RETURN_ZONE_DWELL")
                        out.append(rep)
                        reset_run()
                        last_rest_pos = i
                        self._go(ti, segment_id, State.READY, "REP_FINALIZED")
                else:
                    reset_run()
                continue

        if self.state in ACTIVE_STATES:
            if last:
                out.append(finish(n - 1, "PARTIAL", ["RECORDING_ENDED_DURING_REPETITION"]))
                self._go(t[-1], segment_id, State.UNINITIALIZED, "RECORDING_ENDED")
            else:
                out.append(finish(n - 1, "INTERRUPTED", ["SEGMENT_BREAK_DURING_REPETITION"]))
                self._go(t[-1], segment_id, State.INTERRUPTED, "SEGMENT_BREAK")
        elif not last and self.state == State.READY:
            self._go(t[-1], segment_id, State.INTERRUPTED, "SEGMENT_BREAK")
        return out

    def _validate(self, t: NDArray[np.float64], s: NDArray[np.float64], rep: RepCandidate) -> list[str]:
        c = self.cfg
        reasons: list[str] = []
        window = s[rep.start_pos : rep.end_pos + 1]
        amplitude = float(np.max(window) - np.min(window))
        if amplitude < c.min_amplitude:
            reasons.append("AMPLITUDE_BELOW_MINIMUM")
        duration = float(t[rep.end_pos] - t[rep.start_pos])
        if duration < c.min_rep_duration_ms:
            reasons.append("REP_TOO_SHORT")
        if duration > c.max_rep_duration_ms:
            reasons.append("REP_TOO_LONG")
        if rep.observation_coverage is None or rep.observation_coverage < c.min_observation_coverage:
            reasons.append("INSUFFICIENT_OBSERVATION")
        if rep.top_first_t is None:
            reasons.append("TARGET_ZONE_NOT_OBSERVED")
        return reasons
