"""분석 실행 서비스.

- 레지스트리에서 분석 유형의 엔진을 찾는다. 없는(미구현) 유형·비활성 엔진은 ENGINE_UNAVAILABLE(재시도 불가).
- 동시 실행 수를 asyncio.Semaphore로 제한하고, 슬롯을 일정 시간 안에 얻지 못하면 503(재시도 가능).
- 엔진 실행은 worker thread에서 수행하며 전체 실행에 timeout을 적용한다(초과 시 504, 재시도 가능).
  주의: timeout이 나도 이미 시작된 CPU 연산 thread는 즉시 멈추지 않는다(docs/39 — 장시간 추론은 격리 프로세스로 확장).
- 장애 시뮬레이션은 production이 아닌 환경에서만 허용한다.
- 로그에는 jobId·attemptId·analysisType·소요 시간만 남기고 입력 좌표·파일 내용은 남기지 않는다.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from datetime import UTC, datetime

from prometheus_client import Counter, Gauge

from app.analysis.exercise.exceptions import ExerciseAnalysisError
from app.core.config import Settings
from app.core.exceptions import AppError
from app.core.metrics import AiMetrics
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineOutput
from app.engines.exercise_classification import ClassificationJob, ModelVersionMismatch
from app.engines.exercise_motion import ExerciseJob
from app.engines.gait_analysis import GaitJob
from app.engines.posture_analysis import PostureJob
from app.engines.registry import EngineRegistry
from app.engines.speech_transcription import TranscriptionJob
from app.engines.therapy_note import NoteGenerationJob
from app.llm.errors import LlmError
from app.ml.exercise_classification.package import ModelUnavailable
from app.schemas.exercise_classification import ExerciseClassificationInput, ExerciseClassificationOutput
from app.schemas.exercise_motion import ExerciseMotionAnalysisInput, ExerciseMotionAnalysisOutput
from app.schemas.gait import GaitAnalysisInput, GaitAnalysisOutput
from app.schemas.internal import (
    AnalysisExecuteRequest,
    AnalysisExecuteResponse,
    AnalysisMetric,
    EngineDescriptor,
    ExecutionInfo,
    PoseEstimationOutput,
)
from app.schemas.posture import PostureAnalysisInput, PostureAnalysisOutput
from app.schemas.therapy_note import TherapyNoteGenerationOutput
from app.schemas.transcription import SpeechTranscriptionOutput
from app.services.model_resources import ModelCapacityExceeded
from app.services.storage import StorageReader
from app.speech.exceptions import AudioInvalid

logger = logging.getLogger("app.inference")


_ENGINE_ERRORS = (
    TimeoutError,
    ModelCapacityExceeded,
    ModelUnavailable,
    ModelVersionMismatch,
    ExerciseAnalysisError,
    AudioInvalid,
    LlmError,
    EngineInputError,
    AppError,
)

_LLM_PUBLIC_CODE = {
    "LlmUnavailable": "LLM_PROVIDER_UNAVAILABLE",
    "LlmModelInvalid": "LLM_MODEL_NOT_ALLOWED",
    "LlmOutputInvalid": "LLM_OUTPUT_INVALID",
    "LlmInputInvalid": "NOTE_INPUT_INVALID",
}


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@dataclass(frozen=True)
class _Lane:
    """분석 유형이 쓰는 실행 슬롯·제한 시간·지표."""

    slot: asyncio.Semaphore
    timeout: float
    active: Gauge | None = None
    failed: Counter | None = None


def _failure(exc: Exception) -> tuple[str, str, AppError]:
    """엔진 예외 → (지표 결과, 사유 코드, 응답 오류). 세부 사유는 지표·로그에만 남긴다."""

    def rejected(outcome: str, code: str) -> tuple[str, str, AppError]:
        return outcome, code, AppError(code, status_code=422, retryable=False)  # type: ignore[arg-type]

    match exc:
        case TimeoutError():
            return "timeout", "INFERENCE_TIMEOUT", AppError("INFERENCE_TIMEOUT", status_code=504, retryable=True)
        case ModelCapacityExceeded():
            # 메모리 상한: 사용 중인 다른 모델을 내릴 수 없다. 잠시 뒤 다시 시도하면 된다
            return (
                "capacity_exceeded",
                "CAPACITY_EXCEEDED",
                AppError("CAPACITY_EXCEEDED", status_code=503, retryable=True),
            )
        case ModelUnavailable():
            # 모델 없음·검증 실패(랜덤 가중치로 대체하지 않음)
            return rejected("model_unavailable", "MODEL_UNAVAILABLE")
        case ModelVersionMismatch():
            return rejected("model_version_mismatch", "MODEL_VERSION_MISMATCH")
        case ExerciseAnalysisError():
            # 운동 분석 전용 코드(정의 해시 불일치·Reference 체크섬 불일치·불변식 위반)
            return rejected("input_invalid", exc.code)
        case AudioInvalid():
            return rejected("input_invalid", "AUDIO_INVALID")
        case LlmError():
            # LLM 사유 코드(Provider 장애·모델 불일치·출력 스키마 실패). 다른 Provider로 전환하지 않는다
            public = _LLM_PUBLIC_CODE.get(type(exc).__name__, "LLM_OUTPUT_INVALID")
            return "llm_error", exc.code, AppError(public, status_code=exc.status_code, retryable=exc.retryable)  # type: ignore[arg-type]
        case EngineInputError():
            return rejected("input_invalid", "INPUT_INVALID")
        case AppError():
            return exc.code.lower(), exc.code, exc
    raise exc


class InferenceService:
    def __init__(
        self, settings: Settings, registry: EngineRegistry, metrics: AiMetrics, storage: StorageReader
    ) -> None:
        self._settings = settings
        self._registry = registry
        self._metrics = metrics
        self._storage = storage
        self._semaphore = asyncio.Semaphore(settings.max_concurrent_executions)
        # STEP 14: 긴 STT 작업이 일반 분석 슬롯을 차지하지 않도록 별도 슬롯·별도 Timeout
        self._stt_semaphore = asyncio.Semaphore(settings.stt_max_concurrency)
        # STEP 15: LLM 생성도 별도 슬롯(기본 1)·별도 Timeout — 메모리 보호, 다른 분석을 막지 않음
        self._llm_semaphore = asyncio.Semaphore(settings.llm_max_concurrency)

    @property
    def llm_semaphore(self) -> asyncio.Semaphore:
        """STEP 16 답변 생성이 일지 생성과 같은 슬롯을 쓰도록 공유한다."""
        return self._llm_semaphore

    def _fail(self, analysis_type: str, code: str) -> None:
        self._metrics.execution_errors.labels(analysis_type, code).inc()

    def _lane(self, analysis_type: str) -> _Lane:
        s, m = self._settings, self._metrics
        if analysis_type == "TRANSCRIPTION":
            return _Lane(
                self._stt_semaphore, s.stt_inference_timeout_seconds, m.stt_active_jobs, m.stt_jobs_failed_total
            )
        if analysis_type == "NOTE_GENERATION":
            return _Lane(
                self._llm_semaphore, s.llm_timeout_seconds, m.llm_active_generations, m.llm_generation_failed_total
            )
        failed = {"POSTURE_ANALYSIS": m.posture_analysis_failed, "MOTION_ANALYSIS": m.exercise_analysis_failed}
        return _Lane(self._semaphore, s.inference_timeout_seconds, failed=failed.get(analysis_type))

    def _note_failure(self, exc: Exception, job_id: str) -> None:
        """응답에 싣지 않는 세부 사유를 지표·로그에 남긴다(음성 내용·파일명·문장 없음)."""
        if isinstance(exc, ModelCapacityExceeded):
            self._metrics.capacity_rejections.inc()
        elif isinstance(exc, ModelUnavailable):
            logger.warning(
                "model_unavailable", extra={"event": "MODEL_UNAVAILABLE", "reason": exc.code, "jobId": job_id}
            )
        elif isinstance(exc, AudioInvalid):
            self._metrics.stt_audio_validation_rejections_total.labels(exc.code).inc()
            logger.warning("audio_invalid", extra={"event": "AUDIO_INVALID", "reason": exc.code, "jobId": job_id})
        elif isinstance(exc, LlmError):
            logger.warning("llm_failed", extra={"event": "LLM_FAILED", "reason": exc.code, "jobId": job_id})

    def _model_identity(self, info: EngineInfo, output: EngineOutput) -> tuple[str | None, str | None, str]:
        """(모델 이름, 버전, 장치). 학습 모델 엔진은 실제 실행한 모델을 기록한다(STEP 11)."""
        if cls := output.exercise_classification:
            return str(cls["classificationModelId"]), str(cls["classificationModelVersion"]), cls["inferenceDevice"]
        if stt := output.transcription:
            return str(stt["model"]["modelId"]), str(stt["model"]["modelRevision"])[:40], stt["inferenceDevice"]
        if note := output.therapy_note:
            # 실제 Ollama digest 앞 40자. Mock은 null(실제 모델 버전을 붙이지 않음)
            digest = note["provider"]["modelDigest"]
            return str(note["provider"]["modelId"]), str(digest)[:40] if digest else None, self._settings.device
        return info.model_name, info.model_version, self._settings.device

    async def execute(self, req: AnalysisExecuteRequest) -> AnalysisExecuteResponse:
        analysis_type = req.analysis_type
        engine, available, _reason = self._registry.status(analysis_type)
        if engine is None or not available:
            self._metrics.execution_total.labels(analysis_type, "engine_unavailable").inc()
            self._fail(analysis_type, "ENGINE_UNAVAILABLE")
            raise AppError("ENGINE_UNAVAILABLE", status_code=422, retryable=False)

        options = req.options
        if options and options.simulation != "NONE" and not self._settings.failure_simulation_allowed:
            raise AppError("INPUT_INVALID", status_code=422, retryable=False)

        lane = self._lane(analysis_type)
        try:
            await asyncio.wait_for(lane.slot.acquire(), timeout=self._settings.concurrency_wait_seconds)
        except TimeoutError as exc:
            self._metrics.capacity_rejections.inc()
            self._metrics.execution_total.labels(analysis_type, "capacity_exceeded").inc()
            self._fail(analysis_type, "CAPACITY_EXCEEDED")
            raise AppError("CAPACITY_EXCEEDED", status_code=503, retryable=True) from exc

        started = time.time()
        perf = time.perf_counter()
        self._metrics.in_flight.inc()
        if lane.active:
            lane.active.inc()
        outcome = "error"
        error_code: str | None = None
        try:
            output = await asyncio.wait_for(self._run(req, engine), timeout=lane.timeout)
            outcome = "success"
        except _ENGINE_ERRORS as exc:
            outcome, error_code, error = _failure(exc)
            self._note_failure(exc, str(req.job_id))
            if error is exc:
                raise
            raise error from exc
        finally:
            elapsed = time.perf_counter() - perf
            self._metrics.in_flight.dec()
            if lane.active:
                lane.active.dec()
            self._metrics.execution_duration.labels(analysis_type).observe(elapsed)
            self._metrics.execution_total.labels(analysis_type, outcome).inc()
            if error_code:
                self._fail(analysis_type, error_code)
                if lane.failed:
                    lane.failed.labels(error_code).inc()
            lane.slot.release()
            logger.info(
                "analysis_executed",
                extra={
                    "event": "ANALYSIS_EXECUTED" if outcome == "success" else "ANALYSIS_EXECUTION_FAILED",
                    "requestId": req.request_id,
                    "jobId": str(req.job_id),
                    "attemptId": str(req.attempt_id),
                    "analysisType": analysis_type,
                    "status": outcome.upper(),
                    "durationMs": round(elapsed * 1000, 3),
                    "errorCode": error_code,
                },
            )

        finished = time.time()
        info = engine.info
        model_name, model_version, device = self._model_identity(info, output)
        stt = output.transcription
        note = output.therapy_note
        if stt is not None:
            self._record_stt(stt)
        if note is not None:
            self._record_note(note)
        if output.posture is not None:
            self._record_posture(output.posture, time.perf_counter() - perf)
        if output.exercise_motion is not None:
            self._record_exercise(output.exercise_motion, time.perf_counter() - perf)
        return AnalysisExecuteResponse(
            request_id=req.request_id,
            job_id=req.job_id,
            attempt_id=req.attempt_id,
            analysis_type=analysis_type,
            source=info.result_source,
            engine=EngineDescriptor(
                name=info.engine_name,
                version=info.engine_version,
                kind=info.kind,
                model_name=model_name,
                model_version=model_version,
                device=device,  # type: ignore[arg-type]
            ),
            metrics=[AnalysisMetric(code=m.code, value=m.value, unit=m.unit) for m in output.metrics],  # type: ignore[arg-type]
            quality_flags=output.quality_flags,
            warnings=output.warnings,
            pose=PoseEstimationOutput(**output.pose) if output.pose is not None else None,
            posture=PostureAnalysisOutput.model_validate(output.posture) if output.posture is not None else None,
            exercise_motion=(
                ExerciseMotionAnalysisOutput.model_validate(output.exercise_motion)
                if output.exercise_motion is not None
                else None
            ),
            exercise_classification=(
                ExerciseClassificationOutput.model_validate(output.exercise_classification)
                if output.exercise_classification is not None
                else None
            ),
            gait=GaitAnalysisOutput.model_validate(output.gait) if output.gait is not None else None,
            transcription=SpeechTranscriptionOutput.model_validate(stt) if stt is not None else None,
            therapy_note=TherapyNoteGenerationOutput.model_validate(note) if note is not None else None,
            execution=ExecutionInfo(
                duration_ms=round((time.perf_counter() - perf) * 1000, 3),
                started_at=_iso(started),
                finished_at=_iso(finished),
            ),
        )

    def _record_stt(self, stt: dict[str, object]) -> None:
        model_id = str(stt["model"]["modelId"])  # type: ignore[index]
        timings = stt["timings"]  # type: ignore[assignment]
        self._metrics.stt_jobs_total.labels(model_id, str(stt["qualityStatus"])).inc()
        self._metrics.stt_inference_duration_seconds.labels(model_id).observe(float(timings["inferenceMs"]) / 1000)  # type: ignore[index]
        self._metrics.stt_audio_duration_seconds.observe(float(stt["audioDurationMs"]) / 1000)  # type: ignore[arg-type]
        if stt.get("realTimeFactor") is not None:
            self._metrics.stt_real_time_factor.labels(model_id).observe(float(stt["realTimeFactor"]))  # type: ignore[arg-type]
        if timings.get("modelColdStart"):  # type: ignore[union-attr]
            self._metrics.stt_model_load_duration_seconds.labels(model_id).observe(float(timings["modelLoadMs"]) / 1000)  # type: ignore[index]

    def _record_note(self, note: dict[str, object]) -> None:
        """LLM 생성 지표. 라벨은 모델 ID·고정 코드만(환자·상담 내용·Prompt·문장 없음)."""
        model_id = str(note["provider"]["modelId"])  # type: ignore[index]
        vs = note["validationSummary"]  # type: ignore[assignment]
        usage = note["tokenUsage"]  # type: ignore[assignment]
        self._metrics.llm_generation_total.labels(model_id).inc()
        self._metrics.llm_generation_duration_seconds.labels(model_id).observe(float(note["timings"]["llmMs"]) / 1000)  # type: ignore[index]
        for kind, key in (("prompt", "promptTokens"), ("completion", "completionTokens")):
            val = usage.get(key)  # type: ignore[union-attr]
            if isinstance(val, int):
                self._metrics.llm_tokens_total.labels(model_id, kind).inc(val)
        self._metrics.llm_schema_retries_total.labels(model_id).inc(int(vs["schemaRetryCount"]))  # type: ignore[index]
        for f in note["rejectedFacts"]:  # type: ignore[union-attr]
            for reason in f["reasons"]:  # type: ignore[index]
                self._metrics.llm_fact_rejections_total.labels(str(reason)).inc()

    def _record_posture(self, posture: dict[str, object], seconds: float) -> None:
        """자세 분석 운영 지표. 측정값·좌표·환자 정보는 기록하지 않는다(품질 상태·비율·Metric 코드만)."""
        quality = posture.get("quality")
        metrics = posture.get("metrics")
        if not isinstance(quality, dict) or not isinstance(metrics, list):
            return
        self._metrics.posture_analysis_total.labels(str(quality.get("status"))).inc()
        self._metrics.posture_analysis_duration.observe(seconds)
        window = quality.get("analysis_window_frames")
        valid = quality.get("frames_with_any_valid_metric")
        if isinstance(window, int) and window > 0 and isinstance(valid, int):
            self._metrics.posture_valid_frame_ratio.observe(valid / window)
        for m in metrics:
            if isinstance(m, dict) and m.get("value") is None:
                self._metrics.posture_metrics_unavailable.labels(str(m.get("code"))).inc()

    def _record_exercise(self, result: dict[str, object], seconds: float) -> None:
        """운동 분석 운영 지표. 각도·좌표·환자 정보는 기록하지 않는다(운동 유형·품질 상태·반복 수·비율만)."""
        exercise_type = str(result.get("exerciseType"))
        self._metrics.exercise_analysis_total.labels(exercise_type, str(result.get("qualityStatus"))).inc()
        self._metrics.exercise_analysis_duration.labels(exercise_type).observe(seconds)
        rep = result.get("repetitionSummary")
        if isinstance(rep, dict) and isinstance(rep.get("repetitionCount"), int):
            self._metrics.exercise_repetitions_detected.observe(rep["repetitionCount"])
        obs = result.get("observationSummary")
        if isinstance(obs, dict) and isinstance(obs.get("observationCoverage"), float):
            self._metrics.exercise_valid_angle_ratio.observe(obs["observationCoverage"])
        cmp_ = result.get("referenceComparison")
        if isinstance(cmp_, dict):
            self._metrics.exercise_comparison_total.labels(str(cmp_.get("status"))).inc()

    async def _run(self, req: AnalysisExecuteRequest, engine: AnalysisEngine) -> EngineOutput:
        options = req.options
        if options and options.simulation != "NONE":
            if options.delay_ms:
                await asyncio.sleep(options.delay_ms / 1000)
            if options.simulation == "TRANSIENT_ERROR":
                raise AppError("SIMULATED_TRANSIENT_FAILURE", status_code=503, retryable=True)
            if options.simulation == "PERMANENT_ERROR":
                raise AppError("SIMULATED_PERMANENT_FAILURE", status_code=422, retryable=False)

        if req.posture_input is not None:
            # STEP 09: 좌표 chunk를 Object Storage에서 검증 후 읽어 엔진에 전달(엔진은 저장소 경로를 직접 다루지 않음)
            posture_input = req.posture_input
            chunks = await asyncio.to_thread(self._read_chunks, posture_input, str(req.organization_id))
            return await asyncio.to_thread(engine.run, PostureJob(posture_input, chunks), None)
        if req.classification_input is not None:
            # STEP 11: 같은 방식으로 좌표 chunk를 검증 후 읽는다
            cls_input = req.classification_input
            chunks = await asyncio.to_thread(self._read_chunks, cls_input, str(req.organization_id))
            return await asyncio.to_thread(engine.run, ClassificationJob(cls_input, chunks), None)
        if req.gait_input is not None:
            # STEP 12: 같은 방식으로 좌표 chunk를 검증 후 읽는다(MediaPipe를 다시 실행하지 않음)
            gait_input = req.gait_input
            chunks = await asyncio.to_thread(self._read_chunks, gait_input, str(req.organization_id))
            return await asyncio.to_thread(engine.run, GaitJob(gait_input, chunks), None)
        if req.exercise_input is not None:
            # STEP 10: 같은 방식으로 좌표 chunk를 검증 후 읽는다(엔진은 저장소 경로를 직접 다루지 않음)
            exercise_input = req.exercise_input
            chunks = await asyncio.to_thread(self._read_chunks, exercise_input, str(req.organization_id))
            return await asyncio.to_thread(engine.run, ExerciseJob(exercise_input, chunks), None)
        if req.transcription_input is not None:
            # STEP 14: 음성 파일을 저장소에서 크기·SHA-256 검증 후 메모리로 읽어 전달(임시 파일 없음)
            if req.input_file is None:
                raise EngineInputError("TRANSCRIPTION requires input_file")
            if req.input_file.size_bytes > self._settings.stt_max_audio_bytes:
                raise AudioInvalid("AUDIO_TOO_LARGE")
            audio = await asyncio.to_thread(self._storage.read_verified, req.input_file, str(req.organization_id))
            return await asyncio.to_thread(
                engine.run, TranscriptionJob(req.transcription_input, audio, req.input_file.sha256), None
            )
        if req.note_generation_input is not None:
            # STEP 15: 입력은 요청 본문(확정 전사본 세그먼트)만 사용 — 저장소·외부 URL을 읽지 않는다
            return await asyncio.to_thread(engine.run, NoteGenerationJob(req.note_generation_input), None)
        file_bytes: bytes | None = None
        if req.input_file is not None:
            file_bytes = await asyncio.to_thread(self._storage.read_verified, req.input_file, str(req.organization_id))
        return await asyncio.to_thread(engine.run, req.input, file_bytes)

    def _read_chunks(
        self,
        posture_input: PostureAnalysisInput
        | ExerciseMotionAnalysisInput
        | ExerciseClassificationInput
        | GaitAnalysisInput,
        organization_id: str,
    ) -> list[tuple[int, bytes]]:
        sid = str(posture_input.motion_session_id)
        return [
            (c.sequence_number, self._storage.read_pose_chunk(c, organization_id, sid)) for c in posture_input.chunks
        ]
