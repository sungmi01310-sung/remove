"""STEP 14 음성 검증·디코딩(PyAV) — 형식·샘플레이트·채널·손상·빈 파일·영상 스트림·길이·크기 제한."""

from __future__ import annotations

import io
import math

import numpy as np
import pytest

av = pytest.importorskip("av")

from app.speech.audio import probe_and_decode  # noqa: E402
from app.speech.exceptions import AudioInvalid  # noqa: E402

MB = 1024 * 1024


def encode(fmt: str, codec: str, rate: int, layout: str, seconds: float = 1.0, freq: float = 440.0) -> bytes:
    buf = io.BytesIO()
    with av.open(buf, "w", format=fmt) as out:
        st = out.add_stream(codec, rate=rate, layout=layout)
        ch = 2 if layout == "stereo" else 1
        n = int(rate * seconds)
        t = np.arange(n) / rate
        x = (0.3 * np.sin(2 * math.pi * freq * t)).astype(np.float32)
        frame_size = st.codec_context.frame_size or 1024
        sample_fmt = st.codec_context.format.name
        for i in range(0, n, frame_size):
            chunk = np.tile(x[i : i + frame_size], (ch, 1))
            if sample_fmt in ("s16", "s16p"):
                arr = (chunk * 32767).astype(np.int16)
                arr = arr if sample_fmt == "s16p" else arr.T.reshape(1, -1)
            else:
                arr = chunk if sample_fmt.endswith("p") else chunk.T.reshape(1, -1)
            fr = av.AudioFrame.from_ndarray(arr, format=sample_fmt, layout=layout)
            fr.sample_rate = rate
            for p in st.encode(fr):
                out.mux(p)
        for p in st.encode(None):
            out.mux(p)
    return buf.getvalue()


CASES = [
    ("wav", "pcm_s16le", 44100, "stereo"),
    ("wav", "pcm_s16le", 48000, "mono"),
    ("wav", "pcm_s16le", 16000, "mono"),
    ("ogg", "libopus", 48000, "mono"),
    ("webm", "libopus", 48000, "stereo"),
    ("flac", "flac", 44100, "stereo"),
    ("mp3", "libmp3lame", 44100, "stereo"),
    ("mp4", "aac", 48000, "stereo"),
]


@pytest.mark.parametrize(("fmt", "codec", "rate", "layout"), CASES)
def test_supported_formats_decode_to_16k_mono_float32(fmt: str, codec: str, rate: int, layout: str) -> None:
    try:
        data = encode(fmt, codec, rate, layout)
    except Exception as exc:  # noqa: BLE001 - 이 환경의 FFmpeg 빌드에 인코더가 없으면 생성 불가
        pytest.skip(f"encoder unavailable in this PyAV build: {codec} ({type(exc).__name__})")
    d = probe_and_decode(data, 50 * MB, 900)
    assert d.samples.dtype == np.float32 and d.samples.ndim == 1
    assert d.info.sample_rate == rate
    assert d.info.channels == (2 if layout == "stereo" else 1)
    assert 900 <= d.duration_ms <= 1150  # 인코더 지연·패딩 허용
    # 440 Hz 사인파가 16 kHz로 리샘플된 뒤에도 신호가 남아 있다
    assert float(np.sqrt(np.mean(d.samples**2))) > 0.1


def test_empty_and_corrupted_and_oversized() -> None:
    with pytest.raises(AudioInvalid) as e:
        probe_and_decode(b"", MB, 10)
    assert e.value.code == "AUDIO_EMPTY"
    with pytest.raises(AudioInvalid) as e:
        probe_and_decode(b"\x00garbage" * 100, MB, 10)
    assert e.value.code in ("AUDIO_DECODE_FAILED", "AUDIO_FORMAT_UNSUPPORTED", "AUDIO_NO_AUDIO_STREAM")
    data = encode("wav", "pcm_s16le", 16000, "mono")
    with pytest.raises(AudioInvalid) as e:
        probe_and_decode(data, 1000, 10)
    assert e.value.code == "AUDIO_TOO_LARGE"
    # WAV 헤더 뒤를 잘라 낸 손상 파일
    with pytest.raises(AudioInvalid):
        probe_and_decode(data[:40], MB, 10)


def test_duration_and_decoded_sample_limits() -> None:
    data = encode("wav", "pcm_s16le", 16000, "mono", seconds=3.0)
    with pytest.raises(AudioInvalid) as e:
        probe_and_decode(data, 50 * MB, 1.0)
    assert e.value.code == "AUDIO_TOO_LONG"


def test_video_stream_is_rejected() -> None:
    buf = io.BytesIO()
    try:
        with av.open(buf, "w", format="matroska") as out:
            v = out.add_stream("mpeg4", rate=10)
            v.width, v.height, v.pix_fmt = 64, 64, "yuv420p"
            for i in range(3):
                fr = av.VideoFrame.from_ndarray(np.full((64, 64, 3), i * 40, dtype=np.uint8), format="rgb24")
                for p in v.encode(fr):
                    out.mux(p)
            for p in v.encode(None):
                out.mux(p)
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"video encoder unavailable: {type(exc).__name__}")
    with pytest.raises(AudioInvalid) as e:
        probe_and_decode(buf.getvalue(), 50 * MB, 900)
    assert e.value.code in ("AUDIO_HAS_VIDEO_STREAM", "AUDIO_FORMAT_UNSUPPORTED")


def test_mime_spoofing_does_not_matter_real_container_is_checked() -> None:
    """확장자·MIME과 무관하게 실제 내용(텍스트)이 음성이 아니면 거부."""
    with pytest.raises(AudioInvalid):
        probe_and_decode("RIFF 이건 음성이 아닙니다".encode(), MB, 10)
