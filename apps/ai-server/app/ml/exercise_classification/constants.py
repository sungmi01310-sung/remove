"""클래스 매핑·Feature·Sequence 상수. 값이 바뀌면 FEATURE_VERSION을 올리고 기존 모델에 자동 적용하지 않는다."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Final

_RES = Path(__file__).resolve().parent / "resources"
CLASS_MAPPING_PATH: Final = _RES / "class-mapping.json"


def canonical_json(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


CLASS_MAPPING: Final[dict] = json.loads(CLASS_MAPPING_PATH.read_text(encoding="utf-8"))
CLASS_CODES: Final[tuple[str, ...]] = tuple(
    c["code"] for c in sorted(CLASS_MAPPING["classes"], key=lambda c: c["index"])
)
CLASS_INDEX: Final[dict[str, int]] = {c: i for i, c in enumerate(CLASS_CODES)}
NUM_CLASSES: Final = len(CLASS_CODES)
CLASS_MAPPING_HASH: Final = sha256_text(canonical_json([[i, c] for i, c in enumerate(CLASS_CODES)]))
EXERCISE_CLASSES: Final = ("ELBOW_FLEXION_EXTENSION", "KNEE_FLEXION_EXTENSION", "LATERAL_ARM_RAISE")

FEATURE_VERSION: Final = "1.0.0"

# 핵심 관절 12개(MediaPipe Pose 인덱스) — 순서 고정
JOINTS: Final[tuple[tuple[str, int], ...]] = (
    ("L_SHOULDER", 11),
    ("R_SHOULDER", 12),
    ("L_ELBOW", 13),
    ("R_ELBOW", 14),
    ("L_WRIST", 15),
    ("R_WRIST", 16),
    ("L_HIP", 23),
    ("R_HIP", 24),
    ("L_KNEE", 25),
    ("R_KNEE", 26),
    ("L_ANKLE", 27),
    ("R_ANKLE", 28),
)
JOINT_INDICES: Final = tuple(i for _, i in JOINTS)
# 좌우 반전 시 교환할 관절 위치(JOINTS 순서 기준)
JOINT_FLIP_PERMUTATION: Final = (1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10)

# 관절 각도 6개 — 클래스(정답)와 무관하게 항상 모두 계산한다(Label Leakage 방지)
# (이름, (A, B, C) MediaPipe 인덱스, 규약) — STEP 10 정의와 같은 식
ANGLES: Final[tuple[tuple[str, tuple[int, int, int], str], ...]] = (
    ("L_ELBOW_FLEXION_PROXY", (11, 13, 15), "FLEXION_PROXY_180_MINUS_INTERIOR"),
    ("R_ELBOW_FLEXION_PROXY", (12, 14, 16), "FLEXION_PROXY_180_MINUS_INTERIOR"),
    ("L_KNEE_FLEXION_PROXY", (23, 25, 27), "FLEXION_PROXY_180_MINUS_INTERIOR"),
    ("R_KNEE_FLEXION_PROXY", (24, 26, 28), "FLEXION_PROXY_180_MINUS_INTERIOR"),
    ("L_SHOULDER_ELEVATION_PROXY", (23, 11, 13), "INTERIOR_ANGLE"),
    ("R_SHOULDER_ELEVATION_PROXY", (24, 12, 14), "INTERIOR_ANGLE"),
)
ANGLE_FLIP_PERMUTATION: Final = (1, 0, 3, 2, 5, 4)

# 측정 가능 판정(STEP 10 데모 정의와 같은 값 — 임상 기준 아님)
MIN_VISIBILITY: Final = 0.5
MIN_PRESENCE: Final = 0.5
MIN_VECTOR_LENGTH_RATIO: Final = 0.02
# 몸통 길이(어깨 중심–엉덩이 중심)가 min(W,H)의 이 비율보다 작으면 정규화 기준 불안정
MIN_TORSO_RATIO: Final = 0.05

# Sequence 기본값(개발용 초기 Hyperparameter — 데이터 확인 후 조정)
SEQUENCE_DEFAULTS: Final[dict[str, float | int]] = {
    "targetFps": 10,
    "windowSize": 40,
    "strideSize": 20,
    "maxInterpolationGapMs": 250,
    "maxFrameGapMs": 500,
    "minObservedRatio": 0.7,
    "minReferenceValidRatio": 0.7,
}
