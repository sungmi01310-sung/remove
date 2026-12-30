"""운동 동작 분석 테스트용 합성 좌표 생성기(기대 각도를 수학적으로 알 수 있는 Fixture).

- 관절 각도 θ(t)를 먼저 정하고, 세 관절 좌표를 Cartesian 픽셀(X 오른쪽 +, Y 위쪽 +)로 배치해
  STEP 08 배치 형식(정규화 x = X/W, y = −Y/H)으로 만든다.
- 실제 MediaPipe 출력이 아니다(합성 데이터).
  실제 좌표(정지 이미지) 검증: tests/integration/test_exercise_real_static_landmarks.py
"""

from __future__ import annotations

import math
import uuid
from collections.abc import Callable
from typing import Any

import numpy as np

from app.analysis.exercise.reference_motion import reference_checksum
from app.analysis.exercise.registry import DEMO_DEFINITION_SNAPSHOTS, configuration_hash, metric_spec
from tests.posture_fixtures import H, W, frame_landmarks, make_frame

SESSION = "01940000-0000-7000-8000-0000000000ee"
ORG_ID = "01940000-0000-7000-8000-000000000001"
DEFINITION_ID = "01940000-0000-7000-8000-00000000d001"
EXERCISE_VERSION_ID = "01940000-0000-7000-8000-00000000e001"
REFERENCE_ID = "01940000-0000-7000-8000-00000000f001"
POSE_MODEL = {
    "name": "mediapipe-pose-landmarker",
    "variant": "FULL",
    "version": "float16/1",
    "checksum": "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1",
    "sdkVersion": "1.5.0",
}

# 측면 촬영 기본 자세(어깨·엉덩이가 거의 겹침 → 어깨폭/몸통 비율 작음)
_SIDE_BASE: dict[int, tuple[float, float]] = {
    0: (640, -150),
    11: (600, -250),
    12: (610, -250),
    23: (600, -450),
    24: (610, -450),
    13: (600, -400),
    14: (610, -400),
    15: (600, -530),
    16: (610, -530),
    25: (700, -450),
    26: (710, -450),
    27: (700, -600),
    28: (710, -600),
}
# 정면 촬영 기본 자세(해부학적 오른쪽 = 영상 왼쪽)
_FRONT_BASE: dict[int, tuple[float, float]] = {
    0: (640, -150),
    11: (720, -250),
    12: (560, -250),
    23: (720, -500),
    24: (560, -500),
    13: (720, -400),
    14: (560, -400),
    15: (720, -530),
    16: (560, -530),
    25: (720, -620),
    26: (560, -620),
    27: (720, -700),
    28: (560, -700),
}

DEFAULT_VIEW = {
    ("ELBOW_FLEXION_EXTENSION", "LEFT"): "LEFT_SIDE",
    ("ELBOW_FLEXION_EXTENSION", "RIGHT"): "RIGHT_SIDE",
    ("KNEE_FLEXION_EXTENSION", "LEFT"): "LEFT_SIDE",
    ("KNEE_FLEXION_EXTENSION", "RIGHT"): "RIGHT_SIDE",
    ("LATERAL_ARM_RAISE", "LEFT"): "FRONT",
    ("LATERAL_ARM_RAISE", "RIGHT"): "FRONT",
}


def place_joint(exercise: str, side: str, metric_deg: float, view: str | None = None) -> dict[int, tuple[float, float]]:
    """Primary Metric 값이 metric_deg가 되도록 관절 좌표를 배치한다."""
    view = view or DEFAULT_VIEW[(exercise, side)]
    pts = dict(_FRONT_BASE if view == "FRONT" else _SIDE_BASE)
    th = math.radians(metric_deg)
    left = side == "LEFT"
    if exercise == "ELBOW_FLEXION_EXTENSION":
        a, b, c = (11, 13, 15) if left else (12, 14, 16)
        bx, by = pts[b]
        pts[a] = (bx, by + 150)  # 위팔: 팔꿈치 위쪽
        # 아래팔: 아래 방향(0,−1)을 앞(+x)으로 θ만큼 회전 → 내부각 = 180 − θ
        pts[c] = (bx + 130 * math.sin(th), by - 130 * math.cos(th))
    elif exercise == "KNEE_FLEXION_EXTENSION":
        a, b, c = (23, 25, 27) if left else (24, 26, 28)
        bx, by = pts[b]
        pts[a] = (bx - 100, by)  # 앉은 자세: 허벅지 수평
        # 정강이: θ=0이면 앞(+x), θ=90이면 아래 → 내부각 = 180 − θ
        pts[c] = (bx + 150 * math.cos(th), by - 150 * math.sin(th))
    elif exercise == "LATERAL_ARM_RAISE":
        a, b, c = (23, 11, 13) if left else (24, 12, 14)
        bx, by = pts[b]
        pts[a] = (bx, by - 250)  # 엉덩이: 어깨 바로 아래
        out = 1.0 if left else -1.0  # 정면 촬영: 해부학적 왼쪽 = 영상 오른쪽(+x)
        pts[c] = (bx + out * 150 * math.sin(th), by - 150 * math.cos(th))
    else:  # pragma: no cover
        raise ValueError(exercise)
    return pts


