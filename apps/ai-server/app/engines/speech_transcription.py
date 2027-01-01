"""TRANSCRIPTION 엔진 — 사전 학습 Whisper(faster-whisper/CTranslate2) 로컬 추론(STEP 14, 문서 106).

수명주기: validate_input(모델 Revision 고정 확인·입력 크기) → execute(app.speech.pipeline.transcribe_bytes)
→ postprocess(EngineOutput.transcription). 음성·전사 원문은 로그에 남기지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.core.config import Settings
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineMetric, EngineOutput
from app.schemas.transcription import TranscriptionInput
from app.services.model_resources import ModelResourceManager
from app.speech.constants import ENGINE_NAME, ENGINE_VERSION
from app.speech.exceptions import SttModelUnavailable
from app.speech.model_loader import drop_model, get_model
from app.speech.model_registry import SttModelSpec, load_manifest, verify_model_files
from app.speech.pipeline import DecodingConfig, SttRuntime, transcribe_bytes

ENGINE_INFO = EngineInfo(
    analysis_type="TRANSCRIPTION",
    engine_name=ENGINE_NAME,
    engine_version=ENGINE_VERSION,
    kind="AI_MODEL",
    result_source="PATIENT_DATA",
    requires_storage=True,
)


@dataclass(frozen=True)
class TranscriptionJob:
    input: TranscriptionInput
    audio: bytes
    audio_sha256: str


class SpeechTranscriptionEngine(AnalysisEngine):
    info = ENGINE_INFO

    def __init__(self, settings: Settings, resources: ModelResourceManager | None = None) -> None:
        self._settings = settings
        self._resources = resources
        spec = load_manifest().get(settings.stt_model_id)
        if resources is not None and spec is not None:
            self._register(resources, spec)

    def _models_dir(self) -> Path:
        return Path(self._settings.stt_models_dir)

    def health_check(self) -> tuple[bool, str | None]:
        if not self._settings.stt_enabled:
            return False, "DISABLED_BY_CONFIG"
        spec = load_manifest().get(self._settings.stt_model_id)
        if spec is None:
            return False, "MODEL_NOT_REGISTERED"
        d = spec.directory(self._models_dir())
        if not all((d / name).is_file() for name in spec.files):
            return False, "MODEL_NOT_INSTALLED"
        try:
            import ctranslate2  # noqa: F401
            import faster_whisper  # noqa: F401
        except Exception:  # noqa: BLE001
            return False, "STT_RUNTIME_UNAVAILABLE"
        return True, None

    def validate_input(self, payload: object, file_bytes: bytes | None) -> TranscriptionJob:
        if not isinstance(payload, TranscriptionJob):
            raise EngineInputError("TRANSCRIPTION requires transcription_input and input_file")
        spec = load_manifest().get(payload.input.model_id)
        if spec is None or spec.model_revision != payload.input.model_revision:
            raise SttModelUnavailable("MODEL_VERSION_MISMATCH", payload.input.model_id)
        return payload

    def execute(self, processed: TranscriptionJob) -> dict[str, Any]:
        s = self._settings
        spec = load_manifest()[processed.input.model_id]
        verify_model_files(spec, self._models_dir())
        rt = SttRuntime(
            models_dir=self._models_dir(),
            model_id=processed.input.model_id,
            device=s.stt_device,
            compute_type=s.stt_compute_type,
            cpu_threads=s.stt_cpu_threads,
            max_bytes=s.stt_max_audio_bytes,
            max_duration_s=s.stt_max_duration_seconds,
        )
        cfg = DecodingConfig(
            language=processed.input.language,
            domain_prompt=processed.input.domain_prompt,
            vad_filter=processed.input.vad_filter,
        )
        # AudioInvalid는 그대로 올려 사유 코드(AUDIO_INVALID)로 응답
        if self._resources is None:
            out = transcribe_bytes(processed.audio, rt, cfg)
        else:
            out = self._transcribe_leased(self._resources, spec, rt, cfg, processed.audio)
        out["consultationId"] = str(processed.input.consultation_id)
        out["recordingId"] = str(processed.input.recording_id)
        out["audioArtifactHash"] = processed.audio_sha256
        return out

    def _register(self, resources: ModelResourceManager, spec: SttModelSpec) -> None:
        s = self._settings
        args = (spec.model_id, self._models_dir(), s.stt_device, s.stt_compute_type, s.stt_cpu_threads)
        d = spec.directory(self._models_dir())
        resources.register(
            spec.model_id,
            "SPEECH",
            estimate_bytes=sum((d / n).stat().st_size for n in spec.files if (d / n).is_file()),
            installed=lambda: all((d / n).is_file() for n in spec.files),
            load=lambda: get_model(*args)[0],
            unload=lambda: drop_model(spec.model_id),
        )

    def _transcribe_leased(
        self, resources: ModelResourceManager, spec: SttModelSpec, rt: SttRuntime, cfg: DecodingConfig, audio: bytes
    ) -> dict[str, Any]:
        self._register(resources, spec)
        with resources.lease(spec.model_id) as lease:
            out = transcribe_bytes(audio, rt, cfg)
            if lease.loaded_now:  # 로드는 lease에서 끝났으므로 첫 실행 표시를 결과에 옮긴다
                out["timings"].update(modelLoadMs=round(lease.model.load_ms, 1), modelColdStart=True)
            return out

    def postprocess(self, raw: dict[str, Any]) -> EngineOutput:
        metrics = [
            EngineMetric("AUDIO_DURATION_MS", float(raw["audioDurationMs"]), "ms"),
            EngineMetric("SPEECH_DURATION_MS", float(raw["speechDurationMs"]), "ms"),
            EngineMetric("SEGMENT_COUNT", float(len(raw["segments"])), "count"),
        ]
        return EngineOutput(metrics=metrics, quality_flags=list(raw["qualityFlags"]), transcription=raw)
