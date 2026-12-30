"""STEP 14 실제 Whisper 모델 테스트(Mock 아님) — 설치된 faster-whisper 모델로 생성 음성(TTS)을 전사한다.

- 기본 모델: STT_TEST_MODEL(기본 whisper-tiny — CI 시간 관리). 모델·런타임이 없으면 skip,
  STT_REAL_MODEL_REQUIRED=1이면 skip 대신 실패(CI에서 실제 추론을 건너뛰지 않음).
- 음성은 GENERATED_TEST_AUDIO(Windows TTS Heami). 일부 단어가 인식됐다고 한국어 상담 성능을 검증한 것이 아니다.
"""

from __future__ import annotations

import hashlib
import os
import uuid
from pathlib import Path

import numpy as np
import pytest

MODEL = os.environ.get("STT_TEST_MODEL", "whisper-tiny")
REQUIRED = os.environ.get("STT_REAL_MODEL_REQUIRED") == "1"
MODELS_DIR = Path(__file__).resolve().parents[2] / "models" / "stt"
AUDIO = Path(__file__).resolve().parents[2] / "evaluation" / "stt" / "audio"


def _available() -> str | None:
    try:
        import av  # noqa: F401
        import ctranslate2  # noqa: F401
        import faster_whisper  # noqa: F401
    except Exception as exc:  # noqa: BLE001
        return f"STT runtime missing: {type(exc).__name__}"
    from app.speech.model_registry import load_manifest

    spec = load_manifest()[MODEL]
    if not (spec.directory(MODELS_DIR) / "model.bin").is_file():
        return f"model not installed: {MODEL} (yarn setup:stt-models --models {MODEL})"
    return None


_reason = _available()
if _reason and REQUIRED:
    raise RuntimeError(f"STT_REAL_MODEL_REQUIRED=1 but {_reason}")
pytestmark = pytest.mark.skipif(_reason is not None, reason=_reason or "")


def _rt():  # type: ignore[no-untyped-def]
    from app.speech.pipeline import SttRuntime

    return SttRuntime(models_dir=MODELS_DIR, model_id=MODEL, cpu_threads=2)


def _wav(x: np.ndarray) -> bytes:
    from app.speech.eval_dataset import wav_bytes

    return wav_bytes(x)


def test_real_korean_transcription_segments_words_and_provenance() -> None:
    from app.speech.pipeline import transcribe_bytes

    r = transcribe_bytes((AUDIO / "a01.flac").read_bytes(), _rt())
    assert r["language"] == "ko"
    assert r["decodingConfig"]["task"] == "transcribe" and r["decodingConfig"]["language"] == "ko"
    assert r["model"]["modelId"] == MODEL and len(r["model"]["modelRevision"]) == 40
    assert r["inferenceDevice"] == "cpu" and r["computeType"] == "int8"
    assert r["segments"], "실제 모델이 세그먼트를 만들어야 한다"
    assert any(ch in r["transcriptionText"] for ch in "어깨왼쪽확인")  # 한국어 텍스트(정확도 주장 아님)
    for s in r["segments"]:
        assert 0 <= s["startMs"] <= s["endMs"] <= r["audioDurationMs"] + 500
    assert r["wordTimestampsAvailable"] is True
    assert r["timings"]["inferenceMs"] > 0 and r["realTimeFactor"] > 0
    assert r["draft"] is True and r["reviewRequired"] is True


def test_silence_returns_no_speech_without_text() -> None:
    from app.speech.pipeline import transcribe_bytes

    r = transcribe_bytes(_wav(np.zeros(16000 * 5, dtype=np.float32)), _rt())
    assert r["qualityStatus"] == "NO_SPEECH"
    assert r["transcriptionText"] == "" and r["segments"] == []
    assert "NO_SPEECH_DETECTED" in r["qualityFlags"]


