"""STEP 14 상담 음성 전사 계약(TRANSCRIPTION — consultation-transcription 엔진).

- 입력: 음성 파일 참조(input_file — NestJS가 MediaAsset에서 결정한 키·크기·SHA-256)와
  전사 설정(모델 ID·언어·도메인 Prompt 사용 여부).
  클라이언트가 정하지 않는다. 모델 Revision은 작업 생성 시 고정한 값과 같아야 실행한다.
- 출력은 실제 모델이 반환한 값만 담는다(없으면 null). 확률 값은 모델 점수이며 정확도·의료 신뢰도가 아니다.
- 전사 결과는 초안(draft=true, reviewRequired=true)이다.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import Field

from app.schemas.contracts import ContractModel

Sha256 = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Code = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")]
SttQualityStatus = Literal[
    "VALID", "REVIEW_REQUIRED", "LOW_QUALITY", "NO_SPEECH", "INSUFFICIENT_AUDIO", "TRANSCRIPTION_FAILED"
]
CriticalCategory = Literal[
    "LATERALITY", "NEGATION", "NUMBER_OR_COUNT", "PAIN", "BODY_PART", "TIME_OR_DATE", "MEDICATION", "POSSIBILITY"
]


class TranscriptionInput(ContractModel):
    consultation_id: UUID
    recording_id: UUID
    model_id: Annotated[str, Field(pattern=r"^whisper-(tiny|base|small)$")]
    model_revision: Annotated[str, Field(pattern=r"^[0-9a-f]{40}$")]
    language: Literal["ko", "en", "auto"] = "ko"
    domain_prompt: bool = False
    vad_filter: bool = True


class TranscriptWord(ContractModel):
    word: str
    start_ms: Annotated[int, Field(ge=0)] | None
    end_ms: Annotated[int, Field(ge=0)] | None
    probability: Annotated[float, Field(ge=0, le=1)] | None


class CriticalSpan(ContractModel):
    category: CriticalCategory
    start: Annotated[int, Field(ge=0)]
    end: Annotated[int, Field(ge=0)]
    text: str


class TranscriptSegmentOut(ContractModel):
    segment_index: Annotated[int, Field(ge=0)]
    start_ms: int | None
    end_ms: int | None
    text: Annotated[str, Field(max_length=4000)]
    avg_logprob: float | None
    no_speech_prob: Annotated[float, Field(ge=0, le=1)] | None
    compression_ratio: Annotated[float, Field(ge=0)] | None
    temperature: float | None
    quality_flags: list[Code]
    critical_spans: list[CriticalSpan]
    words: list[TranscriptWord]


class SpeechTranscriptionOutput(ContractModel):
    schema_version: Literal["1.0"]
    engine_name: Literal["consultation-transcription"]
    engine_version: str
    preprocessing_version: str
    consultation_id: UUID
    recording_id: UUID
    audio_artifact_hash: Sha256
    model: dict[str, Any]
    inference_runtime: str
    runtime_versions: dict[str, str]
    inference_device: Literal["cpu", "cuda"]
    compute_type: str
    cpu_threads: Annotated[int, Field(ge=1)]
    decoding_config: dict[str, Any]
    decoding_config_hash: Sha256
    language: str | None
    language_probability: Annotated[float, Field(ge=0, le=1)] | None
    audio: dict[str, Any]
    audio_duration_ms: Annotated[float, Field(ge=0)]
    speech_duration_ms: Annotated[float, Field(ge=0)]
    speech_coverage: Annotated[float, Field(ge=0, le=1.0001)] | None
    vad_segments: list[dict[str, int]]
    quality_status: SttQualityStatus
    quality_flags: list[Code]
    segments: Annotated[list[TranscriptSegmentOut], Field(max_length=5000)]
    word_timestamps_available: bool
    transcription_text: Annotated[str, Field(max_length=200_000)]
    timings: dict[str, float | bool]
    processing_time_ms: Annotated[float, Field(ge=0)]
    real_time_factor: Annotated[float, Field(ge=0)] | None
    review_required: Literal[True]
    draft: Literal[True]
