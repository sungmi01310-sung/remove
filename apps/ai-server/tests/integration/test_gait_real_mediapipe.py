"""실제 MediaPipe 추론 → 보행 엔진(시나리오 D: 정지 이미지 입력 차단).

MediaPipe 공식 테스트 이미지(pose.jpg, Apache-2.0)를 반복해 만든 영상이다.
**정지 이미지를 복제한 영상은 실제 보행 테스트가 아니다** — 이 테스트는 실제 추론 경로
(영상 디코딩·실제 시각·모델 체크섬·VIDEO 모드 추론)가 보행 엔진까지 이어지고,
움직임이 없거나 관측률이 낮은 입력을 보행 결과로 만들지 않는지(품질 차단)만 확인한다. 보행 이벤트 검출 성공이 아니다.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from app.analysis.gait.engine import analyze_gait
from app.analysis.gait.video import extract_video_frames
from tests.gait_fixtures import req
from tests.test_pose_engine import FIXTURES, _real_model_skip_reason

MODEL_DIR = Path(__file__).resolve().parents[2] / "models" / "pose"
_SKIP = _real_model_skip_reason()
pytestmark = pytest.mark.skipif(
    _SKIP is not None and os.environ.get("POSE_REAL_MODEL_REQUIRED") != "1", reason=_SKIP or ""
)


def _video(path: Path, frames: int, fps: float) -> None:
    import cv2

    img = cv2.imread(str(FIXTURES / "pose.jpg"))
    h, w = img.shape[:2]
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), fps, (w, h))
    for _ in range(frames):
        out.write(img)
    out.release()


def test_static_image_video_at_low_fps_is_blocked(tmp_path: Path) -> None:
    v = tmp_path / "static-2fps.avi"
    _video(v, 12, 2.0)
    frames, meta = extract_video_frames(v, MODEL_DIR)
    assert meta["detectedFrames"] >= 10  # 실제 모델이 사람을 검출했다
    r = analyze_gait(frames, req(), input_artifact_hash="b" * 64)
    assert r["qualityStatus"] == "INSUFFICIENT_DATA"
    assert "LOW_OBSERVATION_RATE" in r["qualityFlags"]
    assert r["events"] == [] and r["stepSummary"]["estimatedStepCount"] is None


def test_static_image_video_at_normal_fps_is_not_walking(tmp_path: Path) -> None:
    v = tmp_path / "static-30fps.avi"
    _video(v, 90, 30.0)
    frames, meta = extract_video_frames(v, MODEL_DIR)
    assert meta["detectedFrames"] >= 80
    r = analyze_gait(frames, req(), input_artifact_hash="c" * 64)
    assert r["qualityStatus"] in ("INSUFFICIENT_DATA", "NOT_ANALYZABLE")
    assert r["events"] == [] and r["stepSummary"]["estimatedStepCount"] is None
    assert r["cadenceSummary"]["value"] is None
