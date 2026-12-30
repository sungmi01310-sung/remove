"""방법 A(로컬 영상 Import) 실제 MediaPipe 검증 — 공식 테스트 이미지(pose.jpg, Apache-2.0)로 만든 짧은 영상.

같은 이미지를 반복한 영상이므로 움직임이 없다. 학습 데이터가 아니며 Import 경로(디코딩·실제 타임스탬프·
STEP 08 모델 체크섬 검증·
VIDEO 모드 실제 추론·미검출 프레임 null 처리·Recording 검증)가 동작하는지만 확인한다.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from tests.test_pose_engine import FIXTURES, _real_model_skip_reason
from training.exercise_classification.data.importers import ImportError_, import_video
from training.exercise_classification.data.recordings import validate_recording

MODEL_DIR = Path(__file__).resolve().parents[2] / "models" / "pose"
_SKIP = _real_model_skip_reason()


def _make_video(path: Path, frames: int, blank_from: int | None = None) -> None:
    import cv2
    import numpy as np

    img = cv2.imread(str(FIXTURES / "pose.jpg"))
    h, w = img.shape[:2]
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 10.0, (w, h))
    for i in range(frames):
        out.write(np.zeros_like(img) if blank_from is not None and i >= blank_from else img)
    out.release()


@pytest.mark.skipif(_SKIP is not None and os.environ.get("POSE_REAL_MODEL_REQUIRED") != "1", reason=_SKIP or "")
def test_video_import_runs_real_mediapipe_and_keeps_no_pose_frames_null(tmp_path: Path) -> None:
    video = tmp_path / "pose.avi"
    _make_video(video, 12, blank_from=9)  # 마지막 3프레임은 빈 화면(사람 없음)
    rec = import_video(
        video,
        MODEL_DIR,
        participant_id="LIC-MEDIAPIPE-TESTIMG",
        recording_id="IMPORT-TEST-1",
        label="IDLE",
        body_side="BOTH",
        capture_view="FRONT",
        source="LICENSED_PUBLIC_DATASET",
        consent_reference=None,
        license_reference="MediaPipe test image pose.jpg (Apache-2.0) — 기능 테스트 전용",
    )
    assert validate_recording(rec) == []
    assert (
        rec["frameCount"] == 12
        and rec["modelName"] == "mediapipe-pose-landmarker"
        and rec["modelVersion"].startswith("FULL:")
    )
    detected = [f for f in rec["frames"] if f["normalized"] is not None]
    blank = rec["frames"][9:]
    assert len(detected) >= 8 and all(len(f["normalized"]) == 33 for f in detected)
    assert all(
        f["normalized"] is None and f["detectedPoseCount"] == 0 and f["qualityFlags"] == ["NO_POSE"] for f in blank
    )
    t = [f["relativeTimeMs"] for f in rec["frames"]]
    assert t[0] == 0 and all(b > a for a, b in zip(t, t[1:], strict=False))  # 실제 프레임 시각(단조 증가)
    assert abs(rec["effectiveFps"] - 10.0) < 1.0


def test_video_import_requires_training_consent_or_license(tmp_path: Path) -> None:
    with pytest.raises(ImportError_):
        import_video(
            tmp_path / "x.avi",
            MODEL_DIR,
            participant_id="P1",
            recording_id="R1",
            label="IDLE",
            body_side="BOTH",
            capture_view="FRONT",
            source="CONSENTED_DEMO",
            consent_reference=None,
            license_reference=None,
        )
