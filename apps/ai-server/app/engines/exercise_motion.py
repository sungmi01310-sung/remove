"""MOTION_ANALYSIS 엔진 — STEP 08 좌표 기반 재활 운동 동작 분석(STEP 10, 문서 65).

학습 모델을 실행하지 않는다(engine kind = GEOMETRY_ALGORITHM). 좌표를 만든 Pose 모델 정보는 결과 provenance에 보존한다.

수명주기: validate_input(알고리즘 버전·chunk 수) → preprocess(gzip 해제 상한·JSON 파싱·배열화)
→ execute(engine.analyze_exercise_motion) → postprocess(EngineOutput.exercise_motion).
같은 입력 + 같은 알고리즘 버전 + 같은 정의 → 같은 분석 수치.
"""

from __future__ import annotations

import time
from dataclasses import dataclass

from app.analysis.exercise.constants import ALGORITHM_VERSION, ENGINE_NAME, SUPPORTED_ALGORITHM_VERSIONS
from app.analysis.exercise.engine import analyze_exercise_motion
from app.analysis.posture.config import DEFAULT_CONFIG as _LIMITS
from app.core.config import Settings
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineMetric, EngineOutput
from app.engines.posture_analysis import manifest_hash
from app.preprocessing.landmark_reader import FrameArrays, gunzip_limited, parse_batches
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput

ENGINE_INFO = EngineInfo(
    analysis_type="MOTION_ANALYSIS",
    engine_name=ENGINE_NAME,
    engine_version=ALGORITHM_VERSION,
    kind="GEOMETRY_ALGORITHM",
    result_source="PATIENT_DATA",
    requires_storage=True,
)


@dataclass(frozen=True)
class ExerciseJob:
    input: ExerciseMotionAnalysisInput
    # [(sequenceNumber, gzip bytes)] — 저장소에서 크기·SHA-256 검증을 마친 바이트
    chunks: list[tuple[int, bytes]]


@dataclass
class _Prepared:
    job: ExerciseJob
    frames: FrameArrays
    parse_ms: float


class ExerciseMotionAnalysisEngine(AnalysisEngine):
    info = ENGINE_INFO

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def health_check(self) -> tuple[bool, str | None]:
        if not self._settings.exercise_motion_analysis_enabled:
            return False, "DISABLED_BY_CONFIG"
        return True, None

    def validate_input(self, payload: object, file_bytes: bytes | None) -> ExerciseJob:
        if not isinstance(payload, ExerciseJob):
            raise EngineInputError("MOTION_ANALYSIS requires exercise_input")
        if payload.input.algorithm_version not in SUPPORTED_ALGORITHM_VERSIONS:
            raise EngineInputError("unsupported algorithm version")
        if len(payload.chunks) != len(payload.input.chunks):
            raise EngineInputError("chunk count mismatch")
        return payload

    def preprocess(self, validated: ExerciseJob) -> _Prepared:
        t0 = time.perf_counter()
        total = 0
        payloads: list[tuple[int, bytes]] = []
        for seq, gz in validated.chunks:
            raw = gunzip_limited(gz, _LIMITS.max_chunk_uncompressed_bytes)
            total += len(raw)
            if total > _LIMITS.max_total_uncompressed_bytes:
                raise EngineInputError("decompressed input exceeds size limit")
            payloads.append((seq, raw))
        frames = parse_batches(payloads, _LIMITS.max_frames)
        return _Prepared(validated, frames, round((time.perf_counter() - t0) * 1000.0, 3))

    def execute(self, processed: _Prepared) -> dict[str, object]:
        inp = processed.job.input
        return analyze_exercise_motion(
            processed.frames,
            inp,
            input_artifact_hash=manifest_hash(inp),
            parse_ms=processed.parse_ms,  # type: ignore[arg-type]
        )

    def postprocess(self, raw: dict[str, object]) -> EngineOutput:
        rep = raw["repetitionSummary"]
        obs = raw["observationSummary"]
        assert isinstance(rep, dict) and isinstance(obs, dict)  # noqa: S101 - engine 계약
        metrics = [EngineMetric("EXERCISE_VALID_ANGLE_FRAMES", float(obs["validAngleFrames"]), "count")]
        if rep["repetitionCount"] is not None:
            metrics.append(EngineMetric("EXERCISE_COMPLETED_REPETITIONS", float(rep["repetitionCount"]), "count"))
        flags = raw["qualityFlags"]
        assert isinstance(flags, list)  # noqa: S101
        return EngineOutput(
            metrics=metrics,
            quality_flags=["NOT_A_DIAGNOSIS", *flags],
            warnings=[],
            exercise_motion=raw,
        )
