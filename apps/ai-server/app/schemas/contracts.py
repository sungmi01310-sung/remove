"""NestJS ↔ FastAPI 내부 AI 데이터 계약 (contract version 1.0).

- 이 모듈이 AI 계약의 기준(source of truth)이다. TS 대응 타입: packages/shared-types/src/ai-contract.ts
- JSON Schema는 scripts/export_contract_schema.py 로 packages/shared-types/contracts/ai-contract.schema.json 에
  내보내며, tests/test_contracts.py 가 커밋된 스키마와 현재 모델의 불일치(drift)를 검사한다.
- 필드명은 camelCase(JSON), 숫자는 유한값만 허용(NaN/Infinity 거부), 정의되지 않은 필드는 거부한다.
- STEP 03: 구조·검증만 정의한다. 실제 추론 엔드포인트와 결과 생성은 해당 STEP에서 구현한다(가짜 결과 반환 없음).
"""

from __future__ import annotations

from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

CONTRACT_VERSION = "1.0"

# MediaPipe Pose Landmarker 33개 키포인트(0~32)
LANDMARK_COUNT = 33
MAX_FRAMES_PER_REQUEST = 300  # 30fps 기준 10초 — 영상 전체를 반복 전송하지 않는다

# ── 공용 리터럴 (packages/shared-types/src/enums.ts 와 동일 — TS 계약 테스트가 검증) ──
CaptureDirection = Literal["FRONT", "SIDE", "BACK"]
CoordinateSystemLiteral = Literal["IMAGE_NORMALIZED", "WORLD_ESTIMATED"]
BodySide = Literal["LEFT", "RIGHT", "BILATERAL", "NONE"]
MetricStatus = Literal["VALID", "LOW_CONFIDENCE", "UNAVAILABLE"]
MeasurementUnit = Literal["deg", "ratio", "normalized_coordinate", "count", "ms", "steps_per_min", "score"]
RepetitionQuality = Literal["VALID", "PARTIAL", "LOW_CONFIDENCE"]
SeriesFormat = Literal["JSON_GZ", "PARQUET", "NPZ"]

MetricCode = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")]
VersionString = Annotated[str, Field(min_length=1, max_length=40)]
# 모델 식별자 "name@version" (DB ModelVersion.modelName 120 + version 60 범위 내)
ModelVersionString = Annotated[str, Field(min_length=1, max_length=120)]
Probability = Annotated[float, Field(ge=0.0, le=1.0)]
NonNegativeInt = Annotated[int, Field(ge=0)]
OffsetMs = Annotated[int, Field(ge=0, le=24 * 60 * 60 * 1000)]


class ContractModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        serialize_by_alias=True,
        extra="forbid",
        allow_inf_nan=False,
        frozen=True,
    )


# ═════════════════════════════════════════════════════════════════════════════
# Pose
# ═════════════════════════════════════════════════════════════════════════════


class Landmark(ContractModel):
    """단일 키포인트. 좌표 단위는 PoseFrame.coordinateSystem 으로 결정된다."""

    index: Annotated[int, Field(ge=0, le=LANDMARK_COUNT - 1)]
    x: float
    y: float
    z: float
    visibility: Probability | None = None
    presence: Probability | None = None


