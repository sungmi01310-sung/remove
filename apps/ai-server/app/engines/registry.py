"""분석 엔진 레지스트리.

- 구현이 끝난 엔진만 등록한다. STEP 07: PIPELINE_CHECK(개발·테스트 전용 수치 검증),
  STEP 08: POSE_ESTIMATION(MediaPipe IMAGE 모드, 진단용).
- 나머지 분석 유형은 엔진 클래스 없이 capabilities에서 available=false(NOT_IMPLEMENTED)로 보고한다.
- 같은 분석 유형의 중복 등록은 거부한다. 초기화에 실패한 엔진은 INIT_FAILED로 기록하고 실행하지 않는다.
- 알 수 없는 분석 유형을 기본 Handler로 실행하지 않는다.
"""

from __future__ import annotations

import logging
from collections.abc import Callable

from app.core.config import Settings
from app.engines.base import AnalysisEngine
from app.engines.exercise_classification import ExerciseClassificationEngine
from app.engines.exercise_motion import ExerciseMotionAnalysisEngine
from app.engines.gait_analysis import GaitAnalysisEngine
from app.engines.pipeline_check import PipelineCheckEngine
from app.engines.pose_estimation import PoseEstimationEngine
from app.engines.posture_analysis import PostureAnalysisEngine
from app.engines.speech_transcription import SpeechTranscriptionEngine
from app.engines.therapy_note import TherapyNoteEngine
from app.services.model_resources import ModelResourceManager

logger = logging.getLogger("app.engines")

ANALYSIS_TYPES = (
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
)


class DuplicateEngineError(ValueError):
    pass


class EngineRegistry:
    def __init__(self) -> None:
        self._engines: dict[str, AnalysisEngine] = {}
        self._failed: dict[str, str] = {}

    def register(self, engine: AnalysisEngine) -> None:
        t = engine.info.analysis_type
        if t not in ANALYSIS_TYPES:
            raise ValueError(f"unknown analysis type: {t}")
        if t in self._engines:
            raise DuplicateEngineError(f"engine already registered: {t}")
        self._engines[t] = engine

    def register_factory(self, analysis_type: str, factory: Callable[[], AnalysisEngine]) -> None:
        """엔진 생성 실패를 서버 기동 실패로 만들지 않고 해당 유형만 비활성화한다."""
        try:
            self.register(factory())
        except DuplicateEngineError:
            raise
        except Exception as exc:  # noqa: BLE001 - 초기화 실패는 유형별로 격리한다
            self._failed[analysis_type] = "INIT_FAILED"
            logger.error(
                "engine_init_failed",
                extra={"event": "engine_init_failed", "analysisType": analysis_type, "errorType": type(exc).__name__},
            )

    def get(self, analysis_type: str) -> AnalysisEngine | None:
        return self._engines.get(analysis_type)

    def status(self, analysis_type: str) -> tuple[AnalysisEngine | None, bool, str | None]:
        engine = self._engines.get(analysis_type)
        if engine is None:
            return None, False, self._failed.get(analysis_type, "NOT_IMPLEMENTED")
        ok, reason = engine.health_check()
        return engine, ok, reason


def build_registry(settings: Settings, resources: ModelResourceManager | None = None) -> EngineRegistry:
    registry = EngineRegistry()
    registry.register_factory("PIPELINE_CHECK", lambda: PipelineCheckEngine(settings))
    # 생성자는 모델·MediaPipe를 로드하지 않는다.
    # 가용성은 health_check가 판단(모델 없음·체크섬 불일치·import 실패 시 비활성)
    registry.register_factory("POSE_ESTIMATION", lambda: PoseEstimationEngine(settings))
    # STEP 09: 저장된 좌표 기반 자세 기하 측정(학습 모델 없음)
    registry.register_factory("POSTURE_ANALYSIS", lambda: PostureAnalysisEngine(settings))
    # STEP 10: 저장된 좌표 기반 운동 동작 분석(관절 각도·반복·DTW, 학습 모델 없음)
    registry.register_factory("MOTION_ANALYSIS", lambda: ExerciseMotionAnalysisEngine(settings))
    # STEP 11 운동 종류 분류(학습 모델). 모델이 지정·검증되지 않으면 available=false(사유 코드)
    registry.register_factory("EXERCISE_CLASSIFICATION", lambda: ExerciseClassificationEngine(settings, resources))
    registry.register_factory("GAIT_ANALYSIS", lambda: GaitAnalysisEngine(settings))
    # STEP 14 상담 음성 전사(사전 학습 Whisper). 생성자는 모델을 로드하지 않는다(첫 실행 시 Lazy Load·체크섬 검증)
    registry.register_factory("TRANSCRIPTION", lambda: SpeechTranscriptionEngine(settings, resources))
    # STEP 15 치료 일지 초안(LLM). 기본 비활성(AI_LLM_ENABLED). 생성자는 Provider에 연결하지 않는다
    registry.register_factory("NOTE_GENERATION", lambda: TherapyNoteEngine(settings))
    return registry
