"""상담 음성 전사 파이프라인: 검증·디코딩 → 신호 품질 → VAD → Whisper(실제 추론) → Timestamp·품질 Flag.

- segments는 Generator다. 끝까지 반복한 시점까지를 추론 시간으로 잰다(Generator 반환 시각이 아님).
- task="transcribe" 고정(translate 금지 — 한국어 상담을 영어로 번역하지 않음).
- vad_filter=True면 faster-whisper가 음성 구간만 디코딩하고 Timestamp를 원본 시간축으로 복원한다(테스트로 확인).
- 모델이 인식하지 못한 내용을 만들거나 고치지 않는다. 출력 문자열은 공백 정리(strip)만 한다.
- RTF = 전체 STT 처리 시간 / 음성 길이(스트리밍 STT라는 뜻이 아님).
"""

from __future__ import annotations

import hashlib
import json
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal

from app.speech.audio import probe_and_decode
from app.speech.constants import ENGINE_NAME, ENGINE_VERSION, PREPROCESSING_VERSION, SCHEMA_VERSION, TARGET_SAMPLE_RATE
from app.speech.model_loader import get_model, runtime_versions
from app.speech.postprocess import assess, build_segments, flag_segments_spanning_silence
from app.speech.quality import VadConfig, signal_metrics, speech_segments
from app.speech.terminology import DOMAIN_PROMPT, PROMPT_VERSION

DECODING_CONFIG_VERSION = "1.0.0"


@dataclass(frozen=True)
class DecodingConfig:
    language: Literal["ko", "en", "auto"] = "ko"
    beam_size: int = 5
    temperature: tuple[float, ...] = (0.0, 0.2, 0.4, 0.6, 0.8, 1.0)
    condition_on_previous_text: bool = False
    vad_filter: bool = True
    vad: VadConfig = field(default_factory=VadConfig)
    word_timestamps: bool = True
    domain_prompt: bool = False
    repetition_penalty: float = 1.0
    no_repeat_ngram_size: int = 0
    compression_ratio_threshold: float = 2.4
    log_prob_threshold: float = -1.0
    no_speech_threshold: float = 0.6
    suppress_blank: bool = True
    # temperature fallback(> 0)은 확률적 샘플링이다.
    # 같은 입력·설정에서 같은 결과가 나오도록 CTranslate2 난수 seed를 고정한다
    random_seed: int = 1234

    def as_record(self, model_id: str, model_revision: str) -> dict[str, Any]:
        return {
            "decodingConfigVersion": DECODING_CONFIG_VERSION,
            "modelId": model_id,
            "modelRevision": model_revision,
            "task": "transcribe",
            "language": self.language,
            "beamSize": self.beam_size,
            "temperature": list(self.temperature),
            "conditionOnPreviousText": self.condition_on_previous_text,
            "vadFilter": self.vad_filter,
            "vadParameters": self.vad.as_dict(),
            "wordTimestamps": self.word_timestamps,
            "initialPrompt": PROMPT_VERSION if self.domain_prompt else None,
            "repetitionPenalty": self.repetition_penalty,
            "noRepeatNgramSize": self.no_repeat_ngram_size,
            "compressionRatioThreshold": self.compression_ratio_threshold,
            "logProbThreshold": self.log_prob_threshold,
            "noSpeechThreshold": self.no_speech_threshold,
            "suppressBlank": self.suppress_blank,
            "randomSeed": self.random_seed,
        }


def config_hash(record: dict[str, Any]) -> str:
    return hashlib.sha256(
        json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    ).hexdigest()


@dataclass(frozen=True)
class SttRuntime:
    models_dir: Path
    model_id: str = "whisper-small"
    device: str = "cpu"
    compute_type: str = "int8"
    cpu_threads: int = 2
    max_bytes: int = 50 * 1024 * 1024
    max_duration_s: float = 900.0