class PoseFrame(ContractModel):
    """한 프레임의 포즈 랜드마크.

    - timestampOffsetMs: 세션 시작 기준 상대 시간(ms). 서버 저장 시각과 별개다.
    - coordinateSystem:
        IMAGE_NORMALIZED — x,y는 이미지 폭·높이로 나눈 0~1 값(프레임 밖 랜드마크는 약간 벗어날 수 있어 -1~2 허용),
                           z는 MediaPipe 상대 깊이(단위 없음)
        WORLD_ESTIMATED  — MediaPipe 추정 3D 좌표(미터, 엉덩이 중심 원점), 각 축 |v| ≤ 3
      한 프레임 안에서 두 좌표계를 섞지 않는다.
    """

    schema_version: Literal["1.0"]
    session_id: UUID
    frame_index: NonNegativeInt
    timestamp_offset_ms: OffsetMs
    image_width: Annotated[int, Field(gt=0, le=8192)]
    image_height: Annotated[int, Field(gt=0, le=8192)]
    coordinate_system: CoordinateSystemLiteral
    landmarks: Annotated[list[Landmark], Field(min_length=1, max_length=LANDMARK_COUNT)]

    @model_validator(mode="after")
    def _check_landmarks(self) -> Self:
        indices = [lm.index for lm in self.landmarks]
        if len(indices) != len(set(indices)):
            raise ValueError("landmark index must be unique within a frame")
        if self.coordinate_system == "IMAGE_NORMALIZED":
            for lm in self.landmarks:
                if not (-1.0 <= lm.x <= 2.0 and -1.0 <= lm.y <= 2.0):
                    raise ValueError(f"landmark {lm.index}: IMAGE_NORMALIZED x/y out of range [-1, 2]")
        else:
            for lm in self.landmarks:
                if max(abs(lm.x), abs(lm.y), abs(lm.z)) > 3.0:
                    raise ValueError(f"landmark {lm.index}: WORLD_ESTIMATED coordinate exceeds 3m")
        return self


def _check_frame_sequence(frames: list[PoseFrame], session_id: UUID | None = None) -> None:
    if not frames:
        return
    sessions = {f.session_id for f in frames}
    if len(sessions) != 1 or (session_id is not None and session_id not in sessions):
        raise ValueError("all frames must belong to the same session")
    if len({f.coordinate_system for f in frames}) != 1:
        raise ValueError("frames must not mix coordinate systems")
    for prev, cur in zip(frames, frames[1:], strict=False):
        if cur.frame_index <= prev.frame_index:
            raise ValueError("frameIndex must be strictly increasing")
        if cur.timestamp_offset_ms <= prev.timestamp_offset_ms:
            raise ValueError("timestampOffsetMs must be strictly increasing")


# ═════════════════════════════════════════════════════════════════════════════
# Metrics (공통)
# ═════════════════════════════════════════════════════════════════════════════


class MetricResult(ContractModel):
    """측정값. 측정 실패는 value=null + status=UNAVAILABLE (0으로 표현하지 않음)."""

    metric_code: MetricCode
    body_side: BodySide = "NONE"
    value: float | None
    unit: MeasurementUnit
    status: MetricStatus
    confidence: Probability | None = None
    sample_count: NonNegativeInt | None = None

    @model_validator(mode="after")
    def _status_value(self) -> Self:
        if self.status == "UNAVAILABLE" and self.value is not None:
            raise ValueError("UNAVAILABLE metric must not have a value")
        if self.status == "VALID" and self.value is None:
            raise ValueError("VALID metric requires a value")
        return self


def _unique_metrics(metrics: list[MetricResult]) -> None:
    keys = [(m.metric_code, m.body_side) for m in metrics]
    if len(keys) != len(set(keys)):
        raise ValueError("metricCode + bodySide must be unique")


# ═════════════════════════════════════════════════════════════════════════════
# Posture
# ═════════════════════════════════════════════════════════════════════════════


class PostureAnalysisRequest(ContractModel):
    request_id: Annotated[str, Field(pattern=r"^[A-Za-z0-9._:-]{8,128}$")]
    assessment_id: UUID
    capture_direction: CaptureDirection
    frames: Annotated[list[PoseFrame], Field(min_length=1, max_length=MAX_FRAMES_PER_REQUEST)]
    analysis_config_version: VersionString

    @model_validator(mode="after")
    def _frames(self) -> Self:
        _check_frame_sequence(self.frames)
        return self


class PostureAnalysisResult(ContractModel):
    assessment_id: UUID
    status: Literal["COMPLETED", "FAILED"]
    model_version: ModelVersionString | None
    algorithm_version: VersionString
    metrics: list[MetricResult]
    valid_frame_count: NonNegativeInt
    processing_time_ms: NonNegativeInt
    warnings: list[str] = []

    @model_validator(mode="after")
    def _metrics(self) -> Self:
        _unique_metrics(self.metrics)
        return self


