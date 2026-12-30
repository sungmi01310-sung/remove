"""촬영 프로토콜 확인·품질 판정(문서 87·92).

지원 프로토콜(MVP): 고정 카메라 측면(LEFT_SIDE·RIGHT_SIDE) 직선 보행, 진행 방향 IMAGE_LEFT_TO_RIGHT·IMAGE_RIGHT_TO_LEFT,
보행 모드 OVERGROUND. 그 외(FRONT·BACK·TOWARDS/AWAY·TREADMILL·UNKNOWN)는 UNSUPPORTED_PROTOCOL —
정면·후면·트레드밀은 별도 검증 프로토콜이 없어 이번 단계에서 Metric을 제공하지 않는다.

전체 품질 상태(기존 STEP 10 품질 Enum과 같은 값):
    UNSUPPORTED_PROTOCOL > NOT_ANALYZABLE(골반·몸통 기준 측정 불가)
    > INSUFFICIENT_DATA(관측률·방향·유효 보행 구간·주기 부족)
    > LIMITED(일부 Metric 제한) > VALID
Metric별 상태는 각 요약에 따로 둔다 — 한쪽 발이 가려 좌우 비교가 불가능해도 다른 유효 Metric은 제공한다.
품질이 낮은 값을 임의 숫자로 채우지 않는다(null).
"""

from __future__ import annotations

from typing import Any

import numpy as np

from app.analysis.gait.constants import LEFT_HIP, RIGHT_HIP
from app.preprocessing.landmark_reader import FrameArrays

SUPPORTED_VIEWS = frozenset({"LEFT_SIDE", "RIGHT_SIDE"})
SUPPORTED_DIRECTIONS = frozenset({"IMAGE_LEFT_TO_RIGHT", "IMAGE_RIGHT_TO_LEFT"})
SUPPORTED_MODES = frozenset({"OVERGROUND"})
SUBJECT_JUMP_RATIO = 0.25  # 연속 프레임 골반 중심 이동 > 영상 폭 25% → 다른 사람 의심(STEP 10과 같은 기준)

LIMITING_FLAGS = frozenset(
    {
        "FOOT_OCCLUSION",
        "EVENT_SEQUENCE_MISMATCH",
        "TURN_DETECTED",
        "MULTIPLE_PERSON_SUSPECTED",
        "TORSO_SCALE_UNSTABLE",
        "EXCESSIVE_FRAME_GAP",
        "POSSIBLE_MISSED_EVENT",
        "SHORT_WALKING_SEGMENT",
    }
)


def check_protocol(view: str, direction: str, mode: str, camera_mirrored: bool | None) -> dict[str, Any]:
    flags: list[str] = []
    if view not in SUPPORTED_VIEWS:
        flags.append("UNSUPPORTED_CAPTURE_VIEW")
    if direction not in SUPPORTED_DIRECTIONS:
        flags.append("UNSUPPORTED_WALKING_DIRECTION")
    if mode not in SUPPORTED_MODES:
        flags.append("UNSUPPORTED_WALKING_MODE")
    if camera_mirrored:
        flags.append("MIRRORED_PREVIEW_NOT_USED_FOR_MEASUREMENT")
    return {
        "captureView": view,
        "walkingDirection": direction,
        "walkingMode": mode,
        "cameraMirrored": camera_mirrored,
        "supported": not any(f.startswith("UNSUPPORTED") for f in flags),
        "flags": flags,
        "supportedProtocol": "FIXED_CAMERA_SIDE_VIEW_STRAIGHT_OVERGROUND",
    }


def subject_jump_count(frames: FrameArrays, keep: np.ndarray, max_gap_ms: float) -> int:
    n = frames.normalized
    ok = keep & frames.detected & np.isfinite(n[:, LEFT_HIP, 0]) & np.isfinite(n[:, RIGHT_HIP, 0])
    idx = np.flatnonzero(ok)
    if idx.size < 2:
        return 0
    cx = (n[idx, LEFT_HIP, 0] + n[idx, RIGHT_HIP, 0]) / 2
    cy = (n[idx, LEFT_HIP, 1] + n[idx, RIGHT_HIP, 1]) / 2
    dx = np.diff(cx) * frames.frame_width[idx][1:]
    dy = np.diff(cy) * frames.frame_height[idx][1:]
    dt = np.diff(frames.relative_time_ms[idx])
    return int(((np.hypot(dx, dy) > SUBJECT_JUMP_RATIO * frames.frame_width[idx][1:]) & (dt <= max_gap_ms)).sum())


def decide_overall(
    *,
    protocol_supported: bool,
    analyzable: bool,
    insufficient_reasons: list[str],
    flags: set[str],
    complete_cycles: int,
) -> str:
    if not protocol_supported:
        return "UNSUPPORTED_PROTOCOL"
    if not analyzable:
        return "NOT_ANALYZABLE"
    if insufficient_reasons:
        return "INSUFFICIENT_DATA"
    if flags & LIMITING_FLAGS or complete_cycles < 2:
        return "LIMITED"
    return "VALID"
