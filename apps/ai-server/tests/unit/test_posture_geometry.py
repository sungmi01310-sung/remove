"""Geometry·좌표 변환 단위 테스트 — 기대값은 손으로 계산 가능한 수학 Fixture."""

from __future__ import annotations

import math

import numpy as np
import pytest

from app.preprocessing.coordinate_transform import mirror_normalized_x, normalized_to_cartesian, normalized_to_pixels
from app.utils import geometry as g

DEG = math.degrees


def test_distance_and_midpoint() -> None:
    assert g.euclidean_distance((0, 0), (3, 4)) == pytest.approx(5.0)
    assert list(g.midpoint((0, 0), (4, -2))) == [2.0, -1.0]


@pytest.mark.parametrize(
    ("u", "v", "expected"),
    [((1, 0), (1, 0), 0.0), ((1, 0), (1, 1), 45.0), ((1, 0), (0, 1), 90.0), ((1, 0), (-1, 0), 180.0)],
)
def test_angle_between_vectors(u: tuple[float, float], v: tuple[float, float], expected: float) -> None:
    assert g.angle_between_vectors(u, v) == pytest.approx(expected)


def test_signed_angle_2d_counterclockwise_positive() -> None:
    assert g.signed_angle_2d((1, 0), (0, 1)) == pytest.approx(90.0)
    assert g.signed_angle_2d((1, 0), (0, -1)) == pytest.approx(-90.0)
    assert g.signed_angle_2d((1, 0), (-1, 0)) == pytest.approx(180.0)


def test_horizontal_inclination_spec_example() -> None:
    # 문서 예시: L = (600, -180), R = (400, -200) → atan2(20, 200) = 5.710593°
    expected = DEG(math.atan2(20, 200))
    assert expected == pytest.approx(5.710593, abs=1e-6)
    assert g.horizontal_inclination((600, -180), (400, -200)) == pytest.approx(expected, abs=1e-9)
    # 오른쪽이 높으면 음수, 같은 높이면 0
    assert g.horizontal_inclination((600, -200), (400, -180)) == pytest.approx(-expected)
    assert g.horizontal_inclination((600, -200), (400, -200)) == 0.0


def test_horizontal_inclination_uses_anatomical_names_not_screen_side() -> None:
    # 거울 표시처럼 좌우 x 위치가 바뀌어도 dx = |Δx|이므로 '왼쪽 점이 높다' → 양수 유지
    a = g.horizontal_inclination((600, -180), (400, -200))
    b = g.horizontal_inclination((400, -180), (600, -200))
    assert a == pytest.approx(b)


def test_vertical_inclination_spec_example() -> None:
    # H = (500, -400), S = (520, -200) → V = (20, 200) → atan2(20, 200) = 5.710593°(영상 오른쪽 +)
    assert g.vertical_inclination((500, -400), (520, -200)) == pytest.approx(DEG(math.atan2(20, 200)))
    assert g.vertical_inclination((500, -400), (480, -200)) == pytest.approx(-DEG(math.atan2(20, 200)))
    assert g.vertical_inclination((500, -400), (500, -200)) == 0.0


def test_zero_length_and_non_finite_rejected() -> None:
    with pytest.raises(g.GeometryError):
        g.signed_angle_2d((0, 0), (1, 0))
    with pytest.raises(g.GeometryError):
        g.horizontal_inclination((1, 1), (1, 1))
    with pytest.raises(g.GeometryError):
        g.as_point((float("nan"), 0))
    with pytest.raises(g.GeometryError):
        g.normalize_distance(1.0, 0.0)
    with pytest.raises(g.GeometryError):
        g.normalize_distance(1.0, 1e-12)


def test_vectorized_returns_nan_not_values_for_degenerate_input() -> None:
    left = np.array([[1.0, 1.0], [np.nan, 0.0], [600, -180]])
    right = np.array([[1.0, 1.0], [0.0, 0.0], [400, -200]])
    out = g.v_horizontal_inclination(left, right)
    assert np.isnan(out[0]) and np.isnan(out[1])
    assert out[2] == pytest.approx(5.710593, abs=1e-6)


def test_project_point_to_line() -> None:
    assert list(g.project_point_to_line((3, 4), (0, 0), (10, 0))) == pytest.approx([3.0, 0.0])


# ── 좌표 변환·종횡비 ──────────────────────────────────────────────────────────


def test_aspect_ratio_spec_example() -> None:
    # 1280×720: A(0.25,0.25) → (320,180), B(0.5,0.5) → (640,360)
    px = normalized_to_pixels(np.array([[0.25, 0.25], [0.5, 0.5]]), 1280, 720)
    assert px.tolist() == [[320.0, 180.0], [640.0, 360.0]]
    # 정규화 좌표 그대로 계산한 각도(45°)와 픽셀 좌표 각도(atan2(180, 320)=29.36°)는 다르다 → 반드시 픽셀 좌표로 계산
    norm_angle = DEG(math.atan2(0.25, 0.25))
    pix_angle = DEG(math.atan2(180, 320))
    assert norm_angle == pytest.approx(45.0)
    assert pix_angle == pytest.approx(29.357753, abs=1e-6)


@pytest.mark.parametrize(("w", "h"), [(1280, 720), (640, 480), (720, 1280), (1920, 1080)])
def test_angle_from_normalized_matches_pixel_geometry(w: int, h: int) -> None:
    # 같은 실제(픽셀) 기하: 왼쪽 점이 Δy=0.05h 높고 Δx=0.2w 떨어짐 → 기대각 = atan2(0.05h, 0.2w)
    l_n = np.array([[0.6, 0.45]])
    r_n = np.array([[0.4, 0.50]])
    lc = normalized_to_cartesian(l_n, w, h)
    rc = normalized_to_cartesian(r_n, w, h)
    got = g.v_horizontal_inclination(lc, rc)[0]
    assert got == pytest.approx(DEG(math.atan2(0.05 * h, 0.2 * w)))


def test_same_aspect_different_resolution_gives_same_angle() -> None:
    l_n, r_n = np.array([[0.6, 0.45]]), np.array([[0.4, 0.5]])
    a = g.v_horizontal_inclination(normalized_to_cartesian(l_n, 1280, 720), normalized_to_cartesian(r_n, 1280, 720))[0]
    b = g.v_horizontal_inclination(normalized_to_cartesian(l_n, 1920, 1080), normalized_to_cartesian(r_n, 1920, 1080))[
        0
    ]
    assert a == pytest.approx(b)


def test_cartesian_y_up_and_mirror_display_transform() -> None:
    c = normalized_to_cartesian(np.array([[0.5, 0.25]]), 100, 100)
    assert c.tolist() == [[50.0, -25.0]]
    assert mirror_normalized_x(np.array([[0.2, 0.3]])).tolist() == [[0.8, 0.3]]


def test_out_of_frame_coordinates_are_converted_not_clipped() -> None:
    px = normalized_to_pixels(np.array([[1.2, -0.1]]), 1000, 500)
    assert px.tolist() == [[pytest.approx(1200.0), pytest.approx(-50.0)]]
