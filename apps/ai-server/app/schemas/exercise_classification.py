"""STEP 11 운동 종류 분류 계약(EXERCISE_CLASSIFICATION — exercise-classification 엔진, 학습된 PyTorch 모델).

- 입력: NestJS Worker가 DB에서 결정한 좌표 chunk 참조 + 작업 생성 시 고정(pinning)한 모델 ID·패키지 체크섬.
  실행 중 다른 모델로 바뀌면 MODEL_VERSION_MISMATCH(결과 없음).
- 결과: inputSource는 원본 좌표 출처(CLIENT_MODEL 유지)와 분류 모델 출처(classificationModel*)를 분리한다.
- classScores는 Softmax 점수이며 검증된 확률·의료적 확신도·운동 정확도가 아니다.
- recommendedNextAction은 화면 작업 안내(확인·재촬영·수동 선택·검토)일 뿐 치료·처방 제안이 아니다.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import Field

from app.schemas.contracts import ContractModel
from app.schemas.posture import Code, LandmarkSourceLiteral, PoseChunkRef, PoseModelInfo, Sha256, Version

ClassCode = Literal["ELBOW_FLEXION_EXTENSION", "KNEE_FLEXION_EXTENSION", "LATERAL_ARM_RAISE", "IDLE", "OTHER_MOTION"]
ExerciseClassCode = Literal[
    "ELBOW_FLEXION_EXTENSION", "KNEE_FLEXION_EXTENSION", "LATERAL_ARM_RAISE", "IDLE", "OTHER_MOTION"
]
ClassificationStatus = Literal[
    "CLASSIFIED", "UNCERTAIN", "UNKNOWN", "MIXED_MOTION", "INSUFFICIENT_DATA", "NO_POSE", "UNSUPPORTED_PROTOCOL"
]
NextAction = Literal["CONFIRM_EXERCISE_TYPE", "RECORD_MORE_DATA", "SELECT_EXERCISE_MANUALLY", "REVIEW_REQUIRED"]
ModelStatus = Literal["EXPERIMENTAL", "DEMO_APPROVED", "ACTIVE"]
Score = Annotated[float, Field(ge=0.0, le=1.0)]


class ExerciseClassificationInput(ContractModel):
    motion_session_id: UUID
    capture_view: Literal["FRONT", "LEFT_SIDE", "RIGHT_SIDE", "UNKNOWN"]
    landmark_source: LandmarkSourceLiteral
    coordinate_schema_version: Version
    pose_model: PoseModelInfo
    chunks: Annotated[list[PoseChunkRef], Field(min_length=1, max_length=1000)]
    model_id: Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9.-]{2,79}$")]
    model_package_checksum: Sha256


class WindowPrediction(ContractModel):
    window_start_ms: float
    window_end_ms: float
    observed_ratio: Score
    quality_status: Code
    predicted_class: ClassCode | None
    score: Score | None
    decision: Literal["CLASSIFIED", "UNCERTAIN", "UNKNOWN"] | None


class ClassificationObservationSummary(ContractModel):
    total_frames: int
    detected_frames: int
    no_pose_frames: int
    recording_duration_ms: float
    observed_fps: float | None
    candidate_windows: int
    accepted_windows: int
    rejected_windows: dict[str, int]


class DecisionThresholdsView(ContractModel):
    min_top1_score: Score
    min_score_margin: Score
    unknown_below_score: Score
    min_window_agreement: Score
    mixed_min_share: Score
    source: Code


class ExerciseClassificationOutput(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    engine_name: Literal["exercise-classification"] = "exercise-classification"
    motion_session_id: UUID
    input_source: LandmarkSourceLiteral
    input_pose_model_version: Version
    input_artifact_hash: Sha256
    classification_source: Literal["SERVER_TRAINED_MODEL"] = "SERVER_TRAINED_MODEL"
    classification_model_id: str
    classification_model_version: Version
    classification_model_checksum: Sha256
    model_weights_checksum: Sha256
    model_architecture: Literal["LSTM", "CNN1D", "DSCNN1D"]
    model_status: ModelStatus
    training_data_source: list[Code]
    dataset_version: Version
    evaluation_status: Code
    feature_version: Version
    feature_set: Code
    feature_schema_hash: Sha256
    classification_status: ClassificationStatus
    predicted_exercise_type: ClassCode | None
    predicted_score: Score | None
    score_margin: Annotated[float, Field(ge=0.0, le=1.0)] | None
    top2_class: ClassCode | None
    top2_score: Score | None
    window_agreement: Score | None
    score_calibration_status: Code
    temperature: Annotated[float, Field(gt=0, le=100)]
    thresholds: DecisionThresholdsView
    class_scores: dict[ClassCode, Score]
    window_predictions: Annotated[list[WindowPrediction], Field(max_length=400)]
    observation_summary: ClassificationObservationSummary
    quality_flags: list[Code]
    limitations: list[Code]
    recommended_next_action: NextAction
    inference_device: Literal["cpu", "cuda"]
    inference_time_ms: Annotated[float, Field(ge=0)]
    timings_ms: dict[str, float]


class ClassificationModelEntry(ContractModel):
    """레지스트리 모델 1개(개인정보 없는 메타데이터·평가 요약). 모델 파일·가중치 경로는 포함하지 않는다."""

    model_id: str
    model_version: Version | None
    architecture: Literal["LSTM", "CNN1D", "DSCNN1D"] | None
    promotion_status: Code
    training_data_source: list[Code]
    package_checksum: Sha256 | None
    verification: Code
    serving: bool
    metadata: dict[str, Any] | None
    evaluation: dict[str, Any] | None


class ClassificationModelsResponse(ContractModel):
    schema_version: Literal["1.0"] = "1.0"
    available: bool
    unavailable_reason: Code | None
    active_model_id: str | None
    active_model_version: Version | None
    active_package_checksum: Sha256 | None
    active_status: ModelStatus | None
    models: list[ClassificationModelEntry]
