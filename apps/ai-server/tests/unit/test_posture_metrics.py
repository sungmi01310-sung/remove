"""자세 Metric 단위 테스트 — 합성 좌표(Cartesian 픽셀)로 기대값을 직접 계산."""

from __future__ import annotations

import math

import numpy as np
import pytest

from app.analysis.posture.config import DEFAULT_CONFIG
from app.analysis.posture.frame_analyzer import compute_frame_metrics, compute_frame_metrics_loop
from app.preprocessing.frame_validation import landmark_usability
from tests.posture_fixtures import BASE_FRONT, H, W, frame_landmarks, make_frame, to_frame_arrays

DEG = math.degrees
BASE_SIDE_RIGHT: dict[int, tuple[float, float]] = {  # 오른쪽 측면, 대상자는 영상 오른쪽(+x)을 바라봄
    0: (700, -150),  # nose(전방)
    8: (650, -160),  # right ear
    12: (620, -250),  # right shoulder
    24: (600, -500),  # right hip
}


def metrics(
    points: dict[int, tuple[float, float]],
    view: str = "FRONT",
    facing: int | None = None,
    w: float = W,
    h: float = H,
    vis: float | dict[int, float] = 0.99,
) -> dict[str, float | None]:
    fa = to_frame_arrays([make_frame(0, 0.0, frame_landmarks(points, w, h, vis), w, h)])
    usab = landmark_usability(fa, DEFAULT_CONFIG)
    out = compute_frame_metrics(fa, usab, view, facing, DEFAULT_CONFIG)  # type: ignore[arg-type]
    return {s.definition.code: (None if np.isnan(s.values[0]) else float(s.values[0])) for s in out}


def reasons(
    points: dict[int, tuple[float, float]],
    view: str = "FRONT",
    facing: int | None = None,
    vis: float | dict[int, float] = 0.99,
) -> dict[str, str | None]:
    fa = to_frame_arrays([make_frame(0, 0.0, frame_landmarks(points, vis=vis))])
    out = compute_frame_metrics(fa, landmark_usability(fa, DEFAULT_CONFIG), view, facing, DEFAULT_CONFIG)  # type: ignore[arg-type]
    return {s.definition.code: s.reasons[0] for s in out}


def with_points(**kw: tuple[float, float]) -> dict[int, tuple[float, float]]:
    names = {"ls": 11, "rs": 12, "lh": 23, "rh": 24, "le": 7, "re": 8, "nose": 0}
    pts = dict(BASE_FRONT)
    for k, v in kw.items():
        pts[names[k]] = v
    return pts


# ── 어깨 ──


def test_level_shoulders_zero() -> None:
    m = metrics(BASE_FRONT)
    assert m["SHOULDER_TILT_DEG"] == 0.0
    assert m["SHOULDER_HEIGHT_OFFSET_RATIO"] == 0.0


def test_left_shoulder_higher_positive_spec_example() -> None:
    # L=(760,-180), R=(560,-200): dy=20, dx=200 → 5.710593°
    m = metrics(with_points(ls=(760, -180), rs=(560, -200)))
    assert m["SHOULDER_TILT_DEG"] == pytest.approx(5.710593, abs=1e-5)


def test_right_shoulder_higher_negative() -> None:
    m = metrics(with_points(ls=(760, -200), rs=(560, -180)))
    assert m["SHOULDER_TILT_DEG"] == pytest.approx(-DEG(math.atan2(20, 200)), abs=1e-6)


def test_shoulder_height_offset_ratio() -> None:
    # S center = (660, -190), H center = (640, -500) → ref = hypot(20, 310); dy = 20
    m = metrics(with_points(ls=(760, -180), rs=(560, -200)))
    assert m["SHOULDER_HEIGHT_OFFSET_RATIO"] == pytest.approx(20 / math.hypot(20, 310), rel=1e-9)


def test_narrow_shoulder_baseline_is_unavailable_not_zero() -> None:
    r = reasons(with_points(ls=(641, -250), rs=(640, -250)))  # 수평 거리 1px < 0.02 × 1280
    assert r["SHOULDER_TILT_DEG"] == "NARROW_BASELINE"


