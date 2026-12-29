"""Metric Registry — 자세 측정 항목 정의(코드·필수 관절·촬영 방향·단위·부호·버전).

공식은 metrics.py의 계산 함수와 문서 56이 같다. 지원하지 않는 Metric은 계산하지 않는다(다른 값·임의 값 반환 금지).
관절 인덱스는 MediaPipe Pose Landmarker 공식 순서(app/engines/pose_landmarks.py).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from app.analysis.posture.config import METRIC_DEFINITION_VERSION

CaptureView = Literal["FRONT", "LEFT_SIDE", "RIGHT_SIDE", "UNKNOWN"]
MetricUnit = Literal["deg", "ratio"]

NOSE, LEFT_EAR, RIGHT_EAR = 0, 7, 8
LEFT_SHOULDER, RIGHT_SHOULDER = 11, 12
LEFT_HIP, RIGHT_HIP = 23, 24


@dataclass(frozen=True)
class MetricDefinition:
    code: str
    display_name: str
    unit: MetricUnit
    allowed_views: tuple[CaptureView, ...]
    # 촬영 방향별 필수 관절(측면은 해부학적 같은 쪽 관절)
    required: dict[CaptureView, tuple[int, ...]]
    signed: bool
    sign_definition: str
    requires_reference_length: bool
    # 측면 전후 방향(바라보는 방향)이 필요한지
    requires_facing_direction: bool = False
    coordinate_space: str = "IMAGE_CARTESIAN"
    version: str = METRIC_DEFINITION_VERSION


_FRONT = ("FRONT",)
_SIDES = ("LEFT_SIDE", "RIGHT_SIDE")


def _side(left: tuple[int, ...], right: tuple[int, ...]) -> dict[CaptureView, tuple[int, ...]]:
    return {"LEFT_SIDE": left, "RIGHT_SIDE": right}


METRICS: tuple[MetricDefinition, ...] = (
    MetricDefinition(
        "SHOULDER_TILT_DEG",
        "어깨선 기울기(영상 수평 기준)",
        "deg",
        _FRONT,
        {"FRONT": (LEFT_SHOULDER, RIGHT_SHOULDER)},
        True,
        "양수 = 해부학적 왼쪽 어깨 Landmark가 영상상 더 높음",
        False,
    ),
    MetricDefinition(
        "SHOULDER_HEIGHT_OFFSET_RATIO",
        "어깨 상대 높이 차이(몸통 기준 길이 대비)",
        "ratio",
        _FRONT,
        {"FRONT": (LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP)},
        True,
        "양수 = 왼쪽 어깨 Landmark가 높음",
        True,
    ),
    MetricDefinition(
        "HIP_LINE_TILT_DEG",
        "엉덩이 Landmark 선 기울기(영상 수평 기준)",
        "deg",
        _FRONT,
        {"FRONT": (LEFT_HIP, RIGHT_HIP)},
        True,
        "양수 = 왼쪽 엉덩이 Landmark가 영상상 더 높음",
        False,
    ),
    MetricDefinition(
        "HIP_HEIGHT_OFFSET_RATIO",
        "엉덩이 Landmark 상대 높이 차이",
        "ratio",
        _FRONT,
        {"FRONT": (LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP)},
        True,
        "양수 = 왼쪽 엉덩이 Landmark가 높음",
        True,
    ),
    MetricDefinition(
        "FRONT_TRUNK_LEAN_DEG",
        "정면 몸통 중심축 기울기(영상 수직 기준)",
        "deg",
        _FRONT,
        {"FRONT": (LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP)},
        True,
        "양수 = 원본 영상의 오른쪽 방향",
        False,
    ),
    MetricDefinition(
        "TRUNK_LATERAL_OFFSET_RATIO",
        "몸통 중심점 상대 수평 이동량",
        "ratio",
        _FRONT,
        {"FRONT": (LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP)},
        True,
        "양수 = 어깨 중심이 엉덩이 중심보다 원본 영상 오른쪽",
        True,
    ),
    MetricDefinition(
        "HEAD_TILT_2D_DEG",
        "정면 머리 기울기(귀 Landmark 선, 영상 수평 기준)",
        "deg",
        _FRONT,
        {"FRONT": (LEFT_EAR, RIGHT_EAR)},
        True,
        "양수 = 왼쪽 귀 Landmark가 영상상 더 높음",
        False,
    ),
    MetricDefinition(
        "SIDE_HEAD_SHOULDER_OFFSET_RATIO",
        "측면 귀-어깨 상대 전후 위치",
        "ratio",
        _SIDES,
        _side((LEFT_EAR, LEFT_SHOULDER, LEFT_HIP), (RIGHT_EAR, RIGHT_SHOULDER, RIGHT_HIP)),
        True,
        "양수 = 귀 Landmark가 어깨보다 대상자가 바라보는 방향(전방)",
        True,
        requires_facing_direction=True,
    ),
    MetricDefinition(
        "SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO",
        "측면 귀-어깨 상대 수평 위치(영상 기준)",
        "ratio",
        _SIDES,
        _side((LEFT_EAR, LEFT_SHOULDER, LEFT_HIP), (RIGHT_EAR, RIGHT_SHOULDER, RIGHT_HIP)),
        True,
        "양수 = 귀 Landmark가 어깨보다 원본 영상 오른쪽(전후 해석 없음)",
        True,
    ),
    MetricDefinition(
        "EAR_SHOULDER_LINE_ANGLE_DEG",
        "측면 귀-어깨 선 각도(영상 수평 기준)",
        "deg",
        _SIDES,
        _side((LEFT_EAR, LEFT_SHOULDER), (RIGHT_EAR, RIGHT_SHOULDER)),
        True,
        "전방 수평 = 0°, 수직 위 = 90°, 범위 (-180, 180]",
        False,
        requires_facing_direction=True,
    ),
    MetricDefinition(
        "SIDE_TRUNK_LEAN_DEG",
        "측면 몸통 기울기(영상 수직 기준)",
        "deg",
        _SIDES,
        _side((LEFT_SHOULDER, LEFT_HIP), (RIGHT_SHOULDER, RIGHT_HIP)),
        True,
        "양수 = 어깨가 엉덩이보다 전방(촬영 프로토콜 기준)",
        False,
        requires_facing_direction=True,
    ),
)

METRIC_BY_CODE = {m.code: m for m in METRICS}


def metrics_for_view(view: CaptureView) -> list[MetricDefinition]:
    return [m for m in METRICS if view in m.allowed_views]
