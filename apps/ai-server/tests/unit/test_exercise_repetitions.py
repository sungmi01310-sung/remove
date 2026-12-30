"""반복 인식 시나리오 01–14(합성 좌표 → 전체 엔진). 반복 기준은 DEMO_ENGINEERING_CONFIG(임상 기준 아님).

각 시나리오는 기대 반복 수·상태를 수학적으로 정할 수 있게 설계했다.
실제 MediaPipe 좌표(정지 이미지) 검증은 별도(tests/integration/test_exercise_real_static_landmarks.py).
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pytest

from app.analysis.exercise.engine import analyze_exercise_motion
from app.analysis.exercise.registry import demo_definition
from app.analysis.exercise.repetition_counter import fsm_config
from app.analysis.exercise.segmentation import assert_non_overlapping
from app.analysis.exercise.state_machine import RepetitionStateMachine
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput, ExerciseMotionAnalysisOutput
from tests.exercise_fixtures import demo_range, exercise_input, fake_refs, motion_frames, rep_profile
from tests.posture_fixtures import to_frame_arrays

EX = "ELBOW_FLEXION_EXTENSION"
FPS = 30.0
DT = 1000.0 / FPS


def run(frames: list[dict], exercise: str = EX, side: str = "LEFT", **inp_over: Any) -> dict[str, Any]:
    fa = to_frame_arrays(frames)
    inp = ExerciseMotionAnalysisInput.model_validate(exercise_input(exercise, side, fake_refs(1), **inp_over))
    out = analyze_exercise_motion(fa, inp, input_artifact_hash="0" * 64)
    ExerciseMotionAnalysisOutput.model_validate(out)  # 모든 시나리오 결과가 계약을 만족
    assert_non_overlapping(out["repetitions"])
    return out


def n_for(ms: float) -> int:
    return int(ms / DT) + 1


def statuses(out: dict) -> list[str]:
    return [r["status"] for r in out["repetitions"]]


def test_01_normal_five_repetitions() -> None:
    prof = rep_profile(10, 120)
    out = run(motion_frames(EX, "LEFT", prof, n=n_for(5 * prof.period + 800)))
    assert out["qualityStatus"] == "VALID"
    assert out["repetitionSummary"]["repetitionCount"] == 5
    assert statuses(out) == ["COMPLETED"] * 5
    assert [r["countedNumber"] for r in out["repetitions"]] == [1, 2, 3, 4, 5]
    for r in out["repetitions"]:
        assert r["maximumAngle"] == pytest.approx(120, abs=1.5)
        # 반복 구간 = 시작 구간 이탈 직전 ~ 복귀 Dwell 첫 샘플 → 반복 최솟값은 시작 구간 경계(≤ startExit 40) 이하
        assert 10 - 1.5 <= r["minimumAngle"] <= 40
        assert r["startedAtMs"] < r["peakAtMs"] < r["endedAtMs"]
        assert r["ascentDurationMs"] + r["descentDurationMs"] == pytest.approx(r["durationMs"])
    assert out["tempoSummary"]["completedRepetitionCount"] == 5
    # 세션 전체 범위는 휴식 자세까지 포함
    assert out["movementRangeSummary"]["smoothed"]["minimumAngle"] == pytest.approx(10, abs=1.5)
    assert out["movementRangeSummary"]["raw"]["minimumAngle"] == pytest.approx(10, abs=1e-6)
    assert out["movementRangeSummary"]["raw"]["maximumAngle"] == pytest.approx(120, abs=1e-6)


def test_02_partial_range_never_reaches_target_zone() -> None:
    prof = rep_profile(10, 75)  # 목표 진입 90 미만, 진폭 65 ≥ 45 → PARTIAL
    out = run(motion_frames(EX, "LEFT", prof, n=n_for(3 * prof.period + 800)))
    assert out["repetitionSummary"]["repetitionCount"] == 0
    assert out["repetitionSummary"]["partial"] == 3
    assert set(statuses(out)) == {"PARTIAL"}


def test_03_jitter_around_start_threshold_is_not_counted() -> None:
    # 시작 구간 경계(30~40) 근처의 작은 떨림: 히스테리시스로 반복이 생기지 않는다
    theta = lambda t: 35 + 8 * math.sin(2 * math.pi * t / 400.0)  # noqa: E731
    out = run(motion_frames(EX, "LEFT", theta, n=n_for(6000)))
    assert out["repetitionSummary"]["repetitionCount"] == 0
    assert out["repetitions"] == []


def test_04_too_fast_repetition_is_rejected() -> None:
    # 목표 구간 Dwell(200 ms)은 충족하되 시작 구간 이탈~복귀가 800 ms 미만
    prof = rep_profile(10, 120, rest_ms=600, up_ms=200, hold_ms=250, down_ms=200)
    out = run(motion_frames(EX, "LEFT", prof, n=n_for(3 * prof.period + 600)))
    assert out["repetitionSummary"]["repetitionCount"] == 0
    rej = [r for r in out["repetitions"] if r["status"] == "REJECTED_BY_ANALYSIS_RULE"]
    assert rej and all("REP_TOO_SHORT" in r["qualityFlags"] for r in rej)


def test_05_too_slow_repetition_is_rejected() -> None:
    prof = rep_profile(10, 120, rest_ms=800, up_ms=1000, hold_ms=16000, down_ms=1000)  # > 15 s
    out = run(motion_frames(EX, "LEFT", prof, n=n_for(prof.period + 800)))
    assert out["repetitionSummary"]["repetitionCount"] == 0
    assert any("REP_TOO_LONG" in r["qualityFlags"] for r in out["repetitions"])


def test_06_long_hold_at_top_counts_once() -> None:
    prof = rep_profile(10, 120, hold_ms=3000)
    out = run(motion_frames(EX, "LEFT", prof, n=n_for(2 * prof.period + 800)))
    assert out["repetitionSummary"]["repetitionCount"] == 2
    assert all(r["peakHoldDurationMs"] >= 2500 for r in out["repetitions"])


def test_07_short_dropouts_are_interpolated_and_still_counted() -> None:
    prof = rep_profile(10, 120)
    n = n_for(3 * prof.period + 800)
    drop = {i for i in range(n) if i % 15 in (3, 4)}  # 2프레임(≈100 ms 공백) 결측 반복
    out = run(motion_frames(EX, "LEFT", prof, n=n, drop=drop))
    assert out["repetitionSummary"]["repetitionCount"] == 3
    assert out["observationSummary"]["interpolatedFrames"] > 0
    assert "INTERPOLATED_FRAME" in out["qualityFlags"]
    assert out["timeSeries"]["interpolated"].count(True) == out["observationSummary"]["interpolatedFrames"]


def test_08_long_gap_mid_repetition_interrupts_it() -> None:
    prof = rep_profile(10, 120)
    times = [i * DT for i in range(n_for(prof.period + 800 + 1200))]  # 2번째 반복 상승 중 끊김
    gap_at = prof.period + 800 + 400
    times = [t if t < gap_at else t + 2000 for t in times]  # 2초 FRAME_GAP
    times += [times[-1] + DT * (k + 1) for k in range(n_for(prof.period + 800))]
    th = [prof(t if t < gap_at else t - 2000) for t in times]
    out = run(motion_frames(EX, "LEFT", th, times=times))
    assert out["observationSummary"]["segmentBreaks"]["FRAME_GAP"] == 1
    assert "INTERRUPTED" in statuses(out)
    assert out["repetitions"][0]["status"] == "COMPLETED"
    # 끊긴 반복은 이어 붙여 세지 않는다
    assert all(r["status"] != "COMPLETED" or r["segmentId"] in (0, 1) for r in out["repetitions"])


def test_09_recording_starting_mid_repetition_is_not_counted() -> None:
    prof = rep_profile(10, 120)
    offset = 800 + 1000 + 200  # 목표 구간 유지 중에 녹화 시작
    times = [i * DT for i in range(n_for(prof.period * 2))]
    th = [prof(t + offset) for t in times]
    out = run(motion_frames(EX, "LEFT", th, times=times))
    first = out["repetitions"][0] if out["repetitions"] else None
    assert first is None or first["startedAtMs"] > 1000  # 시작 구간을 보기 전 반복은 세지 않음
    assert out["repetitionSummary"]["repetitionCount"] == 1


def test_10_recording_ending_mid_repetition_is_partial() -> None:
    prof = rep_profile(10, 120)
    out = run(motion_frames(EX, "LEFT", prof, n=n_for(2 * prof.period + 800 + 1300)))
    assert out["repetitionSummary"]["repetitionCount"] == 2
    assert statuses(out)[-1] == "PARTIAL"


@pytest.mark.parametrize("noise_px", [0.5, 1.5])
def test_11_landmark_noise_does_not_change_count(noise_px: float) -> None:
    prof = rep_profile(10, 120)
    out = run(motion_frames(EX, "LEFT", prof, n=n_for(4 * prof.period + 800), noise_px=noise_px))
    assert out["repetitionSummary"]["repetitionCount"] == 4


def test_12_variable_frame_rate() -> None:
    prof = rep_profile(10, 120)
    rng = np.random.default_rng(5)
    intervals = rng.uniform(20, 70, 400)
    times = list(np.cumsum(np.r_[0, intervals]))
    times = [t for t in times if t <= 4 * prof.period + 800]
    out = run(motion_frames(EX, "LEFT", prof, times=times))
    assert out["repetitionSummary"]["repetitionCount"] == 4
    assert out["observationSummary"]["maxIntervalMs"] <= 70


def test_13_duplicate_and_reversed_timestamps_are_flagged_and_excluded() -> None:
    prof = rep_profile(10, 120)
    times = [i * DT for i in range(n_for(3 * prof.period + 800))]
    times[50] = times[49]  # 중복
    times[90] = times[80]  # 역전
    out = run(motion_frames(EX, "LEFT", prof, times=times))
    obs = out["observationSummary"]
    assert obs["duplicateTimestampFrames"] == 1 and obs["reversedTimestampFrames"] == 1
    assert "DUPLICATE_OR_REVERSED_TIMESTAMP" in out["qualityFlags"]
    assert out["repetitionSummary"]["repetitionCount"] == 3
    assert out["timeSeries"]["invalidReason"][50] == "DUPLICATE_OR_REVERSED_TIMESTAMP"


def test_14_low_visibility_makes_count_not_determinable() -> None:
    prof = rep_profile(10, 120)
    out = run(motion_frames(EX, "LEFT", prof, n=n_for(3 * prof.period), vis={13: 0.2}))
    assert out["qualityStatus"] == "NOT_ANALYZABLE"
    assert out["repetitionSummary"]["countStatus"] == "NOT_DETERMINABLE"
    assert out["repetitionSummary"]["repetitionCount"] is None  # 0으로 대체하지 않음
    assert out["observationSummary"]["invalidReasons"]["LOW_VISIBILITY"] > 0


@pytest.mark.parametrize("exercise", ["KNEE_FLEXION_EXTENSION", "LATERAL_ARM_RAISE"])
@pytest.mark.parametrize("side", ["LEFT", "RIGHT"])
def test_other_exercises_count_three(exercise: str, side: str) -> None:
    lo, hi = demo_range(exercise)
    prof = rep_profile(lo, hi)
    out = run(motion_frames(exercise, side, prof, n=n_for(3 * prof.period + 800)), exercise=exercise, side=side)
    assert out["repetitionSummary"]["repetitionCount"] == 3
    assert out["jointAngleSummary"]["motionDirection"] == (
        "DECREASING" if exercise.startswith("KNEE") else "INCREASING"
    )


def test_unsupported_view_is_not_counted() -> None:
    prof = rep_profile(10, 120)
    frames = motion_frames(EX, "LEFT", prof, n=n_for(2 * prof.period))
    out = run(frames, captureView="FRONT")
    assert out["qualityStatus"] == "UNSUPPORTED_PROTOCOL"
    assert out["repetitionSummary"]["repetitionCount"] is None
    assert "UNSUPPORTED_CAPTURE_VIEW" in out["captureProtocol"]["flags"]


def test_determinism_same_input_same_output_except_timings() -> None:
    prof = rep_profile(10, 120)
    frames = motion_frames(EX, "LEFT", prof, n=n_for(2 * prof.period + 800), noise_px=1.0)
    a, b = run(frames), run(frames)
    for k in ("processingTimeMs", "stageTimingsMs"):
        a.pop(k)
        b.pop(k)
    assert a == b


def test_state_machine_transitions_and_dwell_on_observed_samples_only() -> None:
    d = demo_definition(EX)
    fsm = RepetitionStateMachine(fsm_config(d))
    t = np.arange(0, 4000, DT)
    prof = rep_profile(10, 120)
    s = np.array([prof(x) for x in t])
    obs = np.ones(t.size, dtype=bool)
    cands = fsm.run_segment(0, t, s, obs, last=True)
    assert [c.status for c in cands] == ["COMPLETED"]
    seq = [tr.to_state for tr in fsm.transitions]
    for state in ("READY", "MOVING_UP", "TOP_REACHED", "MOVING_DOWN", "COMPLETED"):
        assert state in seq
    # 같은 신호에서 목표 구간 위치를 모두 보간(관측 아님)으로 바꾸면 목표 도달 dwell이 성립하지 않는다
    fsm2 = RepetitionStateMachine(fsm_config(d))
    obs2 = obs & ~(s > d.upper_exit_threshold)
    cands2 = fsm2.run_segment(0, t, s, obs2, last=True)
    assert all(c.status != "COMPLETED" for c in cands2)
