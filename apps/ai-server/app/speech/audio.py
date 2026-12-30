"""음성 파일 검증·디코딩(PyAV/FFmpeg 라이브러리, 외부 명령 실행 없음 — 파일명으로 Shell을 구성하지 않는다).

- 메모리에서 바로 연다(io.BytesIO) → 임시 파일을 만들지 않는다(정리 누락 위험 없음)
- 실제 컨테이너·코덱·오디오 스트림을 확인(확장자·MIME은 신뢰하지 않음), 영상 스트림이 있으면 거부
- Duration·디코딩 샘플 수 상한(압축 파일이 작아도 디코딩 후 길이를 제한)
- 16 kHz · mono · float32로 한 번만 변환(faster-whisper에 numpy 배열로 전달 → 라이브러리 내부 재디코딩·재리샘플링 없음)
"""

from __future__ import annotations

import io
import time
from dataclasses import dataclass

import numpy as np

from app.speech.constants import ALLOWED_CONTAINERS, TARGET_SAMPLE_RATE
from app.speech.exceptions import AudioInvalid


@dataclass(frozen=True)
class AudioInfo:
    container: str
    codec: str
    sample_rate: int
    channels: int
    declared_duration_ms: float | None


@dataclass(frozen=True)
class DecodedAudio:
    info: AudioInfo
    samples: np.ndarray  # float32, 16 kHz mono
    duration_ms: float
    decode_ms: float


def probe_and_decode(data: bytes, max_bytes: int, max_duration_s: float) -> DecodedAudio:
    if not data:
        raise AudioInvalid("AUDIO_EMPTY")
    if len(data) > max_bytes:
        raise AudioInvalid("AUDIO_TOO_LARGE")
    import av

    t0 = time.perf_counter()
    try:
        container = av.open(io.BytesIO(data), mode="r")
    except Exception as exc:  # noqa: BLE001 - 손상·미지원 파일
        raise AudioInvalid("AUDIO_DECODE_FAILED") from exc
    with container:
        if container.streams.video:
            raise AudioInvalid("AUDIO_HAS_VIDEO_STREAM")
        if not container.streams.audio:
            raise AudioInvalid("AUDIO_NO_AUDIO_STREAM")
        if len(container.streams.audio) > 1:
            raise AudioInvalid("AUDIO_MULTIPLE_STREAMS")
        stream = container.streams.audio[0]
        fmt = container.format.name
        codec = stream.codec_context.name
        allowed = ALLOWED_CONTAINERS.get(fmt)
        if allowed is None or codec not in allowed:
            raise AudioInvalid("AUDIO_FORMAT_UNSUPPORTED")
        declared = float(container.duration / av.time_base * 1000) if container.duration else None
        if declared is not None and declared > max_duration_s * 1000 + 1000:
            raise AudioInvalid("AUDIO_TOO_LONG")
        info = AudioInfo(
            fmt, codec, int(stream.codec_context.sample_rate or 0), int(stream.codec_context.channels or 0), declared
        )
        resampler = av.AudioResampler(format="flt", layout="mono", rate=TARGET_SAMPLE_RATE)
        max_samples = int((max_duration_s + 1) * TARGET_SAMPLE_RATE)
        chunks: list[np.ndarray] = []
        total = 0
        try:
            for frame in container.decode(stream):
                for out in resampler.resample(frame):
                    arr = out.to_ndarray().reshape(-1)
                    total += arr.size
                    if total > max_samples:
                        raise AudioInvalid("AUDIO_TOO_LONG")
                    chunks.append(arr)
            for out in resampler.resample(None):
                arr = out.to_ndarray().reshape(-1)
                total += arr.size
                chunks.append(arr)
        except AudioInvalid:
            raise
        except Exception as exc:  # noqa: BLE001
            raise AudioInvalid("AUDIO_DECODE_FAILED") from exc
    if total == 0:
        raise AudioInvalid("AUDIO_NO_SAMPLES")
    samples = np.concatenate(chunks).astype(np.float32, copy=False)
    if not np.isfinite(samples).all():
        raise AudioInvalid("AUDIO_DECODE_FAILED")
    return DecodedAudio(info, samples, samples.size / TARGET_SAMPLE_RATE * 1000, (time.perf_counter() - t0) * 1000)