# ═════════════════════════════════════════════════════════════════════════════
# Motion
# ═════════════════════════════════════════════════════════════════════════════


class AnalysisConfig(ContractModel):
    """치료사가 등록한 운동 분석 설정(버전별). AI가 처방하지 않는다."""

    schema_version: Literal["1"]
    tracked_joints: Annotated[list[Annotated[int, Field(ge=0, le=32)]], Field(min_length=1, max_length=33)]
    capture_direction: Literal["FRONT", "SIDE"]
    side: Literal["LEFT", "RIGHT", "BOTH"] | None = None
    direction: Literal["INCREASING", "DECREASING"] | None = None
    start_angle: Annotated[float, Field(ge=0, le=180)] | None = None
    target_angle: Annotated[float, Field(ge=0, le=180)] | None = None
    hysteresis: Annotated[float, Field(ge=0, le=45)] | None = None
    min_rep_ms: Annotated[int, Field(ge=100, le=60_000)] | None = None
    min_visibility: Probability | None = None
    demo_only: bool | None = None


class SeriesReference(ContractModel):
    """Object Storage에 저장된 시계열 파일 참조(대용량 프레임을 요청 본문에 싣지 않기 위함)."""

    storage_key: Annotated[str, Field(min_length=1, max_length=1024)]
    format: SeriesFormat
    schema_version: VersionString
    coordinate_system: Literal["IMAGE_NORMALIZED", "WORLD_ESTIMATED", "JOINT_ANGLE"]
    checksum: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")] | None = None


class MotionAnalysisRequest(ContractModel):
    session_id: UUID
    exercise_code: MetricCode
    analysis_config: AnalysisConfig
    frames: Annotated[list[PoseFrame], Field(min_length=1, max_length=MAX_FRAMES_PER_REQUEST)] | None = None
    series_ref: SeriesReference | None = None

    @model_validator(mode="after")
    def _source(self) -> Self:
        if (self.frames is None) == (self.series_ref is None):
            raise ValueError("exactly one of frames or seriesRef is required")
        if self.frames is not None:
            _check_frame_sequence(self.frames, self.session_id)
        return self


class RepetitionResult(ContractModel):
    repetition_index: NonNegativeInt
    start_offset_ms: OffsetMs
    end_offset_ms: OffsetMs
    observed_min_angle: Annotated[float, Field(ge=0, le=180)] | None = None
    observed_max_angle: Annotated[float, Field(ge=0, le=180)] | None = None
    similarity_score: Probability | None = None
    confidence: Probability | None = None
    quality_status: RepetitionQuality

    @model_validator(mode="after")
    def _ranges(self) -> Self:
        if self.end_offset_ms < self.start_offset_ms:
            raise ValueError("endOffsetMs must be >= startOffsetMs")
        if (
            self.observed_min_angle is not None
            and self.observed_max_angle is not None
            and self.observed_min_angle > self.observed_max_angle
        ):
            raise ValueError("observedMinAngle must be <= observedMaxAngle")
        return self


class MotionAnalysisResult(ContractModel):
    session_id: UUID
    detected_repetitions: NonNegativeInt | None
    duration_ms: NonNegativeInt
    valid_frame_count: NonNegativeInt
    metrics: list[MetricResult]
    repetitions: list[RepetitionResult]
    model_version: ModelVersionString | None
    algorithm_version: VersionString
    warnings: list[str] = []

    @model_validator(mode="after")
    def _consistency(self) -> Self:
        _unique_metrics(self.metrics)
        indices = [r.repetition_index for r in self.repetitions]
        if len(indices) != len(set(indices)):
            raise ValueError("repetitionIndex must be unique")
        return self


# ═════════════════════════════════════════════════════════════════════════════
# Gait — 거리·속도·진단 필드 없음
# ═════════════════════════════════════════════════════════════════════════════


