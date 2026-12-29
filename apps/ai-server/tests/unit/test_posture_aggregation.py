"""강건 통계·세션 집계·품질·시간 처리 단위 테스트."""

from __future__ import annotations

import json
import math

import numpy as np
import pytest

from app.analysis.posture.analyzer import AnalysisMeta, analyze
from app.analysis.posture.config import DEFAULT_CONFIG, PostureConfig
from app.utils.statistics import robust_summary
from tests.posture_fixtures import BASE_FRONT, frame_landmarks, make_frame, static_session, to_frame_arrays

DEG = math.degrees


def meta(view: str = "FRONT", facing: str = "UNKNOWN") -> AnalysisMeta:
    return AnalysisMeta(
        "00000000-0000-4000-8000-000000000001",
        view,
        facing,
        True,
        "1.0",
        "SYNTHETIC_TEST",
        "mediapipe-pose-landmarker",
        "FULL",
        "float16/1",
        "a" * 64,
        "1.0",
        "b" * 64,
    )  # type: ignore[arg-type]


def run(frames: list[dict], view: str = "FRONT", facing: str = "UNKNOWN", cfg: PostureConfig = DEFAULT_CONFIG) -> dict:
    return analyze(to_frame_arrays(frames), meta(view, facing), cfg)


def metric(result: dict, code: str) -> dict:
    return next(m for m in result["metrics"] if m["code"] == code)


# ── 통계(문서 57 정의) ──


def test_spec_fixture_median_mean() -> None:
    s = robust_summary(np.array([5.1, 5.2, 5.2, 5.3, 18.0]))
    assert s.median == pytest.approx(5.2)
    assert s.mean == pytest.approx(7.76)  # 이상치 하나가 평균을 끌어올린다
    # linear 분위수: Q1 = 5.2, Q3 = 5.3 → IQR = 0.1, MAD = median(|x-5.2|) = median(0.1,0,0,0.1,12.8) = 0.1
    assert s.q1 == pytest.approx(5.2) and s.q3 == pytest.approx(5.3) and s.iqr == pytest.approx(0.1)
    assert s.mad == pytest.approx(0.1)
    assert s.outlier_check_applied is False  # 표본 5개 < 최소 10개 → 이상치 판정 생략


def test_outlier_flag_with_enough_samples() -> None:
    vals = np.array([5.0, 5.1, 5.2, 5.1, 5.0, 5.2, 5.1, 5.0, 5.2, 5.1, 18.0])
    s = robust_summary(vals)
    assert s.outlier_check_applied and s.outlier_count == 1
    assert s.median == pytest.approx(5.1)  # 대표값(중앙값)은 원본 전체 기준
    assert s.mean_excluding_outliers == pytest.approx(np.mean(vals[:-1]))


def test_constant_values_mad_zero_no_division() -> None:
    s = robust_summary(np.full(12, 3.0))
    assert s.mad == 0.0 and s.iqr == 0.0 and s.outlier_check_applied is False and s.outlier_count == 0


def test_single_sample_and_nan_handling() -> None:
    s = robust_summary(np.array([np.nan, 2.0, np.nan]))
    assert s.valid_samples == 1 and s.invalid_samples == 2 and s.coverage_ratio == pytest.approx(1 / 3)
    assert s.std is None and s.median == 2.0
    empty = robust_summary(np.array([np.nan, np.nan]))
    assert empty.median is None and empty.mean is None and empty.coverage_ratio == 0.0


# ── 세션 집계 ──


