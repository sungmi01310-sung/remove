"""NestJS Worker ↔ FastAPI 내부 분석 실행 계약 (analysis schema version 1.0).

- Worker는 식별자·합성 입력·Object Storage 참조만 전달한다. 환자 이름·이메일·비밀번호·JWT·
  Refresh Token·상담 원문·영상/음성 원본은 이 계약에 존재하지 않는다(extra="forbid").
- 결과의 engine.modelName/modelVersion은 실제 학습 모델을 실행한 경우에만 값이 있다.
- 임의 신뢰도(confidence) 필드는 계약에 없다.
- JSON Schema는 scripts/export_contract_schema.py 로 내보내며 TS 계약 테스트가 검증한다.
"""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field

from app.schemas.agent import AGENT_CONTRACT_MODELS
from app.schemas.contracts import ContractModel
from app.schemas.exercise_classification import (
    ClassificationModelsResponse,
    ExerciseClassificationInput,
    ExerciseClassificationOutput,
)
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput, ExerciseMotionAnalysisOutput
from app.schemas.gait import GaitAnalysisInput, GaitAnalysisOutput
from app.schemas.knowledge import KNOWLEDGE_CONTRACT_MODELS
from app.schemas.posture import PostureAnalysisInput, PostureAnalysisOutput
from app.schemas.therapy_note import NoteGenerationInput, TherapyNoteGenerationOutput
from app.schemas.transcription import SpeechTranscriptionOutput, TranscriptionInput

ANALYSIS_SCHEMA_VERSION = "1.0"

AnalysisType = Literal[
    "PIPELINE_CHECK",
    "POSTURE_ANALYSIS",
    "MOTION_ANALYSIS",
    "GAIT_ANALYSIS",
    "TRANSCRIPTION",
    "NOTE_GENERATION",
    "KNOWLEDGE_INDEXING",
    "REPORT_GENERATION",
    "POSE_ESTIMATION",
    "EXERCISE_CLASSIFICATION",
    "KNOWLEDGE_EMBEDDING_REBUILD",
    "KNOWLEDGE_ANSWER_GENERATION",
    "AGENT_WORKFLOW_RUN",
    "AGENT_WORKFLOW_RESUME",
]
EngineKindLiteral = Literal["NUMERIC_CHECK", "AI_MODEL", "GEOMETRY_ALGORITHM", "LLM"]
ResultSourceLiteral = Literal["SYNTHETIC_TEST", "PATIENT_DATA"]
DeviceLiteral = Literal["cpu", "cuda", "mps"]
PipelineMetricUnit = Literal["deg", "count", "normalized_coordinate", "bytes", "ms"]
SimulationMode = Literal["NONE", "DELAY", "TRANSIENT_ERROR", "PERMANENT_ERROR"]

Coordinate = Annotated[float, Field(ge=-10.0, le=10.0)]
Sha256Hex = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Code = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")]
SafeRequestId = Annotated[str, Field(pattern=r"^[A-Za-z0-9._:-]{8,128}$")]
# organizations/{orgId}/files/{fileId} — NestJS가 발급한 최종 키 형식만 허용한다.
StorageKey = Annotated[str, Field(pattern=r"^organizations/[0-9a-f-]{36}/files/[0-9a-f-]{36}$", max_length=200)]
BucketName = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")]


class PipelineCheckInput(ContractModel):
    """합성 좌표(정규화 이미지 좌표계). 실제 환자 Pose 데이터가 아니다."""

    points: list[Annotated[list[Coordinate], Field(min_length=2, max_length=3)]] = Field(
        default_factory=list, max_length=64
    )


class InputFileRef(ContractModel):
    bucket: BucketName
    key: StorageKey
    size_bytes: Annotated[int, Field(ge=1)]
    sha256: Sha256Hex
    mime_type: Annotated[str, Field(min_length=3, max_length=127)]


class ExecutionOptions(ContractModel):
    """개발·테스트 전용 장애 시뮬레이션. production에서는 NONE 외 값을 거부한다."""

    simulation: SimulationMode = "NONE"
    delay_ms: Annotated[int, Field(ge=0, le=120_000)] = 0


class AnalysisExecuteRequest(ContractModel):
    schema_version: Literal["1.0"]
    request_id: SafeRequestId | None = None
    job_id: UUID
    attempt_id: UUID
    attempt_number: Annotated[int, Field(ge=1, le=20)]
    organization_id: UUID
    analysis_type: AnalysisType
    input: PipelineCheckInput | None = None
    input_file: InputFileRef | None = None
    options: ExecutionOptions | None = None
    # POSTURE_ANALYSIS 전용(STEP 09): 저장된 좌표 chunk 참조 + 촬영 메타데이터
    posture_input: PostureAnalysisInput | None = None
    # MOTION_ANALYSIS 전용(STEP 10): 좌표 chunk 참조 + 운동·측면·촬영 방향 + 분석 정의/Reference 스냅샷
    exercise_input: ExerciseMotionAnalysisInput | None = None
    # EXERCISE_CLASSIFICATION 전용(STEP 11): 좌표 chunk 참조 + 작업 생성 시 고정한 모델 ID·패키지 체크섬
    classification_input: ExerciseClassificationInput | None = None
    # GAIT_ANALYSIS 전용(STEP 12): 좌표 chunk 참조 + 보행 촬영 프로토콜(captureView·walkingDirection·walkingMode)
    gait_input: GaitAnalysisInput | None = None
    # TRANSCRIPTION 전용(STEP 14): 상담·녹음 ID + 작업 생성 시 고정한 모델 ID·Revision. 음성은 input_file로 참조
    transcription_input: TranscriptionInput | None = None
    # NOTE_GENERATION 전용(STEP 15): 확정 전사본 세그먼트(최소 정보) + 고정한 모델 ID·Prompt 버전·입력 해시
    note_generation_input: NoteGenerationInput | None = None


