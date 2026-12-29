"""MediaPipe Pose Landmarker 33개 관절 이름(인덱스 순서).

packages/shared-types/contracts/pose-landmarks.json과 같아야 한다(테스트로 검증).
"""

from __future__ import annotations

POSE_LANDMARK_NAMES: tuple[str, ...] = (
    "NOSE",
    "LEFT_EYE_INNER",
    "LEFT_EYE",
    "LEFT_EYE_OUTER",
    "RIGHT_EYE_INNER",
    "RIGHT_EYE",
    "RIGHT_EYE_OUTER",
    "LEFT_EAR",
    "RIGHT_EAR",
    "MOUTH_LEFT",
    "MOUTH_RIGHT",
    "LEFT_SHOULDER",
    "RIGHT_SHOULDER",
    "LEFT_ELBOW",
    "RIGHT_ELBOW",
    "LEFT_WRIST",
    "RIGHT_WRIST",
    "LEFT_PINKY",
    "RIGHT_PINKY",
    "LEFT_INDEX",
    "RIGHT_INDEX",
    "LEFT_THUMB",
    "RIGHT_THUMB",
    "LEFT_HIP",
    "RIGHT_HIP",
    "LEFT_KNEE",
    "RIGHT_KNEE",
    "LEFT_ANKLE",
    "RIGHT_ANKLE",
    "LEFT_HEEL",
    "RIGHT_HEEL",
    "LEFT_FOOT_INDEX",
    "RIGHT_FOOT_INDEX",
)
POSE_LANDMARK_COUNT = 33

# 모델 입력 품질 확인용 엔지니어링 설정(의료적 판정 기준이 아님) — 프론트엔드 POSE_QUALITY_CONFIG와 같은 값
VISIBILITY_THRESHOLD = 0.5
TRACKING_VISIBLE_RATIO = 0.8
# 어깨·엉덩이·무릎·발목
KEY_BODY_LANDMARKS = (11, 12, 23, 24, 25, 26, 27, 28)

# 고정한 모델 파일(scripts/pose-models.manifest.json과 일치 — 테스트로 검증)
POSE_MODEL_NAME = "mediapipe-pose-landmarker"
POSE_MODEL_FILE_VERSION = "float16/1"
POSE_MODEL_FILES: dict[str, tuple[str, str]] = {
    "LITE": ("pose_landmarker_lite.task", "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a"),
    "FULL": ("pose_landmarker_full.task", "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1"),
    "HEAVY": ("pose_landmarker_heavy.task", "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b"),
}
