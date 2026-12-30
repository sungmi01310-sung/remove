"""STEP 12 보행 분석 계약(GAIT_ANALYSIS — gait-analysis 엔진).

- 입력은 NestJS Worker가 DB에서 결정한다: 좌표 chunk 참조(서버 발급 키·크기·SHA-256)와 MotionSession의 촬영 프로토콜
  (captureView·walkingDirection·walkingMode·cameraMirrored), 좌표를 만든 Pose 모델 정보. 클라이언트가 정하지 않는다.
- 결과의 inputSource는 원본 좌표 출처(브라우저 추론이면 CLIENT_MODEL)를 유지한다. 분석 주체는 SERVER_GEOMETRY.
- 이벤트는 INITIAL_CONTACT_PROXY·FOOT_OFF_PROXY(영상 좌표 추정값). 거리 단위는 PIXEL·BODY_SCALE_RATIO만.
- 측정 불가 = null + 사유. 점수·정상 판정·진단·처방 필드는 없다.
- 실행마다 달라지는 값(processingTimeMs, stageTimingsMs)은 재현성 비교에서 제외한다.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import Field

from app.schemas.contracts import ContractModel
from app.schemas.posture import Code, LandmarkSourceLiteral, PoseChunkRef, PoseModelInfo, Sha256, Version

GaitCaptureView = Literal["FRONT", "BACK", "LEFT_SIDE", "RIGHT_SIDE", "UNKNOWN"]
WalkingDirectionLiteral = Literal[
    "IMAGE_LEFT_TO_RIGHT", "IMAGE_RIGHT_TO_LEFT", "TOWARDS_CAMERA", "AWAY_FROM_CAMERA", "UNKNOWN"
]
WalkingModeLiteral = Literal["OVERGROUND", "TREADMILL", "UNKNOWN"]
GaitQualityStatus = Literal["VALID", "LIMITED", "INSUFFICIENT_DATA", "UNSUPPORTED_PROTOCOL", "NOT_ANALYZABLE"]
GaitSide = Literal["LEFT", "RIGHT"]
GaitEventType = Literal["INITIAL_CONTACT_PROXY", "FOOT_OFF_PROXY"]
DirectionStatusLiteral = Literal[
    "DIRECTION_CONFIRMED", "DIRECTION_UNCERTAIN", "DIRECTION_MISMATCH", "TURN_DETECTED", "STATIONARY"
]
WalkingSegmentLabel = Literal[
    "PREPARATION",
    "WALKING_CANDIDATE",
    "VALID_WALKING_SEGMENT",
    "STOPPED",
    "TURNING",
    "LOST_TRACKING",
    "INSUFFICIENT_DATA",
]
CycleStatusLiteral = Literal["COMPLETE", "PARTIAL", "INTERRUPTED", "LIMITED"]
NonNeg = Annotated[int, Field(ge=0)]
Num = float | None


class GaitAnalysisInput(ContractModel):
    motion_session_id: UUID
    capture_view: GaitCaptureView
    walking_direction: WalkingDirectionLiteral
    walking_mode: WalkingModeLiteral
    camera_mirrored: bool | None
    capture_protocol_version: Version
    algorithm_version: Version
    landmark_source: LandmarkSourceLiteral
    coordinate_schema_version: Version
    pose_model: PoseModelInfo
    chunks: Annotated[list[PoseChunkRef], Field(min_length=1, max_length=1000)]


class GaitPoseProvenance(ContractModel):
    pose_model_name: str | None
    pose_model_variant: Literal["LITE", "FULL", "HEAVY"] | None
    pose_model_version: Version | None
    pose_model_checksum: Sha256 | None
    sdk_version: Version | None
    coordinate_schema_version: Version


class GaitCaptureProtocol(ContractModel):
    capture_view: GaitCaptureView
    walking_direction: WalkingDirectionLiteral
    walking_mode: WalkingModeLiteral
    camera_mirrored: bool | None
    supported: bool
    flags: list[Code]
    supported_protocol: Literal["FIXED_CAMERA_SIDE_VIEW_STRAIGHT_OVERGROUND"]
    capture_protocol_version: Version


class GaitObservationSummary(ContractModel):
    total_frames: NonNeg
    timestamp_valid_frames: NonNeg
    duplicate_timestamp_frames: NonNeg
    reversed_timestamp_frames: NonNeg
    non_finite_timestamp_frames: NonNeg
    pose_detected_frames: NonNeg
    hip_center_valid_frames: NonNeg
    single_hip_fallback_frames: NonNeg
    heel_valid_frames: dict[GaitSide, NonNeg]
    toe_valid_frames: dict[GaitSide, NonNeg]
    lower_body_invalid_reasons: dict[str, NonNeg]
    recording_duration_ms: Num
    median_interval_ms: Num
    max_interval_ms: Num
    observed_fps: Num
    representative_torso_scale_px: Num
    torso_scale_relative_iqr: Num
    segment_count: NonNeg
    segment_breaks: dict[str, NonNeg]
    foot_observation_coverage_in_valid_walking: dict[GaitSide, Num]


class GaitWalkingSegment(ContractModel):
    segment_id: NonNeg
    label: WalkingSegmentLabel
    start_ms: float
    end_ms: float
    duration_ms: Annotated[float, Field(ge=0)]
    reason: Code | None
    evidence: str | None


class GaitDirectionSummary(ContractModel):
    status: DirectionStatusLiteral
    reason: Code | None
    selected_direction_sign: Literal[-1, 1] | None
    observed_direction_sign: Literal[-1, 1] | None
    robust_slope_body_scale_per_second: Num
    net_displacement_body_scale: Num
    direction_consistency: Num
    moving_window_count: NonNeg
    turn_count: NonNeg
    method: Literal["THEIL_SEN_HIP_CENTER_X"]
    flags: list[Code]


class GaitEvent(ContractModel):
    event_id: Annotated[str, Field(pattern=r"^[LR]-(IC|FO)-[0-9]{3,5}$")] | None
    event_type: GaitEventType
    body_side: GaitSide
    walking_segment_id: NonNeg | None
    timestamp_ms: float
    supporting_frame_indices: Annotated[list[NonNeg], Field(max_length=20)]
    candidate_peak_value: Num
    prominence: Num
    peak_width_ms: Num
    detection_method: Literal["D_FULL"]
    quality_status: Literal["ACCEPTED_PROXY", "REJECTED"]
    quality_flags: list[Code]
    accepted: bool
    rejection_reason: Code | None
    unit: Literal["BODY_SCALE_RATIO"]


class GaitEventSummary(ContractModel):
    detection_method: Literal["D_FULL"]
    candidate_count: NonNeg
    accepted_count: NonNeg
    rejected_count: NonNeg
    rejection_reasons: dict[str, NonNeg]
    sequence_mismatch_count: NonNeg
    by_side: dict[GaitSide, dict[str, NonNeg]]
    event_definition: dict[str, str]
    reference: str


class GaitStepSummary(ContractModel):
    observed_contact_count: NonNeg
    left_observed_contact_count: NonNeg
    right_observed_contact_count: NonNeg
    estimated_step_count: NonNeg | None
    incomplete_event_count: NonNeg
    rejected_event_count: NonNeg
    status: Literal["DETERMINED", "UNDETERMINED"]
    counting_rule: Literal["ONE_ACCEPTED_INITIAL_CONTACT_PROXY_PER_STEP_OBSERVED_ONLY"]


class GaitStepInterval(ContractModel):
    name: Literal["LEFT_STEP_TIME", "RIGHT_STEP_TIME"]
    side: GaitSide
    walking_segment_id: int
    start_event_id: str
    end_event_id: str
    start_ms: float
    end_ms: float
    duration_ms: Annotated[float, Field(ge=0)]
    valid: bool
    reason: Code | None


class GaitCadenceSummary(ContractModel):
    unit: Literal["STEPS_PER_MINUTE"]
    value: Annotated[float, Field(ge=0)] | None
    valid_step_interval_count: NonNeg
    total_valid_step_interval_duration_ms: Num
    mean_step_time_ms: Num
    minimum_required_intervals: NonNeg
    unavailable_reason: Code | None


class GaitCycle(ContractModel):
    cycle_id: Annotated[str, Field(pattern=r"^[LR]-C[0-9]{3,5}$")]
    body_side: GaitSide
    walking_segment_id: int
    start_contact_event_id: str | None
    end_contact_event_id: str | None
    foot_off_event_id: str | None
    start_time_ms: float
    end_time_ms: float
    duration_ms: Num
    cycle_status: CycleStatusLiteral
    stride_time_valid: bool
    stance_proxy_ms: Num
    swing_proxy_ms: Num
    stance_proxy_percent: Annotated[float, Field(ge=0, le=100)] | None
    swing_proxy_percent: Annotated[float, Field(ge=0, le=100)] | None
    quality_flags: list[Code]


class GaitStrideSummary(ContractModel):
    cycles: list[GaitCycle]
    by_side: dict[GaitSide, dict[str, Any]]


class GaitSymmetryComparison(ContractModel):
    metric: Code
    unit: Literal["MILLISECOND", "DEGREE", "SECOND"]
    aggregation: Literal["MEDIAN"]
    left: Num
    right: Num
    left_count: NonNeg
    right_count: NonNeg
    signed_difference: Num
    absolute_difference: Num
    symmetry_index_percent: Num
    absolute_symmetry_index_percent: Num
    status: Literal["COMPARED", "NOT_COMPARED"]
    reason: Code | None


class GaitMetric(ContractModel):
    code: Code
    value: float
    unit: Literal["count", "steps_per_min", "ms"]


class GaitAnalysisOutput(ContractModel):
    schema_version: Literal["1.0"]
    algorithm_version: Version
    algorithm_config_hash: Sha256
    engine_name: Literal["gait-analysis"]
    engine_type: Literal["GEOMETRY_ALGORITHM"]
    analysis_source: Literal["SERVER_GEOMETRY"]
    motion_session_id: UUID
    input_source: LandmarkSourceLiteral
    input_pose_model_provenance: GaitPoseProvenance
    input_artifact_hash: Sha256
    coordinate_system: Literal["IMAGE_CARTESIAN_PX"]
    capture_protocol: GaitCaptureProtocol
    calibration_status: Literal["UNCALIBRATED"]
    torso_scale_policy: Literal["SESSION_MEDIAN_TORSO_SCALE"]
    measurement_limitations: list[Code]
    metric_registry: list[dict[str, Any]]
    observation_summary: GaitObservationSummary
    quality_status: GaitQualityStatus
    quality_flags: list[Code]
    insufficient_reasons: list[Code]
    walking_segments: list[GaitWalkingSegment]
    direction_summary: GaitDirectionSummary | None
    periodicity_summary: list[dict[str, Any]]
    event_summary: GaitEventSummary
    events: Annotated[list[GaitEvent], Field(max_length=5000)]
    step_summary: GaitStepSummary
    step_intervals: list[GaitStepInterval]
    cadence_summary: GaitCadenceSummary
    stride_summary: GaitStrideSummary
    stance_swing_proxy_summary: dict[str, Any]
    joint_angle_summary: dict[str, Any]
    symmetry_summary: list[GaitSymmetryComparison]
    variability_summary: dict[str, Any]
    waveform_summary: dict[str, Any]
    displacement_summary: dict[str, Any] | None
    metrics: list[GaitMetric]
    state_transitions: list[dict[str, Any]]
    time_series: dict[str, Any] | None
    # ── 실행 메타데이터(재현성 비교 제외) ──
    processing_time_ms: Annotated[float, Field(ge=0)]
    stage_timings_ms: dict[str, Annotated[float, Field(ge=0)]]


GAIT_CONTRACT_MODELS: dict[str, type[ContractModel]] = {
    "GaitAnalysisInput": GaitAnalysisInput,
    "GaitAnalysisOutput": GaitAnalysisOutput,
}
