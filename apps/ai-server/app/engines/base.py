"""분석 엔진 공통 인터페이스.

수명주기: validate_input → preprocess → execute → postprocess (run()이 순서대로 호출)
- 엔진은 analysis_type 하나를 담당하고, health_check()가 실제 실행 가능할 때만 (True, None)을 반환한다.
- kind="NUMERIC_CHECK" 엔진은 학습된 모델이 아니므로 model_name/model_version은 항상 None이다.
- run()은 동기 함수이며 이벤트 루프 밖(worker thread)에서 실행된다.
- 아직 구현하지 않은 분석 유형은 엔진 클래스를 만들지 않는다(레지스트리에 없음 = 사용 불가).
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Literal

# LLM(STEP 15): 사전 학습 언어 모델(로컬 Ollama) + 서버 측 결정적 검증·조립
EngineKind = Literal["NUMERIC_CHECK", "AI_MODEL", "GEOMETRY_ALGORITHM", "LLM"]
ResultSource = Literal["SYNTHETIC_TEST", "PATIENT_DATA"]


@dataclass(frozen=True)
class EngineMetric:
    code: str
    value: float
    unit: str


@dataclass
class EngineOutput:
    metrics: list[EngineMetric]
    quality_flags: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    # POSE_ESTIMATION 전용: PoseEstimationOutput 필드(dict, snake_case)
    pose: dict[str, Any] | None = None
    # POSTURE_ANALYSIS 전용: PostureAnalysisOutput 필드(dict, snake_case)
    posture: dict[str, Any] | None = None
    # MOTION_ANALYSIS 전용(STEP 10): ExerciseMotionAnalysisOutput 필드(dict, camelCase)
    exercise_motion: dict[str, Any] | None = None
    # EXERCISE_CLASSIFICATION 전용(STEP 11): ExerciseClassificationOutput 필드(dict, camelCase)
    exercise_classification: dict[str, Any] | None = None
    # GAIT_ANALYSIS 전용(STEP 12): GaitAnalysisOutput 필드(dict, camelCase)
    gait: dict[str, Any] | None = None
    # TRANSCRIPTION 전용(STEP 14): SpeechTranscriptionOutput 필드(dict, camelCase)
    transcription: dict[str, Any] | None = None
    # NOTE_GENERATION 전용(STEP 15): TherapyNoteGenerationOutput 필드(dict, camelCase)
    therapy_note: dict[str, Any] | None = None


@dataclass(frozen=True)
class EngineInfo:
    analysis_type: str
    engine_name: str
    engine_version: str
    kind: EngineKind
    result_source: ResultSource
    requires_storage: bool = False
    model_name: str | None = None
    model_version: str | None = None


class EngineInputError(ValueError):
    """엔진 입력이 유효하지 않음(재시도해도 결과가 같다 — non-retryable)."""


class AnalysisEngine(ABC):
    info: EngineInfo

    @abstractmethod
    def health_check(self) -> tuple[bool, str | None]:
        """(실행 가능 여부, 불가 사유 코드)."""

    @abstractmethod
    def validate_input(self, payload: Any, file_bytes: bytes | None) -> Any:
        """입력 검증. 잘못된 입력은 EngineInputError."""

    def preprocess(self, validated: Any) -> Any:
        return validated

    @abstractmethod
    def execute(self, processed: Any) -> Any:
        """핵심 연산."""

    @abstractmethod
    def postprocess(self, raw: Any) -> EngineOutput:
        """구조화된 결과로 변환."""

    def run(self, payload: Any, file_bytes: bytes | None) -> EngineOutput:
        validated = self.validate_input(payload, file_bytes)
        return self.postprocess(self.execute(self.preprocess(validated)))
