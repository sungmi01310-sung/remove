"""실제 MediaPipe 추론 좌표 Fixture 생성(STEP 09 통합 테스트용).

  python scripts/generate_real_landmark_fixture.py

- 입력: MediaPipe 공식 테스트 이미지 pose.jpg(Apache-2.0, `yarn setup:pose-models`가 SHA-256 검증 후 설치)
- 모델: Pose Landmarker FULL float16/1(체크섬 검증), mediapipe 1.5.0 IMAGE 모드
- 출력: tests/fixtures/real_pose_landmarks_full.json — 실제 모델이 계산한 33개 관절 좌표(정지 이미지 1장, 시계열 아님)
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.core.config import Settings  # noqa: E402
from app.engines.pose_estimation import PoseEstimationEngine  # noqa: E402

IMAGE = ROOT / "tests" / "fixtures" / "pose" / "pose.jpg"
OUT = ROOT / "tests" / "fixtures" / "real_pose_landmarks_full.json"


def main() -> int:
    data = IMAGE.read_bytes()
    eng = PoseEstimationEngine(Settings(APP_ENV="test", AI_POSE_ENGINE_ENABLED="true", AI_POSE_MODEL_VARIANT="FULL"))
    ok, reason = eng.health_check()
    if not ok:
        print(f"model unavailable: {reason}")
        return 1
    try:
        pose = eng.run(None, data).pose
    finally:
        eng.close()
    assert pose is not None
    OUT.write_text(
        json.dumps(
            {
                "description": "실제 MediaPipe Pose Landmarker(FULL, mediapipe IMAGE 모드) 추론 결과. 입력은 MediaPipe 공식 테스트 이미지 pose.jpg(google-ai-edge/mediapipe tasks/testdata/vision, Apache-2.0). 정지 이미지 1장이며 시계열 데이터가 아니다.",
                "source": "SERVER_MODEL",
                "imageSha256": hashlib.sha256(data).hexdigest(),
                "modelVariant": pose["model_variant"],
                "modelChecksum": pose["model_checksum"],
                "sdkVersion": pose["sdk_version"],
                "frameWidth": pose["frame_width"],
                "frameHeight": pose["frame_height"],
                "normalized": pose["normalized"],
                "world": pose["world"],
            },
            indent=1,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