class GaitAnalysisResult(ContractModel):
    assessment_id: UUID
    status: Literal["COMPLETED", "FAILED"]
    assessed_step_count: NonNegativeInt | None
    cadence_estimate: Annotated[float, Field(ge=0, le=400)] | None
    average_cycle_duration_ms: NonNegativeInt | None
    left_cycle_duration_ms: NonNegativeInt | None
    right_cycle_duration_ms: NonNegativeInt | None
    temporal_asymmetry: Annotated[float, Field(ge=0)] | None
    observed_knee_angle_range: Annotated[float, Field(ge=0, le=180)] | None
    quality_score: Probability | None
    valid_frame_count: NonNegativeInt
    model_version: ModelVersionString | None
    algorithm_version: VersionString
    warnings: list[str] = []


# ═════════════════════════════════════════════════════════════════════════════
# Speech
# ═════════════════════════════════════════════════════════════════════════════


class TranscriptSegmentResult(ContractModel):
    segment_index: NonNegativeInt
    start_offset_ms: OffsetMs
    end_offset_ms: OffsetMs
    text: Annotated[str, Field(max_length=5000)]
    # 화자 분리를 지원하지 않으면 null — 환자/치료사로 단정하지 않는다
    speaker_label: Annotated[str, Field(max_length=40)] | None = None
    # STT가 직접 제공하지 않는 신뢰도는 만들지 않는다(null)
    confidence: Probability | None = None

    @model_validator(mode="after")
    def _offsets(self) -> Self:
        if self.end_offset_ms < self.start_offset_ms:
            raise ValueError("endOffsetMs must be >= startOffsetMs")
        return self


class SpeechTranscriptionResult(ContractModel):
    consultation_id: UUID
    language: Annotated[str, Field(pattern=r"^[a-z]{2}(-[A-Z]{2})?$")]
    transcript_text: str
    segments: list[TranscriptSegmentResult]
    model_version: ModelVersionString
    processing_time_ms: NonNegativeInt
    warnings: list[str] = []

    @model_validator(mode="after")
    def _segments(self) -> Self:
        indices = [s.segment_index for s in self.segments]
        if indices != sorted(set(indices)):
            raise ValueError("segmentIndex must be unique and ascending")
        return self


# ═════════════════════════════════════════════════════════════════════════════
# Therapy Note (LLM SOAP 초안)
# ═════════════════════════════════════════════════════════════════════════════


class EvidenceReference(ContractModel):
    segment_id: UUID
    start_offset_ms: OffsetMs | None = None
    end_offset_ms: OffsetMs | None = None


class SoapItem(ContractModel):
    text: Annotated[str, Field(min_length=1, max_length=2000)]
    evidence_segment_ids: Annotated[list[UUID], Field(min_length=1)]
    source: Literal["TRANSCRIPT", "MEASUREMENT"] = "TRANSCRIPT"


class SoapSection(ContractModel):
    items: Annotated[list[SoapItem], Field(min_length=1)]


class TherapyNoteResult(ContractModel):
    """SOAP 초안. 원문에 없는 섹션은 null. 의료 기록 초안이므로 reviewRequired는 항상 true."""

    consultation_id: UUID
    subjective: SoapSection | None
    objective: SoapSection | None
    assessment: SoapSection | None
    plan: SoapSection | None
    evidence_references: list[EvidenceReference]
    prompt_version: VersionString
    model_version: ModelVersionString
    review_required: Literal[True]

    @model_validator(mode="after")
    def _evidence(self) -> Self:
        known = {e.segment_id for e in self.evidence_references}
        for section in (self.subjective, self.objective, self.assessment, self.plan):
            if section is None:
                continue
            for item in section.items:
                missing = set(item.evidence_segment_ids) - known
                if missing:
                    raise ValueError("every evidenceSegmentId must appear in evidenceReferences")
        return self


CONTRACT_MODELS: dict[str, type[ContractModel]] = {
    "PoseFrame": PoseFrame,
    "PostureAnalysisRequest": PostureAnalysisRequest,
    "PostureAnalysisResult": PostureAnalysisResult,
    "MotionAnalysisRequest": MotionAnalysisRequest,
    "MotionAnalysisResult": MotionAnalysisResult,
    "GaitAnalysisResult": GaitAnalysisResult,
    "SpeechTranscriptionResult": SpeechTranscriptionResult,
    "TherapyNoteResult": TherapyNoteResult,
}
