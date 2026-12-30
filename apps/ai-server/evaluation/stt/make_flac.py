"""생성 음성 WAV(16 kHz mono PCM16) → FLAC 변환 + manifest에 체크섬·길이 기록(STEP 14).

사용: python evaluation/stt/make_flac.py   (generate-tts.ps1 실행 후, Windows)
FLAC는 무손실이므로 정답 비교에 영향이 없다. WAV는 커밋하지 않는다.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import av

HERE = Path(__file__).resolve().parent


def to_flac(src: Path, dst: Path) -> int:
    with av.open(str(src)) as inp, av.open(str(dst), "w", format="flac") as out:
        stream = out.add_stream("flac", rate=16000, layout="mono")
        samples = 0
        for frame in inp.decode(audio=0):
            frame.pts = None
            samples += frame.samples
            for pkt in stream.encode(frame):
                out.mux(pkt)
        for pkt in stream.encode(None):
            out.mux(pkt)
    return samples


def main() -> None:
    manifest_path = HERE / "dataset.manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for s in manifest["samples"]:
        wav = HERE / "audio" / f"{s['sampleId']}.wav"
        flac = HERE / "audio" / f"{s['sampleId']}.flac"
        if wav.exists():
            samples = to_flac(wav, flac)
            s["durationMs"] = round(samples / 16, 1)
        s["audioFile"] = f"audio/{s['sampleId']}.flac"
        s["audioChecksum"] = hashlib.sha256(flac.read_bytes()).hexdigest()
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(len(manifest["samples"]))


if __name__ == "__main__":
    main()