def test_low_visibility_shoulder_unavailable() -> None:
    m = metrics(BASE_FRONT, vis={11: 0.3})
    r = reasons(BASE_FRONT, vis={11: 0.3})
    assert m["SHOULDER_TILT_DEG"] is None and r["SHOULDER_TILT_DEG"] == "LOW_VISIBILITY"
    # 다른 관절만 쓰는 Metric은 계산된다
    assert m["HIP_LINE_TILT_DEG"] == 0.0


def test_scale_invariance_uniform_zoom() -> None:
    pts = with_points(ls=(760, -180), rs=(560, -200))
    c = (640.0, -360.0)
    zoomed = {k: (c[0] + 0.5 * (x - c[0]), c[1] + 0.5 * (y - c[1])) for k, (x, y) in pts.items()}
    a, b = metrics(pts), metrics(zoomed)
    for code in a:
        assert a[code] == pytest.approx(b[code], abs=1e-9), code


def test_translation_invariance() -> None:
    pts = with_points(ls=(760, -180), rs=(560, -200), lh=(700, -500), rh=(590, -505))
    moved = {k: (x - 100, y + 50) for k, (x, y) in pts.items()}
    a, b = metrics(pts), metrics(moved)
    for code in a:
        assert a[code] == pytest.approx(b[code], abs=1e-9), code


def test_rotation_changes_image_based_angle_explicitly() -> None:
    # 카메라/영상이 θ만큼 돌면 영상 기준 어깨 기울기도 θ만큼 바뀐다
    # (신체 변화로 오인하지 않도록 결과에 CAMERA_ROLL_UNVERIFIED 표시)
    theta = math.radians(4.0)
    c = (640.0, -360.0)
    rot = {
        k: (
            c[0] + (x - c[0]) * math.cos(theta) - (y - c[1]) * math.sin(theta),
            c[1] + (x - c[0]) * math.sin(theta) + (y - c[1]) * math.cos(theta),
        )
        for k, (x, y) in BASE_FRONT.items()
    }
    m = metrics(rot)
    # 해부학적 왼쪽 어깨는 영상 오른쪽(x 큼)에 있으므로 반시계 회전 시 왼쪽이 올라간다 → +4°
    assert m["SHOULDER_TILT_DEG"] == pytest.approx(4.0, abs=1e-6)


# ── 엉덩이 ──


def test_hip_line_tilt_and_offset() -> None:
    m = metrics(with_points(lh=(690, -490), rh=(590, -500)))
    assert m["HIP_LINE_TILT_DEG"] == pytest.approx(DEG(math.atan2(10, 100)))
    # S center (640,-250), H center (640,-495) → ref = 245
    assert m["HIP_HEIGHT_OFFSET_RATIO"] == pytest.approx(10 / 245)


def test_hip_missing_landmark_unavailable() -> None:
    r = reasons(BASE_FRONT, vis={23: 0.1})
    assert r["HIP_LINE_TILT_DEG"] == "LOW_VISIBILITY"
    assert r["HIP_HEIGHT_OFFSET_RATIO"] == "LOW_VISIBILITY"
    assert r["SHOULDER_TILT_DEG"] is None


def test_reference_length_too_small_unavailable() -> None:
    r = reasons(with_points(lh=(720, -255), rh=(560, -255)))  # 어깨중심-엉덩이중심 5px < 0.05 × 720
    assert r["SHOULDER_HEIGHT_OFFSET_RATIO"] == "ZERO_REFERENCE_LENGTH"
    assert r["FRONT_TRUNK_LEAN_DEG"] == "ZERO_REFERENCE_LENGTH"


# ── 몸통 ──


def test_vertical_trunk_zero_and_lateral_offset() -> None:
    m = metrics(BASE_FRONT)
    assert m["FRONT_TRUNK_LEAN_DEG"] == 0.0
    assert m["TRUNK_LATERAL_OFFSET_RATIO"] == 0.0


