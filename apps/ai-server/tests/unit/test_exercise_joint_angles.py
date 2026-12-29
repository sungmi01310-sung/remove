"""관절 각도 수학 Fixture: atan2(|cross|, dot) 정의, arccos 비교, 벡터화 = 루프, 종횡비 보정, 무효 사유."""

from __future__ import annotations

import math

import numpy as np
import pytest

from app.analysis.exercise.constants import (
    ANGLE_REASON_LOW_VISIBILITY,
    ANGLE_REASON_NO_POSE,
    ANGLE_REASON_NON_FINITE,
    ANGLE_REASON_OK,
    ANGLE_REASON_SHORT_VECTOR,
)
from app.analysis.exercise.joint_angles import (
    compute_joint_angles,
    interior_angle_arccos_deg,
    interior_angle_deg,
    loop_interior_angle,
    metric_metadata,
    v_interior_angle,
)
from app.analysis.exercise.registry import demo_definition
from app.preprocessing.coordinate_transform import normalized_to_cartesian
from tests.exercise_fixtures import motion_frames, place_joint
from tests.posture_fixtures import frame_landmarks, make_frame, to_frame_arrays


def _ray(deg: float, r: float = 100.0) -> tuple[float, float]:
    return (r * math.cos(math.radians(deg)), r * math.sin(math.radians(deg)))


@pytest.mark.parametrize("expected", [0.0, 30.0, 45.0, 60.0, 90.0, 120.0, 150.0, 180.0])
def test_interior_angle_hand_fixtures(expected: float) -> None:
    b = (0.0, 0.0)
    a = _ray(0.0)
    c = _ray(expected)
    assert interior_angle_deg(a, b, c) == pytest.approx(expected, abs=1e-9)
    assert interior_angle_arccos_deg(a, b, c) == pytest.approx(expected, abs=1e-6)


def test_angle_is_symmetric_and_rotation_invariant() -> None:
    for rot in (0.0, 17.0, 90.0, 233.0):
        a, c = _ray(rot), _ray(rot + 72.0)
        assert interior_angle_deg(a, (0, 0), c) == pytest.approx(72.0, abs=1e-9)
        assert interior_angle_deg(c, (0, 0), a) == pytest.approx(72.0, abs=1e-9)
    # 평행 이동 불변
    assert interior_angle_deg((105, 7), (5, 7), (5, 107)) == pytest.approx(90.0, abs=1e-12)


def test_atan2_is_stable_near_0_and_180_where_arccos_loses_precision() -> None:
    eps = 1e-7  # 도
    a, c = _ray(0.0), _ray(eps)
    assert interior_angle_deg(a, (0, 0), c) == pytest.approx(eps, rel=1e-6)
    c2 = _ray(180.0 - eps)
    assert interior_angle_deg(a, (0, 0), c2) == pytest.approx(180.0 - eps, abs=1e-9)
    # arccos 결과는 clamp 덕분에 정의역 오류 없이 [0, 180] 범위
    v = interior_angle_arccos_deg((1e-300 * 0 + 1, 0), (0, 0), (1, 1e-17))
    assert v is not None and 0.0 <= v <= 180.0


def test_degenerate_and_non_finite_inputs_return_none() -> None:
    assert interior_angle_deg((0, 0), (0, 0), (1, 0)) is None
    assert interior_angle_deg((1, 0), (0, 0), (float("nan"), 0)) is None
    assert interior_angle_deg((1, 0), (0, 0), (float("inf"), 0)) is None
    assert interior_angle_deg((1, 0), (0, 0), (0.5, 0), min_vector_length=1.0) is None


def test_vectorized_equals_loop_and_reports_reasons() -> None:
    rng = np.random.default_rng(3)
    n = 500
    a, b, c = (rng.normal(0, 100, (n, 2)) for _ in range(3))
    a[5] = np.nan
    c[9] = np.inf
    b[11] = a[11]  # 길이 0
    angle, reason = v_interior_angle(a, b, c, 1e-6)
    loop = loop_interior_angle(a, b, c, 1e-6)
    np.testing.assert_allclose(angle, loop, rtol=0, atol=1e-10, equal_nan=True)
    assert reason[5] == ANGLE_REASON_NON_FINITE and reason[9] == ANGLE_REASON_NON_FINITE
    assert reason[11] == ANGLE_REASON_SHORT_VECTOR
    assert np.isnan(angle[[5, 9, 11]]).all()
    assert ((angle[reason == ANGLE_REASON_OK] >= 0) & (angle[reason == ANGLE_REASON_OK] <= 180)).all()