def test_vad_keeps_original_timeline() -> None:
    """앞에 3초 무음을 붙이면 첫 세그먼트 시작이 원본 시간축(약 3초 이후)으로 복원된다."""
    from app.speech.eval_dataset import decode16k
    from app.speech.pipeline import transcribe_bytes

    x = decode16k((AUDIO / "a01.flac").read_bytes())
    r = transcribe_bytes(_wav(np.concatenate([np.zeros(16000 * 3, dtype=np.float32), x])), _rt())
    assert r["segments"]
    assert r["segments"][0]["startMs"] >= 2500
    assert r["vadSegments"][0]["startMs"] >= 2000


@pytest.mark.parametrize("sample", ["c01", "c03"])
def test_short_korean_answers_are_not_dropped_by_vad(sample: str) -> None:
    from app.speech.pipeline import transcribe_bytes

    r = transcribe_bytes((AUDIO / f"{sample}.flac").read_bytes(), _rt())
    assert r["speechDurationMs"] > 0
    assert r["transcriptionText"].strip() != ""


def test_internal_api_transcription_end_to_end(internal_client) -> None:  # type: ignore[no-untyped-def]
    from app.services.inference import InferenceService
    from app.services.storage import StorageReader
    from app.speech.model_registry import load_manifest
    from tests.test_analysis_execute import ORG, FakeS3, body, storage_settings

    data = (AUDIO / "h01.flac").read_bytes()
    key = f"organizations/{ORG}/files/{uuid.uuid4()}"
    app = internal_client.app
    app.state.settings = app.state.settings.model_copy(
        update={"stt_models_dir": str(MODELS_DIR), "stt_model_id": MODEL}
    )
    from app.engines.registry import build_registry

    app.state.engine_registry = build_registry(app.state.settings)
    app.state.inference = InferenceService(
        app.state.settings,
        app.state.engine_registry,
        app.state.metrics,
        StorageReader(storage_settings(), FakeS3({key: data})),
    )
    ref = {
        "bucket": "remove-private",
        "key": key,
        "sizeBytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "mimeType": "audio/flac",
    }
    inp = {
        "consultationId": str(uuid.uuid4()),
        "recordingId": str(uuid.uuid4()),
        "modelId": MODEL,
        "modelRevision": load_manifest()[MODEL].model_revision,
        "language": "ko",
    }
    res = internal_client.post(
        "/internal/v1/analysis/execute",
        json=body(analysisType="TRANSCRIPTION", input=None, inputFile=ref, transcriptionInput=inp),
    )
    assert res.status_code == 200, res.text
    t = res.json()["transcription"]
    assert t["audioArtifactHash"] == ref["sha256"] and t["recordingId"] == inp["recordingId"]
    assert t["segments"] and t["draft"] is True
    assert res.json()["engine"]["modelName"] == MODEL and res.json()["engine"]["kind"] == "AI_MODEL"
    # 고정한 Revision과 다르면 실행하지 않는다
    bad = {**inp, "modelRevision": "0" * 40}
    res2 = internal_client.post(
        "/internal/v1/analysis/execute",
        json=body(analysisType="TRANSCRIPTION", input=None, inputFile=ref, transcriptionInput=bad),
    )
    assert res2.status_code == 422 and res2.json()["error"]["code"] == "MODEL_UNAVAILABLE"
    # 음성이 아닌 내용(MIME 위장)은 AUDIO_INVALID
    junk = b"not audio at all" * 10
    key2 = f"organizations/{ORG}/files/{uuid.uuid4()}"
    app.state.inference = InferenceService(
        app.state.settings,
        app.state.engine_registry,
        app.state.metrics,
        StorageReader(storage_settings(), FakeS3({key2: junk})),
    )
    ref2 = {
        **ref,
        "key": key2,
        "sizeBytes": len(junk),
        "sha256": hashlib.sha256(junk).hexdigest(),
        "mimeType": "audio/webm",
    }
    res3 = internal_client.post(
        "/internal/v1/analysis/execute",
        json=body(analysisType="TRANSCRIPTION", input=None, inputFile=ref2, transcriptionInput=inp),
    )
    assert (
        res3.status_code == 422
        and res3.json()["error"]["code"] == "AUDIO_INVALID"
        and res3.json()["error"]["retryable"] is False
    )
