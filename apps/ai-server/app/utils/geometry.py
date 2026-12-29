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
