"""STEP 14 계약 Fixture 생성: 실제 whisper-tiny가 생성 음성(h01, TTS)을 전사한 출력 → SpeechTranscriptionOutput Fixture.

ID(상담·녹음)는 고정 UUID로 바꾸고 audioArtifactHash는 실제 입력 FLAC의 SHA-256이다. 실행 시간 값(timings 등)은 실행마다 다르다.
사용: python scripts/export_stt_fixture.py
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.schemas.transcription import SpeechTranscriptionOutput  # noqa: E402
from app.speech.pipeline import SttRuntime, transcribe_bytes  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "packages" / "shared-types" / "contracts" / "fixtures" / "valid" / "speech-transcription-output.json"


def main() -> None:
    data = (Path(__file__).resolve().parents[1] / "evaluation" / "stt" / "audio" / "h01.flac").read_bytes()
    r = transcribe_bytes(data, SttRuntime(models_dir=Path("models/stt"), model_id="whisper-tiny"))
    r["consultationId"] = "00000000-0000-4000-8000-0000000000c1"
    r["recordingId"] = "00000000-0000-4000-8000-0000000000e1"
    r["audioArtifactHash"] = hashlib.sha256(data).hexdigest()
    SpeechTranscriptionOutput.model_validate(r)
    OUT.write_text(
        json.dumps(
            {
                "model": "SpeechTranscriptionOutput",
                "source": "REAL_MODEL_OUTPUT whisper-tiny on GENERATED_TEST_AUDIO h01",
                "payload": r,
            },
            ensure_ascii=False,
            indent=1,
        )
        + "\n",
        encoding="utf-8",
    )
    print(OUT, r["transcriptionText"])


if __name__ == "__main__":
    main()
