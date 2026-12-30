"""음성 신호 품질 관찰(진실성·환자 상태 판단이 아님)과 VAD 음성 구간.

- RMS = sqrt(mean(x²)), Peak = max|x|, Clipping Ratio = |x| ≥ CLIP_LEVEL 샘플 수 / 전체 샘플 수
- Silence Ratio = 30 ms 프레임 중 RMS < -50 dBFS 비율(에너지 기준 — 잡음이 있으면 무음이 아님)
- Speech: faster-whisper 내장 Silero VAD(v6 ONNX)로 계산한 음성 구간 합(원본 시간축)
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from app.speech.constants import CLIP_LEVEL, SILENCE_FRAME_DBFS, SILENCE_FRAME_MS, TARGET_SAMPLE_RATE


@dataclass(frozen=True)
class VadConfig:
    threshold: float = 0.5
    min_speech_duration_ms: int = 0
    max_speech_duration_s: float = 30.0
    min_silence_duration_ms: int = 1000
    speech_pad_ms: int = 400

    def as_dict(self) -> dict[str, float | int]:
        return {
            "threshold": self.threshold,
            "minSpeechDurationMs": self.min_speech_duration_ms,
            "maxSpeechDurationS": self.max_speech_duration_s,
            "minSilenceDurationMs": self.min_silence_duration_ms,
            "speechPadMs": self.speech_pad_ms,
        }

    def to_faster_whisper(self) -> dict[str, float | int]:
        return {
            "threshold": self.threshold,
            "min_speech_duration_ms": self.min_speech_duration_ms,
            "max_speech_duration_s": self.max_speech_duration_s,
            "min_silence_duration_ms": self.min_silence_duration_ms,
            "speech_pad_ms": self.speech_pad_ms,
        }


def dbfs(x: float) -> float | None:
    return 20 * math.log10(x) if x > 0 else None


def signal_metrics(samples: np.ndarray) -> dict[str, float | int | None]:
    n = int(samples.size)
    absx = np.abs(samples)
    rms = float(np.sqrt(np.mean(samples.astype(np.float64) ** 2))) if n else 0.0
    peak = float(absx.max()) if n else 0.0
    clip = float(np.count_nonzero(absx >= CLIP_LEVEL) / n) if n else 0.0
    frame = int(TARGET_SAMPLE_RATE * SILENCE_FRAME_MS / 1000)
    frames = n // frame
    silence_ratio = None
    if frames:
        f = samples[: frames * frame].astype(np.float64).reshape(frames, frame)
        frms = np.sqrt(np.mean(f**2, axis=1))
        thr = 10 ** (SILENCE_FRAME_DBFS / 20)
        silence_ratio = float(np.count_nonzero(frms < thr) / frames)
    return {
        "audioSampleCount": n,
        "rmsAmplitude": round(rms, 6),
        "rmsDbfs": None if dbfs(rms) is None else round(dbfs(rms), 2),  # type: ignore[arg-type]
        "peakAmplitude": round(peak, 6),
        "clippingRatio": round(clip, 6),
        "silenceRatio": None if silence_ratio is None else round(silence_ratio, 4),
    }


def speech_segments(samples: np.ndarray, cfg: VadConfig) -> list[tuple[float, float]]:
    """VAD 음성 구간(ms, 원본 시간축)."""
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    ts = get_speech_timestamps(samples, VadOptions(**cfg.to_faster_whisper()))
    return [(t["start"] / TARGET_SAMPLE_RATE * 1000, t["end"] / TARGET_SAMPLE_RATE * 1000) for t in ts]
