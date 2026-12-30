"""로컬 영상 → 실제 MediaPipe Pose(VIDEO 모드) → FrameArrays — 개발자 로컬 평가 전용(문서 92).

- 서버로 영상을 보내지 않는다. 운영 서비스 경로가 아니다(운영은 브라우저 STEP 08 좌표만 사용).
- STEP 08과 같은 모델 파일(FULL 기본, SHA-256 확인)을 쓰고, 프레임별 실제 시각(CAP_PROP_POS_MSEC — 가변 FPS)을 기록한다.
- 미검출 프레임은 좌표 없음(NaN)으로 둔다(이전 값으로 채우지 않음).
- 사용 권한(동의·라이선스)이 확인된 영상만 쓴다. 실제 환자 영상은 개발 평가에 쓰지 않는다.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import numpy as np

from app.engines.pose_estimation import file_sha256, to_tuples
from app.engines.pose_landmarks import POSE_MODEL_FILE_VERSION, POSE_MODEL_FILES, POSE_MODEL_NAME
from app.preprocessing.landmark_reader import LANDMARK_COUNT, FrameArrays


class VideoExtractionError(ValueError):
    pass


def extract_video_frames(video: Path, model_dir: Path, variant: str = "FULL") -> tuple[FrameArrays, dict[str, Any]]:
    import cv2
    from mediapipe import Image, ImageFormat
    from mediapipe.tasks.python.core.base_options import BaseOptions
    from mediapipe.tasks.python.vision import PoseLandmarker, PoseLandmarkerOptions
    from mediapipe.tasks.python.vision.core.vision_task_running_mode import VisionTaskRunningMode

    fname, sha = POSE_MODEL_FILES[variant]
    model_path = model_dir / fname
    if not model_path.is_file() or file_sha256(model_path) != sha:
        raise VideoExtractionError("pose model file missing or checksum mismatch")
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise VideoExtractionError("cannot open video")
    options = PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_buffer=model_path.read_bytes(), delegate=BaseOptions.Delegate.CPU),
        running_mode=VisionTaskRunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=0.5,
        min_pose_presence_confidence=0.5,
        min_tracking_confidence=0.5,
    )
    times: list[float] = []
    widths: list[float] = []
    heights: list[float] = []
    det: list[bool] = []
    norms: list[np.ndarray] = []
    last = -1
    with PoseLandmarker.create_from_options(options) as lm:
        while True:
            ok, bgr = cap.read()
            if not ok:
                break
            ts = float(cap.get(cv2.CAP_PROP_POS_MSEC))
            ti = int(round(ts))
            if not math.isfinite(ts) or ti <= last:
                continue
            last = ti
            h, w = bgr.shape[:2]
            res = lm.detect_for_video(
                Image(image_format=ImageFormat.SRGB, data=cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)), ti
            )
            arr = np.full((LANDMARK_COUNT, 5), np.nan)
            found = bool(res.pose_landmarks)
            if found:
                tup = to_tuples(res.pose_landmarks[0])
                for i, row in enumerate(tup):
                    arr[i] = [np.nan if v is None else float(v) for v in row]
            times.append(float(ti))
            widths.append(float(w))
            heights.append(float(h))
            det.append(found)
            norms.append(arr)
    cap.release()
    if not times:
        raise VideoExtractionError("no decodable frames")
    t = np.asarray(times) - times[0]
    n = t.size
    frames = FrameArrays(
        relative_time_ms=t,
        frame_index=np.arange(n, dtype=np.int64),
        segment_index=np.zeros(n, dtype=np.int64),
        sequence_number=np.ones(n, dtype=np.int64),
        frame_width=np.asarray(widths),
        frame_height=np.asarray(heights),
        detected=np.asarray(det, dtype=bool),
        normalized=np.stack(norms),
        world=np.full((n, LANDMARK_COUNT, 5), np.nan),
        visibility_provided=True,
    )
    meta = {
        "poseModelName": POSE_MODEL_NAME,
        "poseModelVariant": variant,
        "poseModelVersion": POSE_MODEL_FILE_VERSION,
        "poseModelChecksum": sha,
        "frameCount": n,
        "detectedFrames": int(frames.detected.sum()),
        "durationMs": float(t[-1]) if n > 1 else 0.0,
        "medianIntervalMs": float(np.median(np.diff(t))) if n > 1 else None,
        "sourceVideoSha256": file_sha256(video),
    }
    return frames, meta
