"""좌표 → 모델 입력 준비(PyTorch 없음, 학습·추론 공용).

FrameArrays → compute_frame_features → to_grid → make_windows → assemble(feature set) → Normalizer.apply
학습 Label을 받지 않는다. 반환하는 Window 메타데이터(시작·끝 시각, 관측 비율, 품질 사유)는 결과 Timeline에 쓰인다.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.ml.exercise_classification.features import compute_frame_features
from app.ml.exercise_classification.normalization import Normalizer
from app.ml.exercise_classification.sequences import WindowBatch, assemble, make_windows, to_grid
from app.preprocessing.landmark_reader import FrameArrays

# 이 FPS보다 낮게 기록된 세션은 10 FPS 격자(보간 간격 ≤ 250ms)를 만들 수 없다
MIN_OBSERVED_FPS = 5.0
NO_POSE_RATIO = 0.8


@dataclass
class PreparedSession:
    windows: WindowBatch
    x: NDArray[np.float32]  # (M, T, F) 품질 기준을 통과한 Window만, 정규화 적용
    accepted_index: NDArray[np.int64]  # windows 안에서의 위치
    summary: dict
    protocol_status: str | None  # NO_POSE / UNSUPPORTED_PROTOCOL / None


def observation_summary(frames: FrameArrays, wb: WindowBatch) -> dict:
    t = frames.relative_time_ms
    n = frames.count
    dur = float(t[-1] - t[0]) if n > 1 else 0.0
    detected = int(frames.detected.sum())
    fps = (n - 1) / (dur / 1000.0) if dur > 0 else None
    reasons: dict[str, int] = {}
    for r in wb.reject_reason:
        if r:
            reasons[r] = reasons.get(r, 0) + 1
    return {
        "totalFrames": n,
        "detectedFrames": detected,
        "noPoseFrames": n - detected,
        "recordingDurationMs": round(dur, 3),
        "observedFps": round(fps, 3) if fps else None,
        "candidateWindows": wb.count,
        "acceptedWindows": int(sum(wb.accepted)),
        "rejectedWindows": reasons,
    }


def prepare_session(frames: FrameArrays, feature_set: str, normalizer: Normalizer, seq: dict) -> PreparedSession:
    ff = compute_frame_features(frames)
    wb = make_windows(to_grid(ff, seq), seq)
    summary = observation_summary(frames, wb)
    protocol: str | None = None
    if frames.count == 0 or summary["detectedFrames"] <= (1.0 - NO_POSE_RATIO) * max(frames.count, 1):
        protocol = "NO_POSE"
    elif summary["observedFps"] is not None and summary["observedFps"] < MIN_OBSERVED_FPS:
        protocol = "UNSUPPORTED_PROTOCOL"
    acc = np.flatnonzero(np.asarray(wb.accepted, dtype=bool))
    x_raw, valid = assemble(wb, feature_set, np.asarray(wb.accepted, dtype=bool) if wb.count else None)
    x = normalizer.apply(x_raw, valid) if x_raw.shape[0] else np.zeros((0,) + x_raw.shape[1:], dtype=np.float32)
    return PreparedSession(wb, x, acc.astype(np.int64), summary, protocol)
