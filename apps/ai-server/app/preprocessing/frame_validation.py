"""프레임·관절 사용 가능 여부(STEP 08 품질 정책 재사용: visibility·presence ≥ 0.5, 화면 안 좌표).

반환하는 마스크는 관절 단위다. 프레임 전체가 정상이어도 Metric마다 필요한 관절이 다르므로
측정 가능 여부는 Metric별로 다시 판단한다(frame_analyzer).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

import numpy as np
from numpy.typing import NDArray

from app.preprocessing.landmark_reader import FrameArrays

# 관절 단위 사유 코드(우선순위 순)
REASON_OK = 0
REASON_NO_POSE = 1
REASON_INVALID_COORDINATE = 2
REASON_LOW_VISIBILITY = 3
REASON_OUT_OF_FRAME = 4
REASON_NAMES = {
    REASON_NO_POSE: "NO_POSE",
    REASON_INVALID_COORDINATE: "INVALID_COORDINATE",
    REASON_LOW_VISIBILITY: "LOW_VISIBILITY",
    REASON_OUT_OF_FRAME: "OUT_OF_FRAME",
}


@dataclass
class LandmarkUsability:
    usable: NDArray[np.bool_]  # (N, 33)
    reason: NDArray[np.int8]  # (N, 33) 사유 코드(0 = 사용 가능)
    frame_valid: NDArray[np.bool_]  # (N,) 프레임 메타데이터(크기·시간) 유효


class VisibilityThresholds(Protocol):
    """visibility·presence 기준을 가진 설정(PostureConfig, 운동 분석 정의 등)."""

    @property
    def min_visibility(self) -> float: ...

    @property
    def min_presence(self) -> float: ...


def landmark_usability(frames: FrameArrays, cfg: VisibilityThresholds) -> LandmarkUsability:
    n = frames.normalized
    x, y = n[..., 0], n[..., 1]
    vis, pres = n[..., 3], n[..., 4]
    frame_valid = (
        np.isfinite(frames.frame_width)
        & (frames.frame_width > 0)
        & np.isfinite(frames.frame_height)
        & (frames.frame_height > 0)
        & np.isfinite(frames.relative_time_ms)
    )
    reason = np.zeros(x.shape, dtype=np.int8)
    out_of_frame = (x < 0) | (x > 1) | (y < 0) | (y > 1)
    # visibility·presence: 값이 없으면(null) 해당 조건을 적용하지 않는다(임의 기본값 금지).
    # 값이 있으면 기준 이상이어야 함
    low_vis = np.isfinite(vis) & (vis < cfg.min_visibility)
    low_pres = np.isfinite(pres) & (pres < cfg.min_presence)
    reason[out_of_frame] = REASON_OUT_OF_FRAME
    reason[low_vis | low_pres] = REASON_LOW_VISIBILITY
    reason[~(np.isfinite(x) & np.isfinite(y))] = REASON_INVALID_COORDINATE
    reason[~frames.detected | ~frame_valid] = REASON_NO_POSE
    return LandmarkUsability(usable=reason == REASON_OK, reason=reason, frame_valid=frame_valid)
