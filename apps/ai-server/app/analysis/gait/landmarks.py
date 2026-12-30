"""하체 Landmark 처리·좌표 변환(문서 87 §좌표 변환).

공식(STEP 09·10 공통 변환 재사용 — coordinate_transform.normalized_to_cartesian):
    xPixel = normalizedX × imageWidth,  yPixel = −normalizedY × imageHeight
    hipCenter = (leftHip + rightHip) / 2         (한쪽만 사용 가능하면 그 점 — 측면 촬영 가림 대비, 사용 횟수 기록)
    shoulderCenter = (leftShoulder + rightShoulder) / 2
    torsoScale = ‖shoulderCenter − hipCenter‖    (픽셀, 프레임별)
    directionSign = +1 (영상 왼쪽→오른쪽), −1 (오른쪽→왼쪽)
    heelRelativeX = directionSign × (heelX − hipCenterX)       (픽셀)
    heelRelativeNormalized = heelRelativeX / representativeTorsoScale   (BODY_SCALE_RATIO)

- representativeTorsoScale = 유효 프레임 torsoScale의 중앙값(정책 SESSION_MEDIAN_TORSO_SCALE, 알고리즘 버전에 포함).
  프레임별 변동((Q3−Q1)/median)이 크면 원근 변화·추정 불안정으로 TORSO_SCALE_UNSTABLE을 표시한다.
- torsoScale은 영상에서 추정한 기준 길이일 뿐 cm·m가 아니다.
- 해부학적 LEFT/RIGHT는 MediaPipe Landmark 인덱스로만 정한다(화면 좌우 위치로 정하지 않음).
  거울 표시(cameraMirrored)는 화면 전용 — 측정 좌표는 원본 추론 입력 기준이므로 뒤집지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from numpy.typing import NDArray

from app.analysis.exercise.joint_angles import v_interior_angle
from app.analysis.gait.constants import (
    LEFT_HIP,
    LEFT_SHOULDER,
    RIGHT_HIP,
    RIGHT_SHOULDER,
    SIDE_LANDMARKS,
    SIDES,
    Side,
)
from app.analysis.gait.registry import GaitConfig
from app.preprocessing.coordinate_transform import normalized_to_cartesian
from app.preprocessing.frame_validation import LandmarkUsability, landmark_usability
from app.preprocessing.landmark_reader import FrameArrays

FloatArray = NDArray[np.float64]
BoolArray = NDArray[np.bool_]

TORSO_SCALE_POLICY = "SESSION_MEDIAN_TORSO_SCALE"


@dataclass
class SideSignals:
    heel_rel_px: FloatArray  # 진행 방향 부호 적용 신체 상대 전후 위치(픽셀)
    toe_rel_px: FloatArray
    ankle_rel_px: FloatArray
    heel_rel: FloatArray  # BODY_SCALE_RATIO
    toe_rel: FloatArray
    ankle_rel: FloatArray
    foot_vertical: FloatArray  # (heelY − hipCenterY) / scale — 위쪽 +
    knee_flexion: FloatArray  # 180 − 내부각(Hip-Knee-Ankle)
    ankle_included: FloatArray  # 내부각(Knee-Ankle-FootIndex)
    trunk_thigh: FloatArray  # 내부각(Shoulder-Hip-Knee)
    heel_valid: BoolArray
    toe_valid: BoolArray
    ankle_valid: BoolArray


@dataclass
class GaitFrames:
    t: FloatArray
    keep: BoolArray  # Timestamp 검증 통과
    usab: LandmarkUsability
    hip_center: FloatArray  # (N, 2) 픽셀(Cartesian)
    hip_center_valid: BoolArray
    single_hip_frames: int
    shoulder_center: FloatArray
    torso_scale_px: FloatArray  # (N,) NaN = 측정 불가
    representative_scale_px: float | None
    torso_scale_relative_iqr: float | None
    trunk_lean: FloatArray  # 부호 각도(진행 방향 기울기 +)
    sides: dict[Side, SideSignals] = field(default_factory=dict)
    direction_sign: int = 1


def _center(c: FloatArray, ok: BoolArray, a: int, b: int) -> tuple[FloatArray, BoolArray, NDArray[np.int64]]:
    both = ok[:, a] & ok[:, b]
    only_a = ok[:, a] & ~ok[:, b]
    only_b = ok[:, b] & ~ok[:, a]
    out = np.full((c.shape[0], 2), np.nan)
    out[both] = (c[both, a] + c[both, b]) / 2.0
    out[only_a] = c[only_a, a]
    out[only_b] = c[only_b, b]
    single = np.flatnonzero(only_a | only_b)
    return out, both | only_a | only_b, single


def extract_gait_frames(frames: FrameArrays, keep: BoolArray, cfg: GaitConfig, direction_sign: int) -> GaitFrames:
    usab = landmark_usability(frames, cfg)
    ok = usab.usable & keep[:, None]
    cart = normalized_to_cartesian(frames.normalized[..., :2], frames.frame_width, frames.frame_height)
    cart = np.where(ok[..., None], cart, np.nan)
    hip_c, hip_ok, single = _center(cart, ok, LEFT_HIP, RIGHT_HIP)
    sh_c, sh_ok, _ = _center(cart, ok, LEFT_SHOULDER, RIGHT_SHOULDER)
    torso = np.full(frames.count, np.nan)
    both = hip_ok & sh_ok
    torso[both] = np.hypot(*(sh_c[both] - hip_c[both]).T)
    torso[torso < cfg.min_torso_scale_px] = np.nan
    finite = torso[np.isfinite(torso)]
    rep = float(np.median(finite)) if finite.size else None
    rel_iqr = None
    if finite.size >= 4 and rep:
        q1, q3 = np.percentile(finite, [25, 75])
        rel_iqr = float((q3 - q1) / rep)
    sgn = float(direction_sign)
    # 몸통 기울기: 골반 중심→어깨 중심 벡터와 수직축 사이 부호 각도(진행 방향으로 기울면 +)
    trunk = np.full(frames.count, np.nan)
    v = sh_c - hip_c
    with np.errstate(invalid="ignore"):
        trunk[both] = np.degrees(np.arctan2(sgn * v[both, 0], v[both, 1]))
    out = GaitFrames(
        t=frames.relative_time_ms.astype(np.float64),
        keep=keep,
        usab=usab,
        hip_center=hip_c,
        hip_center_valid=hip_ok,
        single_hip_frames=int(single.size),
        shoulder_center=sh_c,
        torso_scale_px=torso,
        representative_scale_px=rep,
        torso_scale_relative_iqr=rel_iqr,
        trunk_lean=trunk,
        direction_sign=direction_sign,
    )
    scale = rep if rep else np.nan
    min_len = (rep or 0.0) * 0.02
    for side in SIDES:
        lm = SIDE_LANDMARKS[side]
        heel, toe, ankle = cart[:, lm["heel"]], cart[:, lm["toe"]], cart[:, lm["ankle"]]
        knee, hip, shoulder = cart[:, lm["knee"]], cart[:, lm["hip"]], cart[:, lm["shoulder"]]
        heel_ok = ok[:, lm["heel"]] & hip_ok
        toe_ok = ok[:, lm["toe"]] & hip_ok
        ankle_ok = ok[:, lm["ankle"]] & hip_ok
        hx = np.where(heel_ok, sgn * (heel[:, 0] - hip_c[:, 0]), np.nan)
        tx = np.where(toe_ok, sgn * (toe[:, 0] - hip_c[:, 0]), np.nan)
        ax = np.where(ankle_ok, sgn * (ankle[:, 0] - hip_c[:, 0]), np.nan)
        fy = np.where(heel_ok, heel[:, 1] - hip_c[:, 1], np.nan)
        interior_knee, _ = v_interior_angle(hip, knee, ankle, min_len)
        ankle_inc, _ = v_interior_angle(knee, ankle, toe, min_len)
        trunk_thigh, _ = v_interior_angle(shoulder, hip, knee, min_len)
        out.sides[side] = SideSignals(
            heel_rel_px=hx,
            toe_rel_px=tx,
            ankle_rel_px=ax,
            heel_rel=hx / scale,
            toe_rel=tx / scale,
            ankle_rel=ax / scale,
            foot_vertical=fy / scale,
            knee_flexion=180.0 - interior_knee,
            ankle_included=ankle_inc,
            trunk_thigh=trunk_thigh,
            heel_valid=heel_ok & np.isfinite(hx),
            toe_valid=toe_ok & np.isfinite(tx),
            ankle_valid=ankle_ok & np.isfinite(ax),
        )
    return out
