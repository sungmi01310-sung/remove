"""평가 데이터 로더 + 결정적 파생 음성(B 잡음·J 무음·K 누락·L 겹침) 생성 — 파일을 쓰지 않고 메모리 WAV로 만든다.

모든 음성은 GENERATED_TEST_AUDIO(TTS)다. 파생 변형도 같은 출처에서 고정 seed로 만든다(실제 사람 음성 아님).
"""

from __future__ import annotations

import hashlib
import io
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[2] / "evaluation" / "stt"
SR = 16000


@dataclass
class EvalItem:
    sample_id: str
    category: str
    split: str
    reference: str
    audio: bytes
    tags: dict[str, Any] = field(default_factory=dict)
    derived: bool = False
    speech_onsets_ms: list[float] = field(default_factory=list)  # 에너지 기반 기준(사람이 표시한 값 아님)


def load_manifest() -> dict[str, Any]:
    return json.loads((ROOT / "dataset.manifest.json").read_text(encoding="utf-8"))


def decode16k(data: bytes) -> np.ndarray:
    import av

    with av.open(io.BytesIO(data)) as c:
        rs = av.AudioResampler(format="flt", layout="mono", rate=SR)
        parts = [f.to_ndarray().reshape(-1) for fr in c.decode(audio=0) for f in rs.resample(fr)]
    return np.concatenate(parts).astype(np.float32)


def wav_bytes(x: np.ndarray) -> bytes:
    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    import struct

    header = (
        b"RIFF"
        + struct.pack("<I", 36 + len(pcm))
        + b"WAVE"
        + b"fmt "
        + struct.pack("<IHHIIHH", 16, 1, 1, SR, SR * 2, 2, 16)
    )
    return header + b"data" + struct.pack("<I", len(pcm)) + pcm


def onset_ms(x: np.ndarray, offset_ms: float = 0.0) -> float:
    """깨끗한 TTS에서 처음으로 -40 dBFS를 넘는 10 ms 프레임(에너지 기준)."""
    f = 160
    n = x.size // f
    rms = np.sqrt(np.mean(x[: n * f].astype(np.float64).reshape(n, f) ** 2, axis=1))
    idx = np.nonzero(rms > 10 ** (-40 / 20))[0]
    return offset_ms + (float(idx[0]) * 10 if idx.size else 0.0)


def base_items(verify: bool = True) -> list[EvalItem]:
    m = load_manifest()
    items = []
    for s in m["samples"]:
        data = (ROOT / s["audioFile"]).read_bytes()
        if verify and hashlib.sha256(data).hexdigest() != s["audioChecksum"]:
            raise ValueError(f"checksum mismatch: {s['sampleId']}")
        tags = {k: s[k] for k in ("laterality", "negation", "numbers", "terms") if k in s}
        items.append(EvalItem(s["sampleId"], s["category"], s["split"], s["text"], data, tags))
    return items


def derived_items(base: list[EvalItem]) -> list[EvalItem]:
    by = {b.sample_id: b for b in base}
    sig = {k: decode16k(v.audio) for k, v in by.items()}
    m = load_manifest()["derived"]
    rng = np.random.default_rng(m["B_NOISE"]["seed"])
    out: list[EvalItem] = []
    for sid in m["B_NOISE"]["from"]:
        x = sig[sid]
        white = rng.standard_normal(x.size)
        brown = np.cumsum(rng.standard_normal(x.size))
        brown = brown - np.convolve(brown, np.ones(400) / 400, mode="same")
        noise = white / white.std() + brown / max(brown.std(), 1e-9)
        p_sig = float(np.mean(x.astype(np.float64) ** 2))
        noise = noise / noise.std() * np.sqrt(p_sig / 10 ** (10 / 10))
        b = by[sid]
        out.append(
            EvalItem(
                f"{sid}_noise10db",
                "B_NOISE",
                b.split,
                b.reference,
                wav_bytes(x + noise.astype(np.float32)),
                b.tags,
                True,
            )
        )
    sil = lambda ms: np.zeros(int(SR * ms / 1000), dtype=np.float32)  # noqa: E731
    out.append(EvalItem("j_pure_silence_10s", "J_SILENCE", "test", "", wav_bytes(sil(10000)), {}, True))
    low = (rng.standard_normal(SR * 10) * 10 ** (-55 / 20)).astype(np.float32)
    out.append(EvalItem("j_low_noise_only_10s", "J_SILENCE", "test", "", wav_bytes(low), {}, True))
    a01 = sig["a01"]
    out.append(
        EvalItem(
            "j_lead_silence_3s_a01",
            "J_SILENCE",
            "test",
            by["a01"].reference,
            wav_bytes(np.concatenate([sil(3000), a01])),
            by["a01"].tags,
            True,
            [onset_ms(a01, 3000)],
        )
    )
    g01 = sig["g01"]
    out.append(
        EvalItem(
            "j_trail_silence_4s_g01",
            "J_SILENCE",
            "test",
            by["g01"].reference,
            wav_bytes(np.concatenate([g01, sil(4000)])),
            by["g01"].tags,
            True,
            [onset_ms(g01)],
        )
    )
    a02, i01 = sig["a02"], sig["i01"]
    gap = np.concatenate([a02, sil(6000), i01])
    out.append(
        EvalItem(
            "j_long_gap_6s_a02_i01",
            "J_SILENCE",
            "test",
            f"{by['a02'].reference} {by['i01'].reference}",
            wav_bytes(gap),
            {"negation": True},
            True,
            [onset_ms(a02), onset_ms(i01, a02.size / SR * 1000 + 6000)],
        )
    )
    d01 = sig["d01"].copy()
    mid = d01.size // 2
    d01[mid - int(0.75 * SR) : mid + int(0.75 * SR)] = 0
    out.append(
        EvalItem("k_dropout_d01", "K_DROPOUT", "test", by["d01"].reference, wav_bytes(d01), by["d01"].tags, True)
    )
    g, h = sig["g01"], sig["h01"]
    off = int(0.6 * SR)
    mix = np.zeros(max(g.size, off + h.size), dtype=np.float32)
    mix[: g.size] += g
    mix[off : off + h.size] += h * 0.8
    out.append(
        EvalItem(
            "l_overlap_g01_h01",
            "L_OVERLAP",
            "test",
            by["g01"].reference,
            wav_bytes(mix / max(1.0, float(np.abs(mix).max()))),
            by["g01"].tags,
            True,
        )
    )
    return out
