"""Joint Angle Calculator — 세 Landmark A-B-C에서 꼭짓점 B의 영상 투영(2D) 각도.

공식(문서 66):
    u = A − B,  v = C − B
    dot   = u·v
    cross = u.x·v.y − u.y·v.x
    angle = degrees(atan2(|cross|, dot))   ∈ [0°, 180°]

- 좌표계: STEP 09 종횡비 보정 좌표(IMAGE_CARTESIAN_PX). x = x_n·W, y = −y_n·H.
  정규화 좌표(x_n, y_n)로 바로 계산하면 종횡비 때문에 각도가 달라지므로 사용하지 않는다.
- 측정값 종류: PROJECTED_2D_ANGLE. MediaPipe world(3D 추정) 좌표는 섞지 않는다
  (별도 Metric이 필요하면 별도 좌표계로 분리).
- 유효하지 않은 각도는 NaN(호출자가 null로 직렬화)과 사유 코드로 표시한다 — 0으로 채우지 않는다.
- arccos 방식은 검증용으로만 제공한다(코사인 값을 [-1, 1]로 clamp).
- NumPy float64 벡터화가 기본이다. Python 루프 구현은 결과 동일성 테스트와 벤치마크 비교용이다.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from app.analysis.exercise.constants import (
    ALGORITHM_VERSION,
    ANGLE_REASON_LOW_VISIBILITY,
    ANGLE_REASON_MISSING_LANDMARK,
    ANGLE_REASON_NO_POSE,
    ANGLE_REASON_NON_FINITE,
    ANGLE_REASON_OK,
    ANGLE_REASON_OUT_OF_FRAME,
    ANGLE_REASON_SHORT_VECTOR,
    ANGLE_UNIT,
    COMMON_LIMITATIONS,
    COORDINATE_SYSTEM,
    LANDMARK_NAMES,
    MEASUREMENT_KIND,
    BodySide,
)
from app.analysis.exercise.registry import ExerciseAnalysisDefinition, metric_spec
from app.preprocessing.coordinate_transform import normalized_to_cartesian
from app.preprocessing.frame_validation import (
    REASON_INVALID_COORDINATE,
    REASON_LOW_VISIBILITY,
    REASON_NO_POSE,
    REASON_OUT_OF_FRAME,
    landmark_usability,
)
from app.preprocessing.landmark_reader import FrameArrays

FloatArray = NDArray[np.float64]

# ── 스칼라(검증 가능한 정의) ──────────────────────────────────────────────────


def interior_angle_deg(
    a: Sequence[float], b: Sequence[float], c: Sequence[float], min_vector_length: float = 1e-9
) -> float | None:
    """꼭짓점 b의 내부각(도). 좌표가 유한하지 않거나 벡터가 min_vector_length보다 짧으면 None."""
    ax, ay = float(a[0]), float(a[1])
    bx, by = float(b[0]), float(b[1])
    cx, cy = float(c[0]), float(c[1])
    if not all(math.isfinite(v) for v in (ax, ay, bx, by, cx, cy)):
        return None
    ux, uy = ax - bx, ay - by
    vx, vy = cx - bx, cy - by
    if math.hypot(ux, uy) < min_vector_length or math.hypot(vx, vy) < min_vector_length:
        return None
    cross = ux * vy - uy * vx
    dot = ux * vx + uy * vy
    return math.degrees(math.atan2(abs(cross), dot))


def interior_angle_arccos_deg(
    a: Sequence[float], b: Sequence[float], c: Sequence[float], min_vector_length: float = 1e-9
) -> float | None:
    """검증용: arccos(u·v / |u||v|). 부동소수점 오차로 |cos|>1이 되지 않도록 clamp."""
    u = np.asarray(a, dtype=np.float64)[:2] - np.asarray(b, dtype=np.float64)[:2]
    v = np.asarray(c, dtype=np.float64)[:2] - np.asarray(b, dtype=np.float64)[:2]
    if not (np.all(np.isfinite(u)) and np.all(np.isfinite(v))):
        return None
    nu, nv = float(np.linalg.norm(u)), float(np.linalg.norm(v))
    if nu < min_vector_length or nv < min_vector_length:
        return None
    cos = float(np.dot(u, v) / (nu * nv))
    return math.degrees(math.acos(max(-1.0, min(1.0, cos))))


# ── 벡터화(N 프레임) ──────────────────────────────────────────────────────────


def v_interior_angle(
    a: FloatArray, b: FloatArray, c: FloatArray, min_vector_length: FloatArray | float
) -> tuple[FloatArray, NDArray[np.int8]]:
    """a, b, c: (N, 2). 반환: (각도(N,) — 무효는 NaN, 사유 코드(N,)).

    사유: NON_FINITE(좌표 NaN/Inf) > SHORT_VECTOR(벡터 길이 < min_vector_length).
    """
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    c = np.asarray(c, dtype=np.float64)
    u = a - b
    v = c - b
    with np.errstate(invalid="ignore"):
        cross = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
        dot = u[:, 0] * v[:, 0] + u[:, 1] * v[:, 1]
        angle = np.degrees(np.arctan2(np.abs(cross), dot))
        nu = np.hypot(u[:, 0], u[:, 1])
        nv = np.hypot(v[:, 0], v[:, 1])
    reason = np.zeros(angle.shape, dtype=np.int8)
    finite = np.isfinite(a).all(axis=1) & np.isfinite(b).all(axis=1) & np.isfinite(c).all(axis=1)
    min_len = np.broadcast_to(np.asarray(min_vector_length, dtype=np.float64), angle.shape)
    short = finite & ((nu < min_len) | (nv < min_len))
    reason[short] = ANGLE_REASON_SHORT_VECTOR
    reason[~finite] = ANGLE_REASON_NON_FINITE
    angle = angle.astype(np.float64, copy=True)
    angle[reason != ANGLE_REASON_OK] = np.nan
    return angle, reason


def loop_interior_angle(
    a: FloatArray, b: FloatArray, c: FloatArray, min_vector_length: FloatArray | float
) -> FloatArray:
    """Python 루프 참조 구현(벡터화 결과 동일성·성능 비교용)."""
    n = a.shape[0]
    min_len = np.broadcast_to(np.asarray(min_vector_length, dtype=np.float64), (n,))
    out = np.full(n, np.nan)
    for i in range(n):
        v = interior_angle_deg(a[i], b[i], c[i], float(min_len[i]))
        if v is not None:
            out[i] = v
    return out


# ── Landmark 프레임 → 관절 각도 시계열 ─────────────────────────────────────────


@dataclass
class JointAngleSeries:
    """프레임별 관절 각도(원본 프레임 순서, NaN = 측정 불가)."""

    interior: FloatArray  # (N,) 꼭짓점 내부각
    primary: FloatArray  # (N,) Primary Metric(굽힘 추정값 = 180 − 내부각, 또는 내부각)
    reason: NDArray[np.int8]  # (N,) ANGLE_REASON_*
    landmark_indices: tuple[int, int, int]

    @property
    def valid(self) -> NDArray[np.bool_]:
        return self.reason == ANGLE_REASON_OK


def _joint_reason(
    usab_reason: NDArray[np.int8], cols: tuple[int, int, int], normalized: FloatArray
) -> NDArray[np.int8]:
    """세 관절의 STEP 08 사용 가능 사유를 각도 사유 코드로 합친다.

    우선순위: 미검출 > 누락 > 비유한 > 화면 밖·저가시성.
    """
    n = usab_reason.shape[0]
    out = np.zeros(n, dtype=np.int8)
    xy = normalized[:, list(cols), :2]  # (N, 3, 2)
    missing = np.isnan(xy).any(axis=(1, 2))
    non_finite = np.isinf(xy).any(axis=(1, 2))
    r = usab_reason[:, list(cols)]
    low_vis = (r == REASON_LOW_VISIBILITY).any(axis=1)
    out_of_frame = (r == REASON_OUT_OF_FRAME).any(axis=1)
    no_pose = (r == REASON_NO_POSE).any(axis=1)
    invalid = (r == REASON_INVALID_COORDINATE).any(axis=1)
    out[out_of_frame] = ANGLE_REASON_OUT_OF_FRAME
    out[low_vis] = ANGLE_REASON_LOW_VISIBILITY
    out[invalid & non_finite] = ANGLE_REASON_NON_FINITE
    out[invalid & missing] = ANGLE_REASON_MISSING_LANDMARK
    out[no_pose] = ANGLE_REASON_NO_POSE
    return out


def compute_joint_angles(
    frames: FrameArrays, definition: ExerciseAnalysisDefinition, side: BodySide
) -> JointAngleSeries:
    cols = definition.required_landmarks[side]
    spec = metric_spec(definition.primary_metric)
    usab = landmark_usability(frames, definition)
    # 종횡비 보정 Cartesian 픽셀(프레임마다 크기가 다를 수 있음 — 프레임별 W·H 사용)
    cart = normalized_to_cartesian(frames.normalized[..., :2], frames.frame_width, frames.frame_height)
    min_len = definition.min_vector_length_ratio * np.minimum(frames.frame_width, frames.frame_height)
    interior, vec_reason = v_interior_angle(cart[:, cols[0]], cart[:, cols[1]], cart[:, cols[2]], min_len)
    reason = _joint_reason(usab.reason, cols, frames.normalized)
    reason = np.where(reason == ANGLE_REASON_OK, vec_reason, reason).astype(np.int8)
    interior = interior.copy()
    interior[reason != ANGLE_REASON_OK] = np.nan
    primary = 180.0 - interior if spec["convention"] == "FLEXION_PROXY_180_MINUS_INTERIOR" else interior.copy()
    return JointAngleSeries(interior=interior, primary=primary, reason=reason, landmark_indices=cols)


def metric_metadata(definition: ExerciseAnalysisDefinition, side: BodySide) -> list[dict[str, Any]]:
    """Metric 메타데이터(결과 jointAngleSummary.metrics). Primary + (굽힘 추정값이면) 내부각."""
    spec = metric_spec(definition.primary_metric)
    cols = definition.required_landmarks[side]
    common = {
        "unit": ANGLE_UNIT,
        "joint": spec["joint"],
        "bodySide": side,
        "coordinateSystem": COORDINATE_SYSTEM,
        "measurementKind": MEASUREMENT_KIND,
        "landmarkIndices": list(cols),
        "landmarkNames": [LANDMARK_NAMES[i] for i in cols],
        "algorithmVersion": ALGORITHM_VERSION,
    }
    limitations = list(COMMON_LIMITATIONS)
    if spec["joint"] == "SHOULDER":
        limitations.append("NOT_CLINICAL_SHOULDER_ABDUCTION_ANGLE")
    out = [
        {
            **common,
            "metricCode": definition.primary_metric,
            "angleConvention": spec["convention"],
            "role": "PRIMARY",
            "measurementLimitations": limitations,
        }
    ]
    if spec["interior_metric"]:
        out.append(
            {
                **common,
                "metricCode": spec["interior_metric"],
                "angleConvention": "INTERIOR_ANGLE",
                "role": "SUPPORTING",
                "measurementLimitations": list(COMMON_LIMITATIONS),
            }
        )
    return out
