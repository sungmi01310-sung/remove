"""STEP 10 운동 동작 분석 계약(MOTION_ANALYSIS — exercise-motion-analysis 엔진).

- 입력은 NestJS Worker가 DB에서 결정한다: 좌표 chunk 참조(서버 발급 키·크기·SHA-256), 촬영 메타데이터,
  운동 분석 정의 스냅샷(불변 버전 + 해시), 선택적 Reference 스냅샷. 클라이언트가 환자·기관·모델 출처를 정하지 않는다.
- 결과의 inputSource는 원본 좌표 출처(브라우저 추론이면 CLIENT_MODEL)를 유지한다.
  분석 주체는 analysisSource=SERVER_GEOMETRY.
- 측정 불가 = null + 사유. 0~100 점수·정상 판정·진단·처방 필드는 없다.
- 실행마다 달라지는 값(processingTimeMs, stageTimingsMs)은 재현성 비교 대상에서 제외한다.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import Field

from app.schemas.contracts import ContractModel
from app.schemas.posture import (
    Code,
    FacingDirectionLiteral,
    LandmarkSourceLiteral,
    PoseChunkRef,
    PoseModelInfo,
    Sha256,
    Version,
)

ExerciseTypeLiteral = Literal["ELBOW_FLEXION_EXTENSION", "KNEE_FLEXION_EXTENSION", "LATERAL_ARM_RAISE"]
AnalyzedBodySide = Literal["LEFT", "RIGHT"]
ExerciseCaptureView = Literal["FRONT", "LEFT_SIDE", "RIGHT_SIDE", "UNKNOWN"]
ExerciseQualityStatus = Literal["VALID", "LIMITED", "INSUFFICIENT_DATA", "UNSUPPORTED_PROTOCOL", "NOT_ANALYZABLE"]
RepetitionStatus = Literal["COMPLETED", "PARTIAL", "INTERRUPTED", "REJECTED_BY_ANALYSIS_RULE"]
ReferenceSource = Literal["SYNTHETIC_REFERENCE", "CONSENTED_DEMO_REFERENCE", "THERAPIST_APPROVED_REFERENCE"]
ComparisonStatusLiteral = Literal["COMPARED", "COMPARISON_NOT_AVAILABLE", "REFERENCE_INCOMPATIBLE"]
ThresholdSourceLiteral = Literal["DEMO_ENGINEERING_CONFIG", "THERAPIST_DEFINED_CONFIG"]
Num = float | None


class ExerciseDefinitionSnapshot(ContractModel):
    definition_id: UUID
    definition_version: Version
    configuration_hash: Sha256
    exercise_version_id: UUID
    exercise_version: Annotated[int, Field(ge=1, le=100_000)]
    # 정의 원문(registry.definition_from_snapshot이 구조·관계를 검증, 해시 재계산으로 변조 확인)
    config: dict[str, Any]


class ReferenceMotionSnapshot(ContractModel):
    reference_id: UUID
    reference_version: Annotated[int, Field(ge=1, le=100_000)]
    exercise_type: ExerciseTypeLiteral
    exercise_definition_version: Version
    exercise_version_id: UUID | None
    body_side: AnalyzedBodySide
    capture_view: ExerciseCaptureView
    coordinate_system: Literal["IMAGE_CARTESIAN_PX"]
    angle_convention: Literal["FLEXION_PROXY_180_MINUS_INTERIOR", "INTERIOR_ANGLE"]
    angle_metric: Code
    sampling_interval_ms: Annotated[float, Field(gt=0, le=1000)]
    samples: Annotated[list[Annotated[float, Field(ge=0, le=180)]], Field(min_length=2, max_length=2000)]
    smoothing_config: dict[str, Any]
    algorithm_version: Version
    source: ReferenceSource
    checksum: Sha256
    approval_status: Literal["APPROVED", "TECHNICAL_DEMO_ONLY", "PENDING", "RETIRED"]


class ExerciseMotionAnalysisInput(ContractModel):
    motion_session_id: UUID
    exercise_type: ExerciseTypeLiteral
    analyzed_body_side: AnalyzedBodySide
    capture_view: ExerciseCaptureView
    facing_direction: FacingDirectionLiteral
    camera_mirrored: bool | None
    capture_protocol_version: Version
    algorithm_version: Version
    landmark_source: LandmarkSourceLiteral
    coordinate_schema_version: Version
    pose_model: PoseModelInfo
    definition: ExerciseDefinitionSnapshot
    reference: ReferenceMotionSnapshot | None
    chunks: Annotated[list[PoseChunkRef], Field(min_length=1, max_length=1000)]


class InputModelProvenance(ContractModel):
    pose_model_name: str
    pose_model_variant: Literal["LITE", "FULL", "HEAVY"]
    pose_model_version: Version
    pose_model_checksum: Sha256
    sdk_version: Version
    coordinate_schema_version: Version


class CaptureProtocolSummary(ContractModel):
    capture_view: ExerciseCaptureView
    facing_direction: FacingDirectionLiteral
    camera_mirrored: bool | None
    capture_protocol_version: Version
    supported: bool
    flags: list[Code]
    shoulder_trunk_ratio: Num
    selected_side_visibility_median: Num
    opposite_side_visibility_median: Num
    subject_jump_count: Annotated[int, Field(ge=0)]


class ObservationSummary(ContractModel):
    total_frames: Annotated[int, Field(ge=0)]
    timestamp_valid_frames: Annotated[int, Field(ge=0)]
    duplicate_timestamp_frames: Annotated[int, Field(ge=0)]
    reversed_timestamp_frames: Annotated[int, Field(ge=0)]
    non_finite_timestamp_frames: Annotated[int, Field(ge=0)]
    valid_angle_frames: Annotated[int, Field(ge=0)]
    interpolated_frames: Annotated[int, Field(ge=0)]
    invalid_reasons: dict[str, Annotated[int, Field(ge=0)]]
    observation_coverage: Num
    recording_duration_ms: Num
    analyzed_duration_ms: Num
    median_interval_ms: Num
    max_interval_ms: Num
    observed_fps: Num
    segment_count: Annotated[int, Field(ge=0)]
    analyzable_segment_count: Annotated[int, Field(ge=0)]
    segment_breaks: dict[str, Annotated[int, Field(ge=0)]]


class AngleMetricInfo(ContractModel):
    metric_code: Code
    role: Literal["PRIMARY", "SUPPORTING"]
    unit: Literal["DEGREE"]
    joint: Literal["ELBOW", "KNEE", "SHOULDER"]
    body_side: AnalyzedBodySide
    coordinate_system: Literal["IMAGE_CARTESIAN_PX"]
    measurement_kind: Literal["PROJECTED_2D_ANGLE"]
    angle_convention: Literal["FLEXION_PROXY_180_MINUS_INTERIOR", "INTERIOR_ANGLE"]
    landmark_indices: Annotated[list[Annotated[int, Field(ge=0, le=32)]], Field(min_length=3, max_length=3)]
    landmark_names: Annotated[list[str], Field(min_length=3, max_length=3)]
    measurement_limitations: list[Code]
    algorithm_version: Version


class JointAngleSummary(ContractModel):
    primary_metric: Code
    metrics: list[AngleMetricInfo]
    smoothing_method: Literal["SAVITZKY_GOLAY", "MEDIAN", "EMA", "NONE"]
    smoothing_methods_used: dict[str, Annotated[int, Field(ge=0)]]
    motion_direction: Literal["INCREASING", "DECREASING"]


class MovementRange(ContractModel):
    metric_code: Code
    basis: Literal["SMOOTHED", "RAW_OBSERVED"]
    valid_sample_count: Annotated[int, Field(ge=0)]
    observed_duration_ms: Num
    minimum_angle: Num
    maximum_angle: Num
    observed_angle_range: Num
    median_angle: Num
    percentile05: Num
    percentile95: Num
    robust_angle_range: Num
    unavailable_reason: Code | None


class MovementRangeSummary(ContractModel):
    smoothed: MovementRange
    raw: MovementRange


class VelocityStats(ContractModel):
    sample_count: Annotated[int, Field(ge=0)]
    mean_signed_angular_velocity: Num
    mean_absolute_angular_velocity: Num
    median_absolute_angular_velocity: Num
    peak_absolute_angular_velocity: Num
    peak_positive_angular_velocity: Num
    peak_negative_angular_velocity: Num


class AngularVelocitySummary(ContractModel):
    unit: Literal["DEGREE_PER_SECOND"]
    smoothed: VelocityStats
    raw: VelocityStats


class RepetitionSummary(ContractModel):
    count_status: Literal["DETERMINED", "NOT_DETERMINABLE"]
    repetition_count: Annotated[int, Field(ge=0)] | None
    completed: Annotated[int, Field(ge=0)]
    partial: Annotated[int, Field(ge=0)]
    interrupted: Annotated[int, Field(ge=0)]
    rejected: Annotated[int, Field(ge=0)]
    not_determinable_reason: Code | None


class ExerciseRepetitionResult(ContractModel):
    repetition_index: Annotated[int, Field(ge=1)]
    counted_number: Annotated[int, Field(ge=1)] | None
    status: RepetitionStatus
    segment_id: Annotated[int, Field(ge=0)]
    started_at_ms: float
    peak_at_ms: float
    ended_at_ms: float
    duration_ms: Annotated[float, Field(ge=0)]
    ascent_duration_ms: Annotated[float, Field(ge=0)]
    descent_duration_ms: Annotated[float, Field(ge=0)]
    peak_hold_duration_ms: Num
    minimum_angle: Num
    maximum_angle: Num
    observed_angle_range: Num
    raw_observed_minimum_angle: Num
    raw_observed_maximum_angle: Num
    mean_absolute_angular_velocity: Num
    peak_angular_velocity: Num
    ascent_mean_angular_velocity: Num
    descent_mean_angular_velocity: Num
    observation_coverage: Num
    frame_count: Annotated[int, Field(ge=1)]
    missing_frame_count: Annotated[int, Field(ge=0)]
    quality_flags: list[Code]


class ReferenceInfo(ContractModel):
    reference_id: UUID
    reference_version: int
    source: ReferenceSource
    checksum: Sha256
    approval_status: str
    capture_view: ExerciseCaptureView
    body_side: AnalyzedBodySide
    angle_metric: Code


class RepetitionComparison(ContractModel):
    repetition_index: int
    status: Literal["COMPARED", "COMPARISON_NOT_AVAILABLE"]
    reason: Code | None
    raw_distance: Num
    normalized_distance: Num
    path_length: int | None
    observed_sequence_length: int
    reference_sequence_length: int
    observed_duration_ms: float
    duration_difference_ms: float
    range_difference: Num


class DtwAlignment(ContractModel):
    repetition_index: int
    reference_samples: list[float]
    observed_samples: list[float]
    path: list[Annotated[list[int], Field(min_length=2, max_length=2)]]
    sample_interval_ms: float


class ReferenceComparison(ContractModel):
    status: ComparisonStatusLiteral
    reasons: list[Code]
    reference: ReferenceInfo | None
    feature_scale_deg: float
    warp_window_ratio: float
    max_sequence_length: int
    median_normalized_distance: Num
    min_normalized_distance: Num
    max_normalized_distance: Num
    compared_repetition_count: Annotated[int, Field(ge=0)]
    reference_duration_ms: Num
    reference_angle_range: Num
    repetitions: list[RepetitionComparison]
    alignment: DtwAlignment | None


class TimeSeriesSegment(ContractModel):
    segment_id: int
    started_by: Code
    start_ms: float
    end_ms: float
    frame_count: int
    interpolated_frames: int
    analyzable: bool
    smoothing_method: str
    fallback_reason: Code | None
    flags: list[Code]


class StateTransitionLog(ContractModel):
    t_ms: float
    segment_id: int
    from_state: Code
    to_state: Code
    reason: Code


class ExerciseTimeSeries(ContractModel):
    """프레임별 시계열(열 배열). Worker가 RustFS 아티팩트로 저장하고 DB에는 참조만 남긴다."""

    frame_index: list[int]
    timestamp_ms: list[float | None]
    segment_id: list[int | None]
    raw_angle: list[float | None]
    interpolated_angle: list[float | None]
    smoothed_angle: list[float | None]
    angular_velocity: list[float | None]
    raw_angular_velocity: list[float | None]
    valid: list[bool]
    interpolated: list[bool]
    invalid_reason: list[str | None]
    segments: list[TimeSeriesSegment]
    state_transitions: list[StateTransitionLog]
    state_transitions_truncated: bool


class ExerciseMotionAnalysisOutput(ContractModel):
    schema_version: Literal["1.0"]
    algorithm_version: Version
    engine_type: Literal["GEOMETRY_ALGORITHM"]
    engine_name: Literal["exercise-motion-analysis"]
    motion_session_id: UUID
    exercise_type: ExerciseTypeLiteral
    exercise_version_id: UUID
    exercise_version: int
    definition_id: UUID
    definition_version: Version
    definition_hash: Sha256
    threshold_source: ThresholdSourceLiteral
    definition_snapshot: dict[str, Any]
    input_artifact_hash: Sha256
    input_source: LandmarkSourceLiteral
    analysis_source: Literal["SERVER_GEOMETRY"]
    input_model_provenance: InputModelProvenance
    coordinate_system: Literal["IMAGE_CARTESIAN_PX"]
    measurement_kind: Literal["PROJECTED_2D_ANGLE"]
    capture_protocol: CaptureProtocolSummary
    analyzed_body_side: AnalyzedBodySide
    quality_status: ExerciseQualityStatus
    quality_flags: list[Code]
    observation_summary: ObservationSummary
    joint_angle_summary: JointAngleSummary
    movement_range_summary: MovementRangeSummary
    angular_velocity_summary: AngularVelocitySummary
    repetition_summary: RepetitionSummary
    repetitions: list[ExerciseRepetitionResult]
    tempo_summary: dict[str, Any]
    consistency_summary: dict[str, Any]
    reference_comparison: ReferenceComparison
    time_series: ExerciseTimeSeries
    limitations: list[Code]
    # ── 실행 메타데이터(재현성 비교 제외) ──
    processing_time_ms: Annotated[float, Field(ge=0)]
    stage_timings_ms: dict[str, Annotated[float, Field(ge=0)]]


EXERCISE_CONTRACT_MODELS: dict[str, type[ContractModel]] = {
    "ExerciseMotionAnalysisInput": ExerciseMotionAnalysisInput,
    "ExerciseMotionAnalysisOutput": ExerciseMotionAnalysisOutput,
}

# 재현성 비교에서 제외하는 실행 메타데이터 필드(camelCase)
NON_DETERMINISTIC_FIELDS = frozenset({"processingTimeMs", "stageTimingsMs"})
