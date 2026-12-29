"""STEP 09 자세 분석 계약(POSTURE_ANALYSIS).

- 입력은 NestJS Worker가 만든다: 저장된 좌표 chunk의 Object Storage 키·크기·SHA-256(서버가 확정한 값)과 촬영 메타데이터.
  프런트엔드가 임의 경로·URL·측정값을 지정하는 경로가 없다.
- 결과의 provenance.landmark_source는 원본 좌표 출처(브라우저 추론이면 CLIENT_MODEL)를 유지하고,
  analysis_source(SERVER_GEOMETRY)로 서버 기하 계산을 따로 표시한다.
- 측정 불가는 value=null + quality_status=UNAVAILABLE(0으로 표현하지 않음). 점수·정상 범위·진단 필드는 없다.
"""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field

from app.schemas.contracts import ContractModel

PostureCaptureView = Literal["FRONT", "LEFT_SIDE", "RIGHT_SIDE", "UNKNOWN"]
FacingDirectionLiteral = Literal["IMAGE_LEFT", "IMAGE_RIGHT", "UNKNOWN"]
LandmarkSourceLiteral = Literal["CLIENT_MODEL", "SERVER_MODEL", "SYNTHETIC_TEST"]
PostureMetricUnit = Literal["deg", "ratio"]
MetricQualityStatus = Literal["AVAILABLE", "LIMITED", "UNAVAILABLE"]
SessionQualityStatus = Literal["SUFFICIENT_DATA", "PARTIAL_DATA", "INSUFFICIENT_DATA"]

Sha256 = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Code = Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{1,63}$")]
Version = Annotated[str, Field(min_length=1, max_length=40)]
# organizations/{org}/motion-sessions/{session}/chunks/{seq6}-{batchId}-{hash12}.json.gz — NestJS가 발급한 형식만
PoseChunkKey = Annotated[
    str,
    Field(
        pattern=r"^organizations/[0-9a-f-]{36}/motion-sessions/[0-9a-f-]{36}/chunks/[0-9]{6}-[0-9a-f-]{36}-[0-9a-f]{12}\.json\.gz$",
        max_length=200,
    ),
]
BucketName = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")]


class PoseChunkRef(ContractModel):
    bucket: BucketName
    key: PoseChunkKey
    size_bytes: Annotated[int, Field(ge=1, le=16 * 1024 * 1024)]
    sha256: Sha256
    sequence_number: Annotated[int, Field(ge=1, le=1_000_000)]


class PoseModelInfo(ContractModel):
    name: Annotated[str, Field(min_length=1, max_length=80)]
    variant: Literal["LITE", "FULL", "HEAVY"]
    version: Version
    checksum: Sha256
    sdk_version: Version


class PostureAnalysisInput(ContractModel):
    motion_session_id: UUID
    capture_view: PostureCaptureView
    facing_direction: FacingDirectionLiteral
    camera_mirrored: bool | None
    capture_protocol_version: Version
    algorithm_version: Version
    landmark_source: LandmarkSourceLiteral
    coordinate_schema_version: Version
    pose_model: PoseModelInfo
    chunks: Annotated[list[PoseChunkRef], Field(min_length=1, max_length=1000)]


class PostureProvenance(ContractModel):
    landmark_source: LandmarkSourceLiteral
    analysis_source: Literal["SERVER_GEOMETRY"]
    pose_model_name: str
    pose_model_variant: Literal["LITE", "FULL", "HEAVY"]
    pose_model_version: Version
    pose_model_checksum: Sha256
    coordinate_schema_version: Version


class PostureQuality(ContractModel):
    status: SessionQualityStatus
    total_frames: Annotated[int, Field(ge=0)]
    usable_timestamp_frames: Annotated[int, Field(ge=0)]
    analysis_window_frames: Annotated[int, Field(ge=0)]
    detected_frames_in_window: Annotated[int, Field(ge=0)]
    frames_with_any_valid_metric: Annotated[int, Field(ge=0)]
    duplicate_timestamp_frames: Annotated[int, Field(ge=0)]
    gap_count: Annotated[int, Field(ge=0)]
    max_interval_ms: float | None
    median_interval_ms: float | None
    observed_fps: float | None
    recording_duration_ms: float | None
    analysis_window_start_ms: float | None
    analysis_window_end_ms: float | None
    warmup_applied: bool
    segment_count: Annotated[int, Field(ge=0)]
    visibility_provided: bool
    quality_flags: list[Code]


class PostureMetricResult(ContractModel):
    code: Code
    display_name: Annotated[str, Field(max_length=80)]
    unit: PostureMetricUnit
    value: float | None
    quality_status: MetricQualityStatus
    quality_flags: list[Code]
    invalid_reasons: dict[str, Annotated[int, Field(ge=0)]]
    valid_samples: Annotated[int, Field(ge=0)]
    invalid_samples: Annotated[int, Field(ge=0)]
    coverage_ratio: float | None
    mean: float | None
    median: float | None
    min: float | None
    max: float | None
    std: float | None
    q1: float | None
    q3: float | None
    iqr: float | None
    mad: float | None
    mean_minus_median: float | None
    outlier_count: Annotated[int, Field(ge=0)]
    outlier_check_applied: bool
    median_excluding_outliers: float | None
    sign_definition: Annotated[str, Field(max_length=120)]
    metric_version: Version


class PostureFrameSeries(ContractModel):
    relative_time_ms: list[float]
    in_analysis_window: list[bool]
    values: dict[str, list[float | None]]
    downsampled: bool


class PostureRepresentativeFrame(ContractModel):
    frame_index: int
    relative_time_ms: float
    frame_width: float
    frame_height: float
    # 33 × [x, y, visibility] (정규화, 원본 영상 기준)
    landmarks: Annotated[
        list[Annotated[list[float | None], Field(min_length=3, max_length=3)]], Field(min_length=33, max_length=33)
    ]
    metric_values: dict[str, float | None]


class PostureAnalysisOutput(ContractModel):
    schema_version: Literal["1.0"]
    motion_session_id: UUID
    algorithm_version: Version
    metric_definition_version: Version
    quality_config_version: Version
    configuration_hash: Sha256
    input_manifest_hash: Sha256
    capture_protocol_version: Version
    capture_view: PostureCaptureView
    facing_direction: FacingDirectionLiteral
    camera_mirrored: bool | None
    coordinate_space: Literal["IMAGE_CARTESIAN"]
    provenance: PostureProvenance
    quality: PostureQuality
    metrics: list[PostureMetricResult]
    frame_series: PostureFrameSeries
    representative_frame: PostureRepresentativeFrame | None
