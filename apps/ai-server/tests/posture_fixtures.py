"""자세 분석 테스트용 합성 좌표 생성기(수학적으로 기대값을 계산할 수 있는 Fixture).

좌표는 Cartesian 픽셀(X 오른쪽 +, Y 위쪽 +)로 지정하고,
정규화 좌표(x = X/W, y = −Y/H)로 바꿔 STEP 08 배치 형식을 만든다.
실제 MediaPipe 출력이 아니다(합성 데이터).
"""

from __future__ import annotations

import gzip
import json
from typing import Any

import numpy as np

from app.preprocessing.landmark_reader import FrameArrays, parse_batches

W, H = 1280, 720

# 정면에 선 사람의 기본 위치(Cartesian 픽셀). 수평·수직 정렬(모든 기울기 0)
BASE_FRONT: dict[int, tuple[float, float]] = {
    0: (640, -150),  # nose
    7: (680, -160),
    8: (600, -160),  # left/right ear (해부학적 왼쪽 = 영상 오른쪽, 정면 촬영)
    11: (720, -250),
    12: (560, -250),  # shoulders
    23: (690, -500),
    24: (590, -500),  # hips
}


def frame_landmarks(
    points: dict[int, tuple[float, float]],
    w: float = W,
    h: float = H,
    vis: float | dict[int, float] = 0.99,
    presence: float | None = 0.99,
) -> list[list[float | None]]:
    out: list[list[float | None]] = []
    for i in range(33):
        x, y = points.get(i, (w / 2, -h / 2))
        v = vis.get(i, 0.99) if isinstance(vis, dict) else vis
        out.append([x / w, -y / h, -0.1, v, presence])
    return out


def make_frame(
    i: int, t: float, landmarks: list[list[float | None]] | None, w: float = W, h: float = H
) -> dict[str, Any]:
    return {
        "frameIndex": i,
        "relativeTimeMs": t,
        "sourceMediaTimeMs": t,
        "inferenceDurationMs": 9.0,
        "frameWidth": w,
        "frameHeight": h,
        "detectedPoseCount": 1 if landmarks is not None else 0,
        "normalized": landmarks,
        "world": landmarks,
        "qualityFlags": [] if landmarks is not None else ["NO_POSE"],
    }


def batch(frames: list[dict[str, Any]], seq: int = 1) -> dict[str, Any]:
    return {
        "schemaVersion": "1.0",
        "batchId": f"00000000-0000-4000-8000-{seq:012d}",
        "sequenceNumber": seq,
        "segmentIndex": 0,
        "firstTimestampMs": frames[0]["relativeTimeMs"],
        "lastTimestampMs": frames[-1]["relativeTimeMs"],
        "frameCount": len(frames),
        "frames": frames,
    }


def to_frame_arrays(frames: list[dict[str, Any]], per_batch: int = 30) -> FrameArrays:
    payloads = []
    for k in range(0, len(frames), per_batch):
        b = batch(frames[k : k + per_batch], seq=k // per_batch + 1)
        payloads.append((b["sequenceNumber"], json.dumps(b).encode()))
    return parse_batches(payloads, 100_000)


def gz_chunks(frames: list[dict[str, Any]], per_batch: int = 30) -> list[tuple[int, bytes]]:
    out = []
    for k in range(0, len(frames), per_batch):
        b = batch(frames[k : k + per_batch], seq=k // per_batch + 1)
        out.append((b["sequenceNumber"], gzip.compress(json.dumps(b).encode())))
    return out


def static_session(
    points: dict[int, tuple[float, float]],
    n: int = 80,
    fps: float = 10.0,
    w: float = W,
    h: float = H,
    jitter: float = 0.0,
    seed: int = 7,
) -> list[dict[str, Any]]:
    """정적 자세 n프레임(10 FPS). jitter>0이면 결정적 난수(픽셀)로 작은 흔들림 추가."""
    rng = np.random.default_rng(seed)
    frames = []
    for i in range(n):
        pts = {
            k: (x + (rng.normal(0, jitter) if jitter else 0.0), y + (rng.normal(0, jitter) if jitter else 0.0))
            for k, (x, y) in points.items()
        }
        frames.append(make_frame(i, i * 1000.0 / fps, frame_landmarks(pts, w, h), w, h))
    return frames
