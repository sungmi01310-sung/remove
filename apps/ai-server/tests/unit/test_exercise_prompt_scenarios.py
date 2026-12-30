"""STEP 10 요구 시나리오 중 test_exercise_repetitions.py에 없는 항목 + 평활 방법 비교.

- 10회 반복, 정지 자세(0회), 잡음만 있는 정지 자세(0회), 중간 각도 정지(0회)
- 촬영 설정 변경(segmentIndex 변경): 반복이 구간 경계를 넘지 않고, 경계에 걸친 반복은 완료로 세지 않음
- 평활 비교(MAE/RMSE, 고정 seed): 개선되지 않는 경우도 결과에 기록되는지 확인
합성 좌표·합성 신호이며 실제 사람 동작이 아니다.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import pytest

from app.analysis.exercise.engine import analyze_exercise_motion
from app.analysis.exercise.segmentation import assert_non_overlapping
from app.preprocessing.landmark_reader import parse_batches
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput, ExerciseMotionAnalysisOutput
from tests.exercise_fixtures import exercise_input, fake_refs, motion_frames, rep_profile
from tests.posture_fixtures import batch, to_frame_arrays

EX = "ELBOW_FLEXION_EXTENSION"
FPS = 30.0
DT = 1000.0 / FPS


def _run_fa(fa: Any) -> dict[str, Any]:
    inp = ExerciseMotionAnalysisInput.model_validate(exercise_input(EX, "LEFT", fake_refs(1)))
    out = analyze_exercise_motion(fa, inp, input_artifact_hash="0" * 64)
    ExerciseMotionAnalysisOutput.model_validate(out)
    assert_non_overlapping(out["repetitions"])
    return out


def run(frames: list[dict]) -> dict[str, Any]:
    return _run_fa(to_frame_arrays(frames))


def n_for(ms: float) -> int:
    return int(ms / DT) + 1


def test_ten_repetitions() -> None:
    prof = rep_profile(10, 120)
    out = run(motion_frames(EX, "LEFT", prof, n=n_for(10 * prof.period + 800)))
    assert out["repetitionSummary"]["countStatus"] == "DETERMINED"
    assert out["repetitionSummary"]["repetitionCount"] == 10
    assert [r["countedNumber"] for r in out["repetitions"]] == list(range(1, 11))


def test_static_pose_counts_zero_not_null() -> None:
    """정지 자세: 관찰은 충분하므로 횟수는 '판정 불가'가 아니라 0회."""
    out = run(motion_frames(EX, "LEFT", lambda t: 10.0, n=n_for(8000)))
    assert out["qualityStatus"] == "VALID"
    assert out["repetitionSummary"]["countStatus"] == "DETERMINED"
    assert out["repetitionSummary"]["repetitionCount"] == 0
    assert out["repetitions"] == []
    assert out["movementRangeSummary"]["raw"]["observedAngleRange"] == pytest.approx(0.0, abs=1e-6)


@pytest.mark.parametrize("noise_px", [1.0, 3.0])
def test_noise_only_static_pose_counts_zero(noise_px: float) -> None:
    out = run(motion_frames(EX, "LEFT", lambda t: 10.0, n=n_for(8000), noise_px=noise_px, seed=99))
    assert out["repetitionSummary"]["repetitionCount"] == 0
    assert all(r["status"] != "COMPLETED" for r in out["repetitions"])


def test_static_at_mid_angle_counts_zero() -> None:
    """시작·목표 구간 어디에도 들어가지 않는 중간 각도에서 정지 → 반복 없음."""
    out = run(motion_frames(EX, "LEFT", lambda t: 70.0, n=n_for(8000)))
    assert out["repetitionSummary"]["countStatus"] == "DETERMINED"
    assert out["repetitionSummary"]["repetitionCount"] == 0


def _segmented(frames: list[dict], split_at: int, per_batch: int = 30) -> Any:
    """split_at 이후 프레임을 segmentIndex 1로(카메라 장치 변경 등 촬영 설정 변경)."""
    payloads = []
    seq = 1
    for seg, part in ((0, frames[:split_at]), (1, frames[split_at:])):
        for k in range(0, len(part), per_batch):
            b = batch(part[k : k + per_batch], seq=seq)
            b["segmentIndex"] = seg
            payloads.append((seq, json.dumps(b).encode()))
            seq += 1
    return parse_batches(payloads, 100_000)


def test_capture_setting_change_splits_segments_and_no_repetition_crosses_it() -> None:
    prof = rep_profile(10, 120)
    frames = motion_frames(EX, "LEFT", prof, n=n_for(6 * prof.period + 800))
    # 3번째 반복 상승 중간(시작 휴식 800 + 상승 500ms)에서 구간 변경
    split_t = 2 * prof.period + 800 + 500
    split_at = next(i for i, f in enumerate(frames) if f["relativeTimeMs"] >= split_t)
    out = _run_fa(_segmented(frames, split_at))
    assert out["observationSummary"]["segmentCount"] >= 2
    assert out["observationSummary"]["segmentBreaks"].get("CAPTURE_SEGMENT_CHANGED", 0) >= 1
    for r in out["repetitions"]:
        # 어떤 반복도 경계 시각을 가로지르지 않는다
        assert not (r["startedAtMs"] < split_t <= r["endedAtMs"] and r["status"] == "COMPLETED")
    completed = [r for r in out["repetitions"] if r["status"] == "COMPLETED"]
    # 경계에 걸린 3번째 반복은 중단(INTERRUPTED)으로 남고 횟수에서 빠진다 → 6회 중 5회
    assert len(completed) == 5
    assert [r["status"] for r in out["repetitions"]].count("INTERRUPTED") == 1
    assert {r["segmentId"] for r in completed} == {0, 1}
    # 비교 기준: 같은 프레임을 구간 변경 없이 분석하면 6회
    assert run(frames)["repetitionSummary"]["repetitionCount"] == 6


# ── 평활 방법 비교 ────────────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def smoothing_eval() -> dict[str, Any]:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
    import evaluate_smoothing

    return evaluate_smoothing.evaluate()


def test_smoothing_eval_is_reproducible(smoothing_eval: dict[str, Any]) -> None:
    import evaluate_smoothing

    assert evaluate_smoothing.evaluate() == smoothing_eval


def test_savgol_and_median_reduce_gaussian_noise_error(smoothing_eval: dict[str, Any]) -> None:
    for r in smoothing_eval["results"]:
        if not r["noise"].startswith("gaussian"):
            continue
        raw = r["methods"]["RAW"]
        for m in ("SAVITZKY_GOLAY", "MEDIAN"):
            assert r["methods"][m]["rmse"] < raw["rmse"], (r["timing"], r["noise"], m)
            assert r["methods"][m]["mae"] < raw["mae"], (r["timing"], r["noise"], m)


def test_median_is_most_robust_to_spikes(smoothing_eval: dict[str, Any]) -> None:
    for r in smoothing_eval["results"]:
        if r["noise"].startswith("spike"):
            ms = r["methods"]
            assert ms["MEDIAN"]["rmse"] == min(v["rmse"] for v in ms.values())


def test_savgol_preserves_clean_signal_shape(smoothing_eval: dict[str, Any]) -> None:
    for r in smoothing_eval["results"]:
        if r["noise"] == "none":
            assert r["methods"]["SAVITZKY_GOLAY"]["rmse"] < 0.5
            assert r["methods"]["MEDIAN"]["rmse"] < 1e-9


def test_non_improvements_are_recorded_not_hidden(smoothing_eval: dict[str, Any]) -> None:
    """EMA(τ=120ms)는 지연(lag) 때문에 빠른 동작에서 원본보다 오차가 크다 — 결과에 그대로 기록돼야 한다."""
    ni = smoothing_eval["nonImprovements"]
    ema = [x for x in ni if x["method"] == "EMA"]
    assert len(ema) == 9  # 3 시간축 × 3 잡음 조건 모두
    for x in ni:
        m, raw = x["method_metrics"], x["raw_metrics"]
        assert m["rmse"] >= raw["rmse"] or m["mae"] >= raw["mae"]