def test_trunk_lean_right_spec_example() -> None:
    # H center = (500,-400), S center = (520,-200) → +5.710593°(영상 오른쪽), offset = 20/hypot(20,200)
    m = metrics(with_points(ls=(600, -200), rs=(440, -200), lh=(550, -400), rh=(450, -400)))
    assert m["FRONT_TRUNK_LEAN_DEG"] == pytest.approx(5.710593, abs=1e-5)
    assert m["TRUNK_LATERAL_OFFSET_RATIO"] == pytest.approx(20 / math.hypot(20, 200))


def test_trunk_lean_left_negative() -> None:
    m = metrics(with_points(ls=(560, -200), rs=(400, -200), lh=(550, -400), rh=(450, -400)))
    assert m["FRONT_TRUNK_LEAN_DEG"] == pytest.approx(-DEG(math.atan2(20, 200)))


# ── 머리(정면) ──


def test_head_tilt() -> None:
    m = metrics(with_points(le=(680, -150), re=(600, -160)))
    assert m["HEAD_TILT_2D_DEG"] == pytest.approx(DEG(math.atan2(10, 80)))


def test_occluded_ear_unavailable() -> None:
    assert reasons(BASE_FRONT, vis={8: 0.2})["HEAD_TILT_2D_DEG"] == "LOW_VISIBILITY"


# ── 측면 ──


def test_side_metrics_facing_right() -> None:
    m = metrics(BASE_SIDE_RIGHT, view="RIGHT_SIDE", facing=1)
    ref = math.hypot(20, 250)  # shoulder(620,-250) - hip(600,-500)
    assert m["SIDE_HEAD_SHOULDER_OFFSET_RATIO"] == pytest.approx(30 / ref)  # 귀가 어깨보다 전방(+)
    assert m["SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO"] == pytest.approx(30 / ref)
    assert m["EAR_SHOULDER_LINE_ANGLE_DEG"] == pytest.approx(DEG(math.atan2(90, 30)))  # V = (30, 90)
    assert m["SIDE_TRUNK_LEAN_DEG"] == pytest.approx(DEG(math.atan2(20, 250)))  # 어깨가 전방(+)


def test_side_metrics_facing_left_mirror_consistent() -> None:
    # 같은 자세를 반대로(대상자가 영상 왼쪽을 바라봄): x를 뒤집으면 전후 Metric 부호는 유지, 영상 기준 Metric은 반전
    flipped = {k: (W - x, y) for k, (x, y) in BASE_SIDE_RIGHT.items()}
    a = metrics(BASE_SIDE_RIGHT, view="RIGHT_SIDE", facing=1)
    b = metrics(flipped, view="RIGHT_SIDE", facing=-1)
    for code in ("SIDE_HEAD_SHOULDER_OFFSET_RATIO", "EAR_SHOULDER_LINE_ANGLE_DEG", "SIDE_TRUNK_LEAN_DEG"):
        assert a[code] == pytest.approx(b[code]), code
    assert b["SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO"] == pytest.approx(-a["SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO"])  # type: ignore[operator]


def test_side_uses_same_anatomical_side_landmarks() -> None:
    left = {0: (700, -150), 7: (650, -160), 11: (620, -250), 23: (600, -500)}
    m = metrics(left, view="LEFT_SIDE", facing=1)
    assert m["SIDE_TRUNK_LEAN_DEG"] == pytest.approx(DEG(math.atan2(20, 250)))
    # 오른쪽 측면으로 지정하면 오른쪽 관절만 쓴다. 이 Fixture의 오른쪽 어깨·엉덩이는 같은 점(기본 위치)이라
    # 기준 길이 0 → 측정 불가(왼쪽 관절 값으로 대체하지 않음)
    assert metrics(left, view="RIGHT_SIDE", facing=1)["SIDE_TRUNK_LEAN_DEG"] is None
    assert reasons(left, view="RIGHT_SIDE", facing=1)["SIDE_TRUNK_LEAN_DEG"] == "ZERO_REFERENCE_LENGTH"