def test_aspect_ratio_correction_uses_pixels_not_normalized_units() -> None:
    """정규화 좌표 그대로 계산하면 16:9 화면에서 45°가 아니다. 픽셀 변환 후 45°."""
    w, h = 1280.0, 720.0
    # 픽셀 기준 45°: b=(0,0), a=(100,0), c=(100,100) (Y 위쪽 +)
    norm = np.array([[[100 / w, -0 / h], [0.0, 0.0], [100 / w, -100 / h]]])
    cart = normalized_to_cartesian(norm, np.array([w]), np.array([h]))
    ang, _ = v_interior_angle(cart[:, 0], cart[:, 1], cart[:, 2], 1e-6)
    assert ang[0] == pytest.approx(45.0, abs=1e-9)
    naive, _ = v_interior_angle(norm[:, 0], norm[:, 1], norm[:, 2], 1e-9)
    assert abs(naive[0] - 45.0) > 10.0


@pytest.mark.parametrize(
    ("exercise", "side", "deg"),
    [
        ("ELBOW_FLEXION_EXTENSION", "LEFT", 0.0),
        ("ELBOW_FLEXION_EXTENSION", "RIGHT", 90.0),
        ("ELBOW_FLEXION_EXTENSION", "LEFT", 135.0),
        ("KNEE_FLEXION_EXTENSION", "RIGHT", 10.0),
        ("KNEE_FLEXION_EXTENSION", "LEFT", 90.0),
        ("LATERAL_ARM_RAISE", "LEFT", 15.0),
        ("LATERAL_ARM_RAISE", "RIGHT", 90.0),
        ("LATERAL_ARM_RAISE", "RIGHT", 150.0),
    ],
)
def test_primary_metric_from_landmark_frames(exercise: str, side: str, deg: float) -> None:
    d = demo_definition(exercise)
    frames = to_frame_arrays(motion_frames(exercise, side, lambda _t: deg, n=3))
    s = compute_joint_angles(frames, d, side)
    assert s.valid.all()
    np.testing.assert_allclose(s.primary, deg, atol=1e-6)
    if d.angle_convention == "FLEXION_PROXY_180_MINUS_INTERIOR":
        np.testing.assert_allclose(s.interior, 180.0 - deg, atol=1e-6)


def test_selected_side_uses_its_own_landmarks() -> None:
    """왼쪽 팔꿈치만 굽히면 왼쪽 = 90°, 오른쪽은 기본 자세(0°에 가까움)."""
    d = demo_definition("ELBOW_FLEXION_EXTENSION")
    pts = place_joint("ELBOW_FLEXION_EXTENSION", "LEFT", 90.0)
    frames = to_frame_arrays([make_frame(0, 0.0, frame_landmarks(pts)), make_frame(1, 33.0, frame_landmarks(pts))])
    left = compute_joint_angles(frames, d, "LEFT").primary
    right = compute_joint_angles(frames, d, "RIGHT").primary
    np.testing.assert_allclose(left, 90.0, atol=1e-6)
    assert np.all(np.abs(right - 90.0) > 30.0)


def test_invalid_frames_get_reason_and_nan_not_zero() -> None:
    d = demo_definition("ELBOW_FLEXION_EXTENSION")
    pts = place_joint("ELBOW_FLEXION_EXTENSION", "LEFT", 60.0)
    low = frame_landmarks(pts, vis={13: 0.1})
    collapsed = dict(pts)
    collapsed[15] = collapsed[13]  # 아래팔 길이 0
    frames = to_frame_arrays(
        [
            make_frame(0, 0.0, frame_landmarks(pts)),
            make_frame(1, 33.0, None),
            make_frame(2, 66.0, low),
            make_frame(3, 99.0, frame_landmarks(collapsed)),
        ]
    )
    s = compute_joint_angles(frames, d, "LEFT")
    assert list(s.reason) == [
        ANGLE_REASON_OK,
        ANGLE_REASON_NO_POSE,
        ANGLE_REASON_LOW_VISIBILITY,
        ANGLE_REASON_SHORT_VECTOR,
    ]
    assert s.primary[0] == pytest.approx(60.0, abs=1e-6)
    assert np.isnan(s.primary[1:]).all()


def test_metric_metadata_marks_2d_projection_and_shoulder_limitation() -> None:
    meta = metric_metadata(demo_definition("LATERAL_ARM_RAISE"), "RIGHT")
    primary = meta[0]
    assert primary["role"] == "PRIMARY"
    assert primary["measurementKind"] == "PROJECTED_2D_ANGLE"
    assert primary["landmarkIndices"] == [24, 12, 14]
    assert "NOT_CLINICAL_SHOULDER_ABDUCTION_ANGLE" in primary["measurementLimitations"]
    elbow = metric_metadata(demo_definition("ELBOW_FLEXION_EXTENSION"), "LEFT")
    assert [m["role"] for m in elbow] == ["PRIMARY", "SUPPORTING"]
    assert elbow[0]["angleConvention"] == "FLEXION_PROXY_180_MINUS_INTERIOR"
