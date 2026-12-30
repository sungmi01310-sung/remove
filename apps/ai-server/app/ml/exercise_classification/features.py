"""프레임 단위 Feature 계산 — 학습과 추론이 같은 함수를 쓴다(Training/Inference parity).

입력은 STEP 08 좌표(FrameArrays)뿐이다. 운동 종류·환자·기관·파일명 같은 정답 관련 정보는 받지 않는다(Label Leakage
방지).

좌표 정규화(STEP 09~10 coordinate_transform 재사용):
    X = x_n · W,  Y = −y_n · H                       (종횡비 보정 Cartesian 픽셀)
    hipCenter = (L_HIP + R_HIP) / 2,  shoulderCenter = (L_SHOULDER + R_SHOULDER) / 2
        (한쪽만 유효하면 그 점 — 측면 촬영에서 반대쪽이 가려진 경우)
    torsoScale = ‖shoulderCenter − hipCenter‖          (< 0.05·min(W,H)이면 기준 불안정 → 해당 프레임 좌표 무효)
    p̂_j = (p_j − hipCenter) / torsoScale

관절 각도(STEP 10 joint_angles와 같은 식): θ = atan2(|u×v|, u·v), 굽힘 추정값 = 180 − θ, 어깨 들기 = θ.
무효 값은 NaN으로 두고 Mask로 구분한다(0으로 채우는 것은 정규화 이후 단계에서만).
2D 영상 좌표만 사용한다(World Landmark와 섞지 않음).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.analysis.exercise.joint_angles import v_interior_angle
from app.ml.exercise_classification.constants import (
    ANGLES,
    JOINT_INDICES,
    MIN_PRESENCE,
    MIN_TORSO_RATIO,
    MIN_VECTOR_LENGTH_RATIO,
    MIN_VISIBILITY,
)
from app.preprocessing.coordinate_transform import normalized_to_cartesian
from app.preprocessing.landmark_reader import FrameArrays

F64 = NDArray[np.float64]

# 프레임 품질 사유
FRAME_OK = "OK"
FRAME_NO_POSE = "NO_POSE"
FRAME_REFERENCE_INVALID = "REFERENCE_INVALID"  # 엉덩이·어깨 중심 또는 몸통 길이 불안정


@dataclass
class FrameFeatures:
    """N개 프레임의 Feature(정규화 전). NaN = 측정 불가."""

    t_ms: F64  # (N,)
    segment: NDArray[np.int64]  # (N,)
    coords: F64  # (N, 12, 2) 몸 중심·몸통 길이 기준 정규화 좌표
    joint_valid: NDArray[np.bool_]  # (N, 12)
    angles: F64  # (N, 6) 도
    angle_valid: NDArray[np.bool_]  # (N, 6)
    detected: NDArray[np.bool_]  # (N,)
    reference_valid: NDArray[np.bool_]  # (N,) 정규화 기준(엉덩이·어깨 중심, 몸통 길이) 유효
    frame_size: F64  # (N, 2) W, H


def landmark_valid(frames: FrameArrays) -> NDArray[np.bool_]:
    """(N, 33) 좌표 유한 + 화면 안 + visibility·presence(값이 있으면) 기준 이상 + 사람 검출."""
    n = frames.normalized
    x, y, vis, pres = n[..., 0], n[..., 1], n[..., 3], n[..., 4]
    ok = np.isfinite(x) & np.isfinite(y) & (x >= 0) & (x <= 1) & (y >= 0) & (y <= 1)
    ok &= ~(np.isfinite(vis) & (vis < MIN_VISIBILITY))
    ok &= ~(np.isfinite(pres) & (pres < MIN_PRESENCE))
    ok &= frames.detected[:, None]
    return ok


def _center(cart: F64, valid33: NDArray[np.bool_], a: int, b: int) -> tuple[F64, NDArray[np.bool_]]:
    """좌우 두 점이 모두 유효하면 중점, 하나만 유효하면 그 점(측면 촬영에서 반대쪽이 가려진 경우 — 측면에서는 두 점이
    거의 겹침).
    """
    va, vb = valid33[:, a], valid33[:, b]
    both = va & vb
    c = np.where(both[:, None], (cart[:, a] + cart[:, b]) / 2.0, np.where(va[:, None], cart[:, a], cart[:, b]))
    ok = va | vb
    return np.where(ok[:, None], c, np.nan), ok


def compute_frame_features(frames: FrameArrays) -> FrameFeatures:
    n = frames.count
    valid33 = landmark_valid(frames)
    w, h = frames.frame_width, frames.frame_height
    cart = normalized_to_cartesian(frames.normalized[..., :2], w, h)  # (N, 33, 2)
    size_ok = np.isfinite(w) & (w > 0) & np.isfinite(h) & (h > 0)
    min_side = np.where(size_ok, np.minimum(w, h), np.nan)

    hip_c, hip_ok = _center(cart, valid33, 23, 24)
    sh_c, sh_ok = _center(cart, valid33, 11, 12)
    with np.errstate(invalid="ignore"):
        torso = np.hypot(*(sh_c - hip_c).T)
    ref_ok = hip_ok & sh_ok & size_ok
    ref_ok &= np.isfinite(torso) & (torso >= MIN_TORSO_RATIO * np.nan_to_num(min_side, nan=np.inf))

    joints = cart[:, list(JOINT_INDICES)]  # (N, 12, 2)
    jv = valid33[:, list(JOINT_INDICES)] & ref_ok[:, None]
    scale = np.where(ref_ok, torso, np.nan)
    with np.errstate(invalid="ignore", divide="ignore"):
        coords = (joints - hip_c[:, None, :]) / scale[:, None, None]
    coords[~jv] = np.nan

    angles = np.full((n, len(ANGLES)), np.nan)
    av = np.zeros((n, len(ANGLES)), dtype=bool)
    min_len = MIN_VECTOR_LENGTH_RATIO * min_side
    for k, (_name, (a, b, c), convention) in enumerate(ANGLES):
        ang, _reason = v_interior_angle(cart[:, a], cart[:, b], cart[:, c], min_len)
        ok = valid33[:, a] & valid33[:, b] & valid33[:, c] & np.isfinite(ang)
        val = 180.0 - ang if convention == "FLEXION_PROXY_180_MINUS_INTERIOR" else ang
        angles[ok, k] = val[ok]
        av[:, k] = ok

    return FrameFeatures(
        t_ms=frames.relative_time_ms.astype(np.float64),
        segment=frames.segment_index.astype(np.int64),
        coords=coords,
        joint_valid=jv,
        angles=angles,
        angle_valid=av,
        detected=frames.detected.copy(),
        reference_valid=ref_ok,
        frame_size=np.stack([w, h], axis=1),
    )


def frame_quality(ff: FrameFeatures) -> list[str]:
    return [
        FRAME_NO_POSE if not d else (FRAME_OK if r else FRAME_REFERENCE_INVALID)
        for d, r in zip(ff.detected, ff.reference_valid, strict=True)
    ]
