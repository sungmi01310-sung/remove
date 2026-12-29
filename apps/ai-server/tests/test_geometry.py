import math

import pytest

from app.utils.geometry import GeometryError, angle_between, distance, joint_angle, norm, path_length, vector


def test_vector_and_distance_2d_and_3d() -> None:
    assert list(vector([0, 0], [3, 4])) == [3, 4]
    assert distance([0, 0], [3, 4]) == pytest.approx(5.0)
    assert distance([1, 2, 3], [1, 2, 3]) == 0.0
    assert norm([0, 3, 4]) == pytest.approx(5.0)


@pytest.mark.parametrize(
    ("a", "b", "c", "expected"),
    [
        ([1, 0], [0, 0], [0, 1], 90.0),
        ([1, 0], [0, 0], [1, 0], 0.0),
        ([1, 0], [0, 0], [-1, 0], 180.0),
        ([1, 1, 0], [0, 0, 0], [1, 0, 0], 45.0),
    ],
)
def test_joint_angle(a, b, c, expected) -> None:
    assert joint_angle(a, b, c) == pytest.approx(expected, abs=1e-6)


def test_angle_clipping_handles_floating_point_error() -> None:
    # 거의 평행한 벡터: cos가 1을 미세하게 넘더라도 NaN이 아니어야 한다.
    angle = angle_between([1e-8 + 1, 1e-8], [1 + 2e-8, 2e-8])
    assert not math.isnan(angle)
    assert angle == pytest.approx(0.0, abs=1e-4)


@pytest.mark.parametrize(
    ("u", "v"),
    [([0, 0], [1, 0]), ([1, 0], [0, 0])],
)
def test_zero_length_vector_is_rejected(u, v) -> None:
    with pytest.raises(GeometryError):
        angle_between(u, v)


@pytest.mark.parametrize("bad", [[1], [1, 2, 3, 4], [float("nan"), 0], [float("inf"), 0]])
def test_invalid_points_are_rejected(bad) -> None:
    with pytest.raises(GeometryError):
        norm(bad)


def test_dimension_mismatch_is_rejected() -> None:
    with pytest.raises(GeometryError):
        distance([0, 0], [0, 0, 0])


def test_path_length() -> None:
    assert path_length([]) == 0.0
    assert path_length([[0, 0]]) == 0.0
    assert path_length([[0, 0], [3, 4], [3, 8]]) == pytest.approx(9.0)