def test_static_session_representative_is_median_and_reproducible() -> None:
    pts = dict(BASE_FRONT)
    pts[11], pts[12] = (760, -180), (560, -200)
    frames = static_session(pts, n=80, jitter=1.5)
    a, b = run(frames), run(frames)
    assert json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)  # 같은 입력·설정 → 같은 결과
    m = metric(a, "SHOULDER_TILT_DEG")
    assert m["quality_status"] == "AVAILABLE"
    assert m["value"] == m["median"]
    assert m["value"] == pytest.approx(DEG(math.atan2(20, 200)), abs=1.0)  # 흔들림(σ=1.5px) 범위
    assert a["quality"]["status"] == "SUFFICIENT_DATA"
    assert "CAMERA_ROLL_UNVERIFIED" in a["quality"]["quality_flags"]
    assert a["quality"]["warmup_applied"] is True
    assert a["quality"]["analysis_window_frames"] == 51  # 2.0~7.0초, 10 FPS(양 끝 포함)


def test_invalid_frames_null_not_copied_and_coverage() -> None:
    frames = static_session(BASE_FRONT, n=80)
    for i in range(20, 80, 4):  # 분석 구간 안 일부 프레임: 왼쪽 어깨 가려짐
        frames[i] = make_frame(i, frames[i]["relativeTimeMs"], frame_landmarks(BASE_FRONT, vis={11: 0.1}))
    r = run(frames)
    m = metric(r, "SHOULDER_TILT_DEG")
    assert m["invalid_reasons"]["LOW_VISIBILITY"] == m["invalid_samples"] > 0
    series = r["frame_series"]["values"]["SHOULDER_TILT_DEG"]
    assert series[20] is None  # 이전 값 복제 없음
    assert metric(r, "HIP_LINE_TILT_DEG")["invalid_samples"] == 0  # 다른 Metric은 영향 없음


def test_insufficient_samples_unavailable_value_null() -> None:
    r = run(static_session(BASE_FRONT, n=3))
    m = metric(r, "SHOULDER_TILT_DEG")
    assert m["quality_status"] == "UNAVAILABLE" and m["value"] is None and "INSUFFICIENT_SAMPLES" in m["quality_flags"]
    assert r["quality"]["status"] == "INSUFFICIENT_DATA"


def test_limited_when_coverage_low() -> None:
    frames = static_session(BASE_FRONT, n=80)
    for i in range(20, 71):
        if i % 2:
            frames[i] = make_frame(i, frames[i]["relativeTimeMs"], None)
    r = run(frames)
    m = metric(r, "SHOULDER_TILT_DEG")
    assert m["coverage_ratio"] < 0.7 and m["quality_status"] == "LIMITED" and m["value"] is not None
    assert r["quality"]["status"] == "PARTIAL_DATA"


def test_unstable_measurement_flag_preserves_real_motion() -> None:
    frames = []
    for i in range(80):  # 어깨선이 실제로 크게 흔들리는 세션(제거하지 않고 UNSTABLE 표시)
        dy = 60 * math.sin(i / 3)
        pts = dict(BASE_FRONT)
        pts[11] = (720, -250 + dy)
        frames.append(make_frame(i, i * 100.0, frame_landmarks(pts)))
    m = metric(run(frames), "SHOULDER_TILT_DEG")
    assert "UNSTABLE_MEASUREMENT" in m["quality_flags"] and m["quality_status"] == "LIMITED"
    assert m["valid_samples"] == 51  # 움직임 구간을 오류로 제거하지 않음


def test_all_frames_no_pose() -> None:
    frames = [make_frame(i, i * 100.0, None) for i in range(60)]
    r = run(frames)
    assert r["quality"]["status"] == "INSUFFICIENT_DATA"
    assert all(m["value"] is None and m["invalid_reasons"].get("NO_POSE") for m in r["metrics"])
    assert r["representative_frame"] is None


def test_output_contains_no_nan_or_infinity() -> None:
    frames = static_session(BASE_FRONT, n=40)
    frames[5]["normalized"] = None
    frames[5]["detectedPoseCount"] = 0
    text = json.dumps(run(frames), allow_nan=False)  # NaN이 있으면 ValueError
    assert "NaN" not in text


# ── 시간 처리 ──