def transcribe_bytes(data: bytes, rt: SttRuntime, cfg: DecodingConfig | None = None) -> dict[str, Any]:
    cfg = cfg or DecodingConfig()
    t_total = time.perf_counter()
    decoded = probe_and_decode(data, rt.max_bytes, rt.max_duration_s)
    audio_ms = decoded.duration_ms
    signal = signal_metrics(decoded.samples)

    t = time.perf_counter()
    vad_segments = speech_segments(decoded.samples, cfg.vad)
    vad_ms = (time.perf_counter() - t) * 1000
    speech_ms = sum(e - s for s, e in vad_segments)

    loaded, cold = get_model(rt.model_id, rt.models_dir, rt.device, rt.compute_type, rt.cpu_threads)
    import ctranslate2

    ctranslate2.set_random_seed(cfg.random_seed)  # 프로세스 전역 — STT 동시 실행 1(기본)에서 재현 가능
    t = time.perf_counter()
    gen, info = loaded.model.transcribe(
        decoded.samples,
        language=None if cfg.language == "auto" else cfg.language,
        task="transcribe",
        beam_size=cfg.beam_size,
        temperature=list(cfg.temperature),
        condition_on_previous_text=cfg.condition_on_previous_text,
        vad_filter=cfg.vad_filter,
        vad_parameters=cfg.vad.to_faster_whisper() if cfg.vad_filter else None,
        word_timestamps=cfg.word_timestamps,
        initial_prompt=DOMAIN_PROMPT if cfg.domain_prompt else None,
        repetition_penalty=cfg.repetition_penalty,
        no_repeat_ngram_size=cfg.no_repeat_ngram_size,
        compression_ratio_threshold=cfg.compression_ratio_threshold,
        log_prob_threshold=cfg.log_prob_threshold,
        no_speech_threshold=cfg.no_speech_threshold,
        suppress_blank=cfg.suppress_blank,
    )
    raw = list(gen)  # Generator를 끝까지 소비해야 추론이 끝난다
    infer_ms = (time.perf_counter() - t) * 1000

    t = time.perf_counter()
    segments, _uncertain = build_segments(raw, audio_ms)
    flag_segments_spanning_silence(segments, vad_segments)
    status, flags = assess(
        segments, signal, audio_ms, speech_ms, info.language, info.language_probability, cfg.language == "auto"
    )
    post_ms = (time.perf_counter() - t) * 1000
    total_ms = (time.perf_counter() - t_total) * 1000
    record = cfg.as_record(loaded.spec.model_id, loaded.spec.model_revision)
    text = " ".join(s["text"] for s in segments if s["text"]).strip()
    return {
        "schemaVersion": SCHEMA_VERSION,
        "engineName": ENGINE_NAME,
        "engineVersion": ENGINE_VERSION,
        "preprocessingVersion": PREPROCESSING_VERSION,
        "model": loaded.spec.metadata(),
        "inferenceRuntime": "faster-whisper/ctranslate2",
        "runtimeVersions": runtime_versions(),
        "inferenceDevice": loaded.device,
        "computeType": loaded.compute_type,
        "cpuThreads": loaded.cpu_threads,
        "decodingConfig": record,
        "decodingConfigHash": config_hash(record),
        "language": info.language,
        "languageProbability": None
        if info.language_probability is None
        else round(float(info.language_probability), 4),
        "audio": {
            "container": decoded.info.container,
            "codec": decoded.info.codec,
            "originalSampleRate": decoded.info.sample_rate,
            "originalChannels": decoded.info.channels,
            "processedSampleRate": TARGET_SAMPLE_RATE,
            "processedChannels": 1,
            **signal,
        },
        "audioDurationMs": round(audio_ms, 1),
        "speechDurationMs": round(speech_ms, 1),
        "speechCoverage": round(speech_ms / audio_ms, 4) if audio_ms else None,
        "vadSegments": [{"startMs": round(s), "endMs": round(e)} for s, e in vad_segments],
        "qualityStatus": status,
        "qualityFlags": flags,
        "segments": segments,
        "wordTimestampsAvailable": any(s["words"] for s in segments),
        "transcriptionText": text,
        "timings": {
            "modelLoadMs": round(loaded.load_ms, 1) if cold else 0.0,
            "modelColdStart": cold,
            "decodeMs": round(decoded.decode_ms, 1),
            "vadMs": round(vad_ms, 1),
            "inferenceMs": round(infer_ms, 1),
            "postprocessMs": round(post_ms, 1),
        },
        "processingTimeMs": round(total_ms, 1),
        "realTimeFactor": round(total_ms / audio_ms, 4) if audio_ms else None,
        "reviewRequired": True,
        "draft": True,
    }


__all__ = ["DecodingConfig", "SttRuntime", "transcribe_bytes", "config_hash", "asdict"]
