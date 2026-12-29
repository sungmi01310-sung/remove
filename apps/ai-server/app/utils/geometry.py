"""기하 연산 유틸리티 (NumPy).

학습된 AI 모델이 아니라 결정적(deterministic) 수치 연산이다. 향후 자세·동작 분석 엔진이 Pose 좌표에서
관절 각도·거리를 계산할 때 재사용한다.

- 입력은 2D 또는 3D 좌표이며 유한값(NaN/Infinity 불가)이어야 한다.
- 길이가 0에 가까운 벡터의 각도는 정의되지 않으므로 GeometryError를 발생시킨다(임의 값 반환 금지).
- arccos 입력은 부동소수점 오차를 고려해 [-1, 1]로 clip한다.
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np
from numpy.typing import NDArray

EPSILON = 1e-9

FloatArray = NDArray[np.float64]


class GeometryError(ValueError):
    """기하 연산 입력이 유효하지 않을 때 발생한다."""


def as_point(value: Sequence[float] | FloatArray) -> FloatArray:
    arr = np.asarray(value, dtype=np.float64)
    if arr.ndim != 1 or arr.shape[0] not in (2, 3):
        raise GeometryError("point must have 2 or 3 coordinates")
    if not np.all(np.isfinite(arr)):
        raise GeometryError("point coordinates must be finite")
    return arr


def vector(start: Sequence[float] | FloatArray, end: Sequence[float] | FloatArray) -> FloatArray:
    a, b = as_point(start), as_point(end)
    if a.shape != b.shape:
        raise GeometryError("points must have the same dimension")
    return b - a


def norm(v: Sequence[float] | FloatArray) -> float:
    return float(np.linalg.norm(as_point(v)))


def distance(a: Sequence[float] | FloatArray, b: Sequence[float] | FloatArray) -> float:
    return float(np.linalg.norm(vector(a, b)))


def angle_between(u: Sequence[float] | FloatArray, v: Sequence[float] | FloatArray) -> float:
    """두 벡터 사이 각도(도, 0~180)."""
    a, b = as_point(u), as_point(v)
    if a.shape != b.shape:
        raise GeometryError("vectors must have the same dimension")
    na, nb = np.linalg.norm(a), np.linalg.norm(b)
    if na < EPSILON or nb < EPSILON:
        raise GeometryError("angle is undefined for a zero-length vector")
    cos = float(np.dot(a, b) / (na * nb))
    return float(np.degrees(np.arccos(np.clip(cos, -1.0, 1.0))))


def joint_angle(
    a: Sequence[float] | FloatArray, vertex: Sequence[float] | FloatArray, c: Sequence[float] | FloatArray
) -> float:
    """세 점 A-B(vertex)-C 에서 B의 내각(도, 0~180)."""
    return angle_between(vector(vertex, a), vector(vertex, c))


def path_length(points: Sequence[Sequence[float]]) -> float:
    if len(points) < 2:
        return 0.0
    arr = np.asarray([as_point(p) for p in points])
    return float(np.sum(np.linalg.norm(np.diff(arr, axis=0), axis=1)))


# ═════════════════════════════════════════════════════════════════════════════
# STEP 09 자세 측정용 함수
# - 스칼라 버전(검증 가능한 정의)과 벡터화 버전(N개 프레임 동시 계산)을 같은 공식으로 둔다.
# - 벡터화 버전은 유효하지 않은 입력(길이 ≤ EPSILON, 비유한값)에 NaN을 돌려주고, 호출자가 null로 바꾼다
#   (최종 JSON에는 NaN이 나가지 않는다).
# - 각도 단위는 도(degree). atan2 결과 범위는 (-180, 180].
# ═════════════════════════════════════════════════════════════════════════════

euclidean_distance = distance
vector_between = vector
vector_norm = norm


def midpoint(a: Sequence[float] | FloatArray, b: Sequence[float] | FloatArray) -> FloatArray:
    pa, pb = as_point(a), as_point(b)
    if pa.shape != pb.shape:
        raise GeometryError("points must have the same dimension")
    return (pa + pb) / 2.0


def dot_product(u: Sequence[float] | FloatArray, v: Sequence[float] | FloatArray) -> float:
    a, b = as_point(u), as_point(v)
    if a.shape != b.shape:
        raise GeometryError("vectors must have the same dimension")
    return float(np.dot(a, b))


angle_between_vectors = angle_between


def signed_angle_2d(u: Sequence[float] | FloatArray, v: Sequence[float] | FloatArray) -> float:
    """u에서 v로의 부호 있는 각도(도, (-180, 180]). 반시계 방향(+). theta = atan2(cross(u, v), dot(u, v))."""
    a, b = as_point(u), as_point(v)
    if a.shape != (2,) or b.shape != (2,):
        raise GeometryError("signed_angle_2d requires 2D vectors")
    if np.linalg.norm(a) < EPSILON or np.linalg.norm(b) < EPSILON:
        raise GeometryError("angle is undefined for a zero-length vector")
    cross = a[0] * b[1] - a[1] * b[0]
    return float(np.degrees(np.arctan2(cross, np.dot(a, b))))


def horizontal_inclination(left: Sequence[float] | FloatArray, right: Sequence[float] | FloatArray) -> float:
    """두 점을 잇는 선이 영상 수평축과 이루는 각도(도). Cartesian(y 위쪽 +) 좌표.

    theta = degrees(atan2(left.y - right.y, |left.x - right.x|)) → 범위 [-90, 90].
    양수 = left 점이 더 높음. 좌우 x 위치가 뒤바뀌어도(거울 표시) 점의 이름(해부학적 좌우)으로 부호가 정해진다.
    """
    lp, rp = as_point(left), as_point(right)
    dy = lp[1] - rp[1]
    dx = abs(lp[0] - rp[0])
    if np.hypot(dx, dy) < EPSILON:
        raise GeometryError("inclination is undefined for coincident points")
    return float(np.degrees(np.arctan2(dy, dx)))


def vertical_inclination(lower: Sequence[float] | FloatArray, upper: Sequence[float] | FloatArray) -> float:
    """lower→upper 벡터가 영상 수직축(위쪽)과 이루는 부호 있는 각도(도). theta = atan2(V.x, V.y).

    양수 = 영상 오른쪽으로 기울어짐(Cartesian). 범위 (-180, 180].
    """
    v = vector(lower, upper)
    if v.shape != (2,):
        raise GeometryError("vertical_inclination requires 2D points")
    if np.linalg.norm(v) < EPSILON:
        raise GeometryError("inclination is undefined for a zero-length vector")
    return float(np.degrees(np.arctan2(v[0], v[1])))


def normalize_distance(value: float, reference_length: float) -> float:
    if not np.isfinite(value) or not np.isfinite(reference_length) or reference_length < EPSILON:
        raise GeometryError("reference length must be positive and finite")
    return float(value / reference_length)


def project_point_to_line(
    point: Sequence[float] | FloatArray,
    line_start: Sequence[float] | FloatArray,
    line_end: Sequence[float] | FloatArray,
) -> FloatArray:
    """점을 두 점으로 정의된 직선에 정사영한 점."""
    p, a, b = as_point(point), as_point(line_start), as_point(line_end)
    d = b - a
    dd = float(np.dot(d, d))
    if dd < EPSILON**2:
        raise GeometryError("line is undefined for coincident points")
    return a + d * (float(np.dot(p - a, d)) / dd)


# ── 벡터화(N×2 배열) ─────────────────────────────────────────────────────────


def v_horizontal_inclination(left: FloatArray, right: FloatArray) -> FloatArray:
    dy = left[:, 1] - right[:, 1]
    dx = np.abs(left[:, 0] - right[:, 0])
    out = np.degrees(np.arctan2(dy, dx))
    out[~np.isfinite(out) | (np.hypot(dx, dy) < EPSILON)] = np.nan
    return out


def v_vertical_inclination(lower: FloatArray, upper: FloatArray, direction_sign: float = 1.0) -> FloatArray:
    v = upper - lower
    out = np.degrees(np.arctan2(direction_sign * v[:, 0], v[:, 1]))
    out[~np.isfinite(out) | (np.linalg.norm(v, axis=1) < EPSILON)] = np.nan
    return out


def v_norm(v: FloatArray) -> FloatArray:
    return np.linalg.norm(v, axis=1)