def test_side_direction_unknown_no_forward_interpretation() -> None:
    r = reasons(BASE_SIDE_RIGHT, view="RIGHT_SIDE", facing=None)
    m = metrics(BASE_SIDE_RIGHT, view="RIGHT_SIDE", facing=None)
    assert r["SIDE_HEAD_SHOULDER_OFFSET_RATIO"] == "CAPTURE_DIRECTION_UNKNOWN"
    assert r["SIDE_TRUNK_LEAN_DEG"] == "CAPTURE_DIRECTION_UNKNOWN"
    assert m["SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO"] is not None  # 영상 기준 값만 반환


def test_front_metrics_not_computed_for_side_view() -> None:
    assert "SHOULDER_TILT_DEG" not in metrics(BASE_SIDE_RIGHT, view="RIGHT_SIDE", facing=1)


def test_unknown_view_computes_nothing() -> None:
    assert metrics(BASE_FRONT, view="UNKNOWN") == {}


def test_no_pose_frame_all_unavailable() -> None:
    fa = to_frame_arrays([make_frame(0, 0.0, None)])
    out = compute_frame_metrics(fa, landmark_usability(fa, DEFAULT_CONFIG), "FRONT", None, DEFAULT_CONFIG)
    assert all(s.reasons[0] == "NO_POSE" and np.isnan(s.values[0]) for s in out)


def test_presence_low_unavailable_and_missing_presence_not_assumed() -> None:
    fa = to_frame_arrays([make_frame(0, 0.0, frame_landmarks(BASE_FRONT, presence=0.2))])
    out = compute_frame_metrics(fa, landmark_usability(fa, DEFAULT_CONFIG), "FRONT", None, DEFAULT_CONFIG)
    assert all(s.reasons[0] == "LOW_VISIBILITY" for s in out)
    fa2 = to_frame_arrays([make_frame(0, 0.0, frame_landmarks(BASE_FRONT, presence=None))])
    out2 = compute_frame_metrics(fa2, landmark_usability(fa2, DEFAULT_CONFIG), "FRONT", None, DEFAULT_CONFIG)
    assert all(s.reasons[0] is None for s in out2)  # presence 미제공은 조건 미적용(임의 값 가정 안 함)


def test_out_of_frame_landmark_unavailable() -> None:
    pts = with_points(lh=(690, -800))  # y = 800/720 > 1
    assert reasons(pts)["HIP_LINE_TILT_DEG"] == "OUT_OF_FRAME"


@pytest.mark.parametrize(
    ("view", "facing", "pts"),
    [("FRONT", None, BASE_FRONT), ("RIGHT_SIDE", 1, BASE_SIDE_RIGHT), ("RIGHT_SIDE", None, BASE_SIDE_RIGHT)],
)
def test_vectorized_equals_loop_reference(view: str, facing: int | None, pts: dict[int, tuple[float, float]]) -> None:
    rng = np.random.default_rng(3)
    frames = []
    for i in range(40):
        p = {k: (x + rng.normal(0, 4), y + rng.normal(0, 4)) for k, (x, y) in pts.items()}
        vis: dict[int, float] = {11: 0.2} if i % 7 == 0 else {}
        frames.append(make_frame(i, i * 100.0, None if i % 11 == 5 else frame_landmarks(p, vis=vis)))
    fa = to_frame_arrays(frames)
    usab = landmark_usability(fa, DEFAULT_CONFIG)
    a = compute_frame_metrics(fa, usab, view, facing, DEFAULT_CONFIG)  # type: ignore[arg-type]
    b = compute_frame_metrics_loop(fa, usab, view, facing, DEFAULT_CONFIG)  # type: ignore[arg-type]
    assert [s.definition.code for s in a] == [s.definition.code for s in b]
    for sa, sb in zip(a, b, strict=True):
        assert sa.reasons == sb.reasons, sa.definition.code
        np.testing.assert_allclose(sa.values, sb.values, rtol=1e-12, atol=1e-12, equal_nan=True)