class AnalysisMetric(ContractModel):
    code: Code
    value: float
    unit: PipelineMetricUnit


class EngineDescriptor(ContractModel):
    name: Annotated[str, Field(min_length=1, max_length=80)]
    version: Annotated[str, Field(min_length=1, max_length=40)]
    kind: EngineKindLiteral
    model_name: str | None
    model_version: str | None
    device: DeviceLiteral


class ExecutionInfo(ContractModel):
    duration_ms: Annotated[float, Field(ge=0)]
    started_at: str
    finished_at: str


Score = Annotated[float, Field(ge=0.0, le=1.0)]
# [x, y, z, visibility, presence] — visibility/presence는 모델이 제공하지 않으면 null
PoseLandmarkTuple = tuple[Coordinate, Coordinate, Coordinate, Score | None, Score | None]
PoseModelVariantLiteral = Literal["LITE", "FULL", "HEAVY"]
PoseQualityFlagLiteral = Literal[
    "NO_POSE",
    "LOW_VISIBILITY",
    "MISSING_LANDMARKS",
    "OUT_OF_FRAME",
    "PARTIAL_BODY",
    "MULTIPLE_POSES_DETECTED",
    "INVALID_COORDINATES",
    "FRAME_GAP",
    "STALE_RESULT",
]


class PoseEstimationOutput(ContractModel):
    """서버 MediaPipe Pose Landmarker(IMAGE 모드)가 실제로 계산한 좌표.

    미검출이면 좌표는 null(이전 값으로 채우지 않음).
    """

    inference_source: Literal["SERVER_MODEL"] = "SERVER_MODEL"
    model_name: Annotated[str, Field(min_length=1, max_length=80)]
    model_variant: PoseModelVariantLiteral
    model_file_version: Annotated[str, Field(min_length=1, max_length=40)]
    model_checksum: Sha256Hex
    sdk_version: Annotated[str, Field(min_length=1, max_length=40)]
    frame_width: Annotated[int, Field(ge=1, le=16384)]
    frame_height: Annotated[int, Field(ge=1, le=16384)]
    detected_pose_count: Annotated[int, Field(ge=0, le=1)]
    normalized: Annotated[list[PoseLandmarkTuple], Field(min_length=33, max_length=33)] | None
    world: Annotated[list[PoseLandmarkTuple], Field(min_length=33, max_length=33)] | None
    quality_flags: list[PoseQualityFlagLiteral]
    inference_duration_ms: Annotated[float, Field(ge=0)]


class AnalysisExecuteResponse(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    request_id: SafeRequestId | None
    job_id: UUID
    attempt_id: UUID
    analysis_type: AnalysisType
    status: Literal["COMPLETED"] = "COMPLETED"
    source: ResultSourceLiteral
    engine: EngineDescriptor
    metrics: list[AnalysisMetric]
    quality_flags: list[Code]
    warnings: list[Code]
    execution: ExecutionInfo
    # POSE_ESTIMATION 전용(그 외 유형은 null)
    pose: PoseEstimationOutput | None = None
    # POSTURE_ANALYSIS 전용(STEP 09)
    posture: PostureAnalysisOutput | None = None
    # MOTION_ANALYSIS 전용(STEP 10)
    exercise_motion: ExerciseMotionAnalysisOutput | None = None
    # EXERCISE_CLASSIFICATION 전용(STEP 11)
    exercise_classification: ExerciseClassificationOutput | None = None
    # GAIT_ANALYSIS 전용(STEP 12)
    gait: GaitAnalysisOutput | None = None
    # TRANSCRIPTION 전용(STEP 14)
    transcription: SpeechTranscriptionOutput | None = None
    # NOTE_GENERATION 전용(STEP 15)
    therapy_note: TherapyNoteGenerationOutput | None = None


class Capability(ContractModel):
    type: AnalysisType
    available: bool
    unavailable_reason: str | None
    engine_name: str | None
    engine_version: str | None
    engine_kind: EngineKindLiteral | None
    requires_storage: bool


class CapabilitiesResponse(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    service: str
    version: str
    device: DeviceLiteral
    max_concurrent_executions: int
    capabilities: list[Capability]


# 최상위 계약 모델 (JSON Schema 내보내기·TS 키 동기화 검사 대상)
INTERNAL_CONTRACT_MODELS: dict[str, type[ContractModel]] = {
    "AnalysisExecuteRequest": AnalysisExecuteRequest,
    "AnalysisExecuteResponse": AnalysisExecuteResponse,
    "CapabilitiesResponse": CapabilitiesResponse,
    "PoseEstimationOutput": PoseEstimationOutput,
    "PostureAnalysisInput": PostureAnalysisInput,
    "PostureAnalysisOutput": PostureAnalysisOutput,
    "ExerciseMotionAnalysisInput": ExerciseMotionAnalysisInput,
    "ExerciseMotionAnalysisOutput": ExerciseMotionAnalysisOutput,
    "ExerciseClassificationInput": ExerciseClassificationInput,
    "ExerciseClassificationOutput": ExerciseClassificationOutput,
    "ClassificationModelsResponse": ClassificationModelsResponse,
    "GaitAnalysisInput": GaitAnalysisInput,
    "GaitAnalysisOutput": GaitAnalysisOutput,
    "TranscriptionInput": TranscriptionInput,
    "SpeechTranscriptionOutput": SpeechTranscriptionOutput,
    "NoteGenerationInput": NoteGenerationInput,
    "TherapyNoteGenerationOutput": TherapyNoteGenerationOutput,
    **KNOWLEDGE_CONTRACT_MODELS,
    **AGENT_CONTRACT_MODELS,
}