def test_duplicate_timestamps_and_gaps_flagged_not_interpolated() -> None:
    frames = static_session(BASE_FRONT, n=80)
    frames[30]["relativeTimeMs"] = frames[29]["relativeTimeMs"]  # 중복
    for f in frames[50:]:
        f["relativeTimeMs"] += 1500.0  # 1.5초 기록 공백
    r = run(frames)
    q = r["quality"]
    assert q["duplicate_timestamp_frames"] == 1
    assert q["gap_count"] == 1 and "FRAME_GAP" in q["quality_flags"]
    assert q["usable_timestamp_frames"] == 79  # 생성·보간된 프레임 없음
    assert len(r["frame_series"]["relative_time_ms"]) == 79


def test_short_recording_no_warmup() -> None:
    r = run(static_session(BASE_FRONT, n=30))  # 2.9초
    q = r["quality"]
    assert (
        q["warmup_applied"] is False
        and "WARMUP_NOT_APPLIED" in q["quality_flags"]
        and "SHORT_ANALYSIS_WINDOW" in q["quality_flags"]
    )


# ── 촬영 프로토콜 ──


def test_capture_view_unknown_no_metrics() -> None:
    r = run(static_session(BASE_FRONT, n=60), view="UNKNOWN")
    assert r["metrics"] == [] and "CAPTURE_VIEW_UNKNOWN" in r["quality"]["quality_flags"]
    assert r["quality"]["status"] == "INSUFFICIENT_DATA"


def test_front_selected_but_side_like_body_flags_mismatch() -> None:
    side_like = dict(BASE_FRONT)
    side_like[11], side_like[12] = (645, -250), (635, -250)  # 어깨 너비 10px ≪ 몸통 길이
    r = run(static_session(side_like, n=60))
    assert "CAPTURE_PROTOCOL_MISMATCH" in r["quality"]["quality_flags"]


def test_side_facing_direction_contradiction_flagged() -> None:
    side = {0: (700, -150), 8: (650, -160), 12: (620, -250), 24: (600, -500)}  # 코가 영상 오른쪽 → 오른쪽을 바라봄
    ok = run(static_session(side, n=60), view="RIGHT_SIDE", facing="IMAGE_RIGHT")
    bad = run(static_session(side, n=60), view="RIGHT_SIDE", facing="IMAGE_LEFT")
    assert "CAPTURE_PROTOCOL_MISMATCH" not in ok["quality"]["quality_flags"]
    assert "CAPTURE_PROTOCOL_MISMATCH" in bad["quality"]["quality_flags"]


def test_side_without_direction_flags_and_image_metric_only() -> None:
    side = {0: (700, -150), 8: (650, -160), 12: (620, -250), 24: (600, -500)}
    r = run(static_session(side, n=60), view="RIGHT_SIDE", facing="UNKNOWN")
    assert "CAPTURE_DIRECTION_UNKNOWN" in r["quality"]["quality_flags"]
    assert metric(r, "SIDE_TRUNK_LEAN_DEG")["value"] is None
    assert metric(r, "SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO")["value"] is not None


def test_representative_frame_is_real_frame_with_its_own_values() -> None:
    pts = dict(BASE_FRONT)
    pts[11] = (720, -240)
    r = run(static_session(pts, n=80, jitter=1.0))
    rep = r["representative_frame"]
    assert rep is not None
    idx = r["frame_series"]["relative_time_ms"].index(rep["relative_time_ms"])
    # 대표 프레임 값은 그 프레임에서 실제 계산된 값(세션 중앙값을 프레임 값처럼 표시하지 않음)
    assert rep["metric_values"]["SHOULDER_TILT_DEG"] == r["frame_series"]["values"]["SHOULDER_TILT_DEG"][idx]
    assert len(rep["landmarks"]) == 33


def test_configuration_hash_changes_with_config() -> None:
    assert DEFAULT_CONFIG.configuration_hash() != PostureConfig(min_visibility=0.6).configuration_hash()
    assert DEFAULT_CONFIG.configuration_hash() == PostureConfig().configuration_hash()
