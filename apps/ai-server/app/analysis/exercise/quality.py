"""Exercise Analysis Quality — 분석 품질(데이터가 계산에 쓸 만한가)과 실제 운동 수행 상태를 구분한다.

Quality Status (STEP 09 SessionQualityStatus와의 대응: VALID≈SUFFICIENT_DATA, LIMITED≈PARTIAL_DATA,
INSUFFICIENT_DATA=INSUFFICIENT_DATA. 운동 분석에는 프로토콜 불일치·분석 불가 상태가 추가로 필요해 별도 Enum을 둔다):
    VALID                 분석 조건 충족
    LIMITED               결과는 있으나 제한(관측 비율 부족·공백·프로토콜 의심·중단된 반복 등)
    INSUFFICIENT_DATA     유효 관측·분석 가능 구간이 부족해 반복 횟수를 판단할 수 없음
    UNSUPPORTED_PROTOCOL  선택한 측면·촬영 방향을 이 운동 정의가 지원하지 않음
    NOT_ANALYZABLE        유효한 관절 각도 프레임이 하나도 없음

- 반복 횟수 0(관찰됐으나 완료 반복 없음)과 '판단 불가'(None)를 구분한다.
- 품질이 낮아도 값을 0으로 채우지 않는다. 기술 기준이며 의료 판정이 아니다.
- 촬영 방향은 좌표로 일부만 확인할 수 있다(완전 검증 불가 — CAPTURE_VIEW_NOT_FULLY_VERIFIABLE 항상 표시).
"""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import NDArray

from app.analysis.exercise.constants import (
    LEFT_ANKLE,
    LEFT_ELBOW,
    LEFT_HIP,
    LEFT_KNEE,
    LEFT_SHOULDER,
    LEFT_WRIST,
    RIGHT_ANKLE,
    RIGHT_ELBOW,
    RIGHT_HIP,
    RIGHT_KNEE,
    RIGHT_SHOULDER,
    RIGHT_WRIST,
    BodySide,
)
from app.analysis.exercise.registry import ExerciseAnalysisDefinition, capture_view_supported
from app.preprocessing.coordinate_transform import normalized_to_cartesian
from app.preprocessing.frame_validation import LandmarkUsability
from app.preprocessing.landmark_reader import FrameArrays

# 반복 분석을 시도할 최소 관측 비율(이보다 낮으면 INSUFFICIENT_DATA). 엔지니어링 기준.
MIN_COVERAGE_FOR_ANALYSIS = 0.3
# 정면: 어깨 너비 / 몸통 길이(중앙값)가 이보다 작으면 측면 촬영 의심(STEP 09 기준과 같음)
FRONT_MIN_SHOULDER_TRUNK_RATIO = 0.3
# 측면: 이보다 크면 정면 촬영 의심
SIDE_MAX_SHOULDER_TRUNK_RATIO = 0.6
# 측면: 반대쪽 관절의 visibility 중앙값이 선택한 쪽보다 이만큼 높으면 선택한 쪽이 카메라 반대편일 가능성
OCCLUSION_VISIBILITY_MARGIN = 0.15
# 연속 프레임 사이 몸통 중심 이동이 영상 너비의 이 비율을 넘으면 측정 대상 변경 의심
SUBJECT_JUMP_RATIO = 0.25

_MIRROR_JOINT = {
    LEFT_SHOULDER: RIGHT_SHOULDER,
    LEFT_ELBOW: RIGHT_ELBOW,
    LEFT_WRIST: RIGHT_WRIST,
    LEFT_HIP: RIGHT_HIP,
    LEFT_KNEE: RIGHT_KNEE,
    LEFT_ANKLE: RIGHT_ANKLE,
}
_MIRROR_JOINT.update({v: k for k, v in list(_MIRROR_JOINT.items())})

LIMITING_FLAGS = frozenset(
    {
        "FRAME_GAP",
        "OBSERVATION_GAP",
        "CAPTURE_PROTOCOL_MISMATCH",
        "SELECTED_SIDE_LIKELY_OCCLUDED",
        "POSSIBLE_SUBJECT_CHANGE",
        "INTERRUPTED_REPETITION",
        "INSUFFICIENT_OBSERVATION",
        "CAPTURE_SEGMENT_CHANGED",
        "FRAME_SIZE_CHANGED",
    }
)