def rep_profile(
    low: float, high: float, rest_ms: float = 800, up_ms: float = 1000, hold_ms: float = 500, down_ms: float = 1000
) -> Callable[[float], float]:
    """한 반복(시작 휴식 → 코사인 상승 → 유지 → 코사인 하강)의 θ(t). 주기 = 합."""
    period = rest_ms + up_ms + hold_ms + down_ms

    def f(t: float) -> float:
        u = t % period
        if u < rest_ms:
            return low
        u -= rest_ms
        if u < up_ms:
            return low + (high - low) * (1 - math.cos(math.pi * u / up_ms)) / 2
        u -= up_ms
        if u < hold_ms:
            return high
        u -= hold_ms
        return high - (high - low) * (1 - math.cos(math.pi * u / down_ms)) / 2

    f.period = period  # type: ignore[attr-defined]
    return f


def motion_frames(
    exercise: str,
    side: str,
    theta: Callable[[float], float] | list[float],
    *,
    n: int | None = None,
    fps: float = 30.0,
    view: str | None = None,
    times: list[float] | None = None,
    w: float = W,
    h: float = H,
    vis: float | dict[int, float] = 0.99,
    drop: set[int] | None = None,
    noise_px: float = 0.0,
    seed: int = 11,
) -> list[dict[str, Any]]:
    """θ(t) → 프레임 목록. drop에 있는 프레임은 미검출(NO_POSE). noise_px>0이면 결정적 난수 흔들림."""
    if times is None:
        assert n is not None
        times = [i * 1000.0 / fps for i in range(n)]
    rng = np.random.default_rng(seed)
    frames = []
    for i, t in enumerate(times):
        if drop and i in drop:
            frames.append(make_frame(i, t, None, w, h))
            continue
        deg = theta[i] if isinstance(theta, list) else theta(t)
        pts = place_joint(exercise, side, deg, view)
        if noise_px:
            pts = {k: (x + rng.normal(0, noise_px), y + rng.normal(0, noise_px)) for k, (x, y) in pts.items()}
        frames.append(make_frame(i, t, frame_landmarks(pts, w, h, vis=vis), w, h))
    return frames


def definition_snapshot(exercise: str, **config_over: Any) -> dict[str, Any]:
    cfg = {**DEMO_DEFINITION_SNAPSHOTS[exercise], **config_over}
    return {
        "definitionId": DEFINITION_ID,
        "definitionVersion": cfg["analysisDefinitionVersion"],
        "configurationHash": configuration_hash(cfg),
        "exerciseVersionId": EXERCISE_VERSION_ID,
        "exerciseVersion": 1,
        "config": cfg,
    }


def reference_snapshot(
    exercise: str, side: str, view: str | None = None, interval_ms: float = 50.0, **over: Any
) -> dict[str, Any]:
    cfg = DEMO_DEFINITION_SNAPSHOTS[exercise]
    metric = cfg["primaryMetric"]
    low, high = _demo_range(exercise)
    prof = rep_profile(low, high, rest_ms=0, up_ms=1000, hold_ms=500, down_ms=1000)
    samples = [round(prof(k * interval_ms), 6) for k in range(int(2500 / interval_ms) + 1)]
    ref = {
        "referenceId": REFERENCE_ID,
        "referenceVersion": 1,
        "exerciseType": exercise,
        "exerciseDefinitionVersion": cfg["analysisDefinitionVersion"],
        "exerciseVersionId": EXERCISE_VERSION_ID,
        "bodySide": side,
        "captureView": view or DEFAULT_VIEW[(exercise, side)],
        "coordinateSystem": "IMAGE_CARTESIAN_PX",
        "angleConvention": metric_spec(metric)["convention"],
        "angleMetric": metric,
        "samplingIntervalMs": interval_ms,
        "samples": samples,
        "smoothingConfig": {"method": "NONE"},
        "algorithmVersion": "1.0.0",
        "source": "SYNTHETIC_REFERENCE",
        "checksum": reference_checksum(metric, samples, interval_ms),
        "approvalStatus": "TECHNICAL_DEMO_ONLY",
    }
    ref.update(over)
    return ref


def _demo_range(exercise: str) -> tuple[float, float]:
    """각 운동의 합성 동작 범위(시작 구간 → 목표 구간을 충분히 지나는 값)."""
    return {
        "ELBOW_FLEXION_EXTENSION": (10.0, 120.0),
        "KNEE_FLEXION_EXTENSION": (90.0, 10.0),
        "LATERAL_ARM_RAISE": (10.0, 95.0),
    }[exercise]


def exercise_input(
    exercise: str, side: str, refs: list[dict], *, view: str | None = None, reference: dict | None = None, **over: Any
) -> dict[str, Any]:
    d = {
        "motionSessionId": SESSION,
        "exerciseType": exercise,
        "analyzedBodySide": side,
        "captureView": view or DEFAULT_VIEW[(exercise, side)],
        "facingDirection": "UNKNOWN",
        "cameraMirrored": False,
        "captureProtocolVersion": "1.0",
        "algorithmVersion": "1.0.0",
        "landmarkSource": "CLIENT_MODEL",
        "coordinateSchemaVersion": "1.0",
        "poseModel": POSE_MODEL,
        "definition": definition_snapshot(exercise),
        "reference": reference,
        "chunks": refs,
    }
    d.update(over)
    return d


def fake_refs(count: int) -> list[dict]:
    """엔진 직접 호출용 chunk 참조(해시 추적용 — 저장소를 읽지 않는 단위 테스트)."""
    return [
        {
            "bucket": "remove-private",
            "key": (
                f"organizations/{ORG_ID}/motion-sessions/{SESSION}/chunks/"
                f"{i + 1:06d}-{uuid.UUID(int=i)}-{'a' * 12}.json.gz"
            ),
            "sizeBytes": 100,
            "sha256": "0" * 64,
            "sequenceNumber": i + 1,
        }
        for i in range(count)
    ]


demo_range = _demo_range