def capture_protocol_check(
    frames: FrameArrays,
    usab: LandmarkUsability,
    keep: NDArray[np.bool_],
    d: ExerciseAnalysisDefinition,
    side: BodySide,
    view: str,
    camera_mirrored: bool | None,
) -> dict[str, Any]:
    flags: list[str] = ["CAMERA_ROLL_UNVERIFIED", "CAPTURE_VIEW_NOT_FULLY_VERIFIABLE"]
    supported = capture_view_supported(d, side, view)
    if not supported:
        flags.append("UNSUPPORTED_CAPTURE_VIEW")
    if camera_mirrored:
        # 거울 표시는 화면 전용이며 측정 좌표는 원본 영상 기준(좌우를 뒤집지 않음)
        flags.append("MIRRORED_PREVIEW_NOT_USED_FOR_MEASUREMENT")
    ratio = None
    rows = keep & usab.usable[:, [LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP]].all(axis=1)
    if rows.any():
        c = normalized_to_cartesian(
            frames.normalized[rows][..., :2], frames.frame_width[rows], frames.frame_height[rows]
        )
        sw = np.linalg.norm(c[:, LEFT_SHOULDER] - c[:, RIGHT_SHOULDER], axis=1)
        trunk = np.linalg.norm(
            (c[:, LEFT_SHOULDER] + c[:, RIGHT_SHOULDER]) / 2 - (c[:, LEFT_HIP] + c[:, RIGHT_HIP]) / 2, axis=1
        )
        ok = trunk > 1e-6
        if ok.any():
            ratio = float(np.median(sw[ok] / trunk[ok]))
            if view == "FRONT" and ratio < FRONT_MIN_SHOULDER_TRUNK_RATIO:
                flags.append("CAPTURE_PROTOCOL_MISMATCH")
            if view in ("LEFT_SIDE", "RIGHT_SIDE") and ratio > SIDE_MAX_SHOULDER_TRUNK_RATIO:
                flags.append("CAPTURE_PROTOCOL_MISMATCH")
    # 측면 촬영: 선택한 쪽 관절이 카메라 반대편(가림)일 가능성
    vis_selected = vis_other = None
    if view in ("LEFT_SIDE", "RIGHT_SIDE") and frames.visibility_provided:
        cols = list(d.required_landmarks[side])
        other = [_MIRROR_JOINT[i] for i in cols]
        det = keep & frames.detected
        if det.any():
            vs = frames.normalized[det][:, cols, 3]
            vo = frames.normalized[det][:, other, 3]
            if np.isfinite(vs).any() and np.isfinite(vo).any():
                vis_selected = float(np.nanmedian(vs))
                vis_other = float(np.nanmedian(vo))
                if vis_other - vis_selected > OCCLUSION_VISIBILITY_MARGIN:
                    flags.append("SELECTED_SIDE_LIKELY_OCCLUDED")
    # 측정 대상 변경 의심(몸통 중심의 급격한 이동)
    jumps = 0
    rows2 = keep & usab.usable[:, [LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP]].all(axis=1)
    idx = np.flatnonzero(rows2)
    if idx.size > 1:
        n = frames.normalized[idx]
        cx = (n[:, LEFT_SHOULDER, 0] + n[:, RIGHT_SHOULDER, 0] + n[:, LEFT_HIP, 0] + n[:, RIGHT_HIP, 0]) / 4
        cy = (n[:, LEFT_SHOULDER, 1] + n[:, RIGHT_SHOULDER, 1] + n[:, LEFT_HIP, 1] + n[:, RIGHT_HIP, 1]) / 4
        dx = np.diff(cx) * frames.frame_width[idx][1:]
        dy = np.diff(cy) * frames.frame_height[idx][1:]
        dt = np.diff(frames.relative_time_ms[idx])
        dist = np.hypot(dx, dy)
        jumps = int(((dist > SUBJECT_JUMP_RATIO * frames.frame_width[idx][1:]) & (dt <= d.max_frame_gap_ms)).sum())
        if jumps:
            flags.append("POSSIBLE_SUBJECT_CHANGE")
    return {
        "supported": supported,
        "flags": flags,
        "shoulderTrunkRatio": ratio,
        "selectedSideVisibilityMedian": vis_selected,
        "oppositeSideVisibilityMedian": vis_other,
        "subjectJumpCount": jumps,
    }


def decide_quality(
    *,
    protocol_supported: bool,
    valid_frames: int,
    observation_coverage: float | None,
    analyzable_segments: int,
    min_observation_coverage: float,
    flags: set[str],
) -> str:
    if valid_frames == 0:
        return "NOT_ANALYZABLE"
    if not protocol_supported:
        return "UNSUPPORTED_PROTOCOL"
    if analyzable_segments == 0 or observation_coverage is None or observation_coverage < MIN_COVERAGE_FOR_ANALYSIS:
        return "INSUFFICIENT_DATA"
    if observation_coverage < min_observation_coverage or flags & LIMITING_FLAGS:
        return "LIMITED"
    return "VALID"
