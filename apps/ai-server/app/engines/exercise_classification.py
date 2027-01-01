"""EXERCISE_CLASSIFICATION 엔진 — 학습된 PyTorch 운동 종류 분류 모델(STEP 11, engine kind = AI_MODEL).

- 서버 설정으로 지정한 레지스트리 모델 하나만 사용한다(AI_EXERCISE_CLASSIFICATION_MODEL_ID). 없거나 검증 실패·PyTorch
  미설치면
  health_check가 실패(capabilities: available=false, 사유 코드)하고 작업은 MODEL_UNAVAILABLE 계열로 실패한다(랜덤
  가중치 대체 없음).
- EXPERIMENTAL(Synthetic 전용 등) 모델은 개발·테스트 환경에서 AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL=true일
  때만 로드한다.
  production에서는 값과 관계없이 허용하지 않는다.
- 요청의 모델 ID·패키지 체크섬(작업 생성 시 고정)이 로드된 모델과 다르면 MODEL_VERSION_MISMATCH.
- 가중치는 첫 실행 시 1회 로드 + Warm-up 후 재사용한다.
"""

from __future__ import annotations

import threading
import time
from contextlib import nullcontext
from dataclasses import dataclass
from importlib.util import find_spec
from pathlib import Path

from app.analysis.posture.config import DEFAULT_CONFIG as _LIMITS
from app.core.config import Settings
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineMetric, EngineOutput
from app.engines.posture_analysis import manifest_hash
from app.ml.exercise_classification.constants import FEATURE_VERSION
from app.ml.exercise_classification.package import ModelUnavailable, VerifiedPackage, resolve_model
from app.preprocessing.landmark_reader import FrameArrays, gunzip_limited, parse_batches
from app.schemas.exercise_classification import ExerciseClassificationInput
from app.services.model_resources import ModelResourceManager

ENGINE_NAME = "exercise-classification"
ENGINE_VERSION = "1.0.0"
LIMITATIONS = (
    "SCORE_IS_NOT_CALIBRATED_PROBABILITY_OF_CORRECTNESS",
    "NOT_A_DIAGNOSIS",
    "PREDICTED_TYPE_REQUIRES_THERAPIST_CONFIRMATION",
    "UNSUPPORTED_MOTIONS_MAY_RECEIVE_HIGH_SCORES",
    "WINDOW_LEVEL_CLASSIFICATION_NOT_SEGMENTATION",
)


class ModelVersionMismatch(Exception):
    pass


@dataclass(frozen=True)
class ClassificationJob:
    input: ExerciseClassificationInput
    chunks: list[tuple[int, bytes]]


class ExerciseClassificationEngine(AnalysisEngine):
    def __init__(self, settings: Settings, resources: ModelResourceManager | None = None) -> None:
        self._settings = settings
        self._resources = resources
        self._pkg: VerifiedPackage | None = None
        self._predictor = None
        self._state: tuple[bool, str | None] | None = None
        self._lock = threading.Lock()
        model_id = settings.exercise_classification_model_id
        self.info = EngineInfo(
            analysis_type="EXERCISE_CLASSIFICATION",
            engine_name=ENGINE_NAME,
            engine_version=ENGINE_VERSION,
            kind="AI_MODEL",
            result_source="PATIENT_DATA",
            requires_storage=True,
            model_name=model_id,
            model_version=None,
        )

    @property
    def registry_path(self) -> Path:
        p = Path(self._settings.exercise_classification_model_dir)
        if not p.is_absolute():
            p = Path(__file__).resolve().parents[2] / p
        return p / "registry.json"

    def _allow_experimental(self) -> bool:
        return self._settings.exercise_classification_allow_experimental and self._settings.environment != "production"

    def _probe(self) -> tuple[bool, str | None]:
        if not self._settings.exercise_classification_enabled:
            return False, "DISABLED_BY_CONFIG"
        try:
            pkg = resolve_model(
                self.registry_path, self._settings.exercise_classification_model_id, self._allow_experimental()
            )
        except ModelUnavailable as exc:
            return False, exc.code
        if self._settings.exercise_classification_runtime == "ONNXRUNTIME":
            if pkg.onnx_path is None:
                return False, "ONNX_MODEL_MISSING"
            if find_spec("onnxruntime") is None:
                return False, "ONNXRUNTIME_NOT_INSTALLED"
            self._pkg = pkg
            return True, None
        try:
            import torch  # noqa: F401, PLC0415 - 선택 의존성(requirements-ml-inference.txt)
        except ImportError:
            return False, "TORCH_NOT_INSTALLED"
        self._pkg = pkg
        return True, None

    def health_check(self) -> tuple[bool, str | None]:
        with self._lock:
            if self._state is None:
                self._state = self._probe()
            return self._state

    def package(self) -> VerifiedPackage | None:
        ok, _ = self.health_check()
        return self._pkg if ok else None

    def _predictor_ready(self):  # type: ignore[no-untyped-def]
        from app.ml.exercise_classification.predictor import Predictor  # noqa: PLC0415

        with self._lock:
            if self._predictor is None:
                assert self._pkg is not None  # noqa: S101
                self._predictor = Predictor(
                    self._pkg,
                    self._settings.exercise_classification_device,
                    self._settings.exercise_classification_threads,
                    self._settings.exercise_classification_runtime,
                )
                if self._resources is not None:
                    self._resources.register(
                        self._pkg.model_id,
                        "CLASSIFIER",
                        estimate_bytes=self._predictor.weight_bytes(),
                        installed=self._predictor.installed,
                        load=self._predictor.load,
                        unload=self._predictor.unload,
                    )
                else:
                    self._predictor.load()
            return self._predictor

    def validate_input(self, payload: object, file_bytes: bytes | None) -> ClassificationJob:
        if not isinstance(payload, ClassificationJob):
            raise EngineInputError("EXERCISE_CLASSIFICATION requires classification_input")
        ok, reason = self.health_check()
        if not ok:
            raise ModelUnavailable(reason or "MODEL_UNAVAILABLE")
        assert self._pkg is not None  # noqa: S101
        if (
            payload.input.model_id != self._pkg.model_id
            or payload.input.model_package_checksum != self._pkg.package_checksum
        ):
            raise ModelVersionMismatch()
        if len(payload.chunks) != len(payload.input.chunks):
            raise EngineInputError("chunk count mismatch")
        return payload

    def preprocess(self, validated: ClassificationJob) -> tuple[ClassificationJob, FrameArrays]:
        total = 0
        payloads: list[tuple[int, bytes]] = []
        for seq, gz in validated.chunks:
            raw = gunzip_limited(gz, _LIMITS.max_chunk_uncompressed_bytes)
            total += len(raw)
            if total > _LIMITS.max_total_uncompressed_bytes:
                raise EngineInputError("decompressed input exceeds size limit")
            payloads.append((seq, raw))
        return validated, parse_batches(payloads, _LIMITS.max_frames)

    def execute(self, processed: tuple[ClassificationJob, FrameArrays]) -> dict[str, object]:
        job, frames = processed
        t0 = time.perf_counter()
        pred = self._predictor_ready()
        try:
            with self._resources.lease(pred.package.model_id) if self._resources else nullcontext():
                r = pred.predict(frames)
        except ValueError as exc:
            raise EngineInputError(str(exc)) from exc
        pkg = pred.package
        inp = job.input
        meta, th = pkg.metadata, pkg.thresholds
        flags = []
        if pkg.status == "EXPERIMENTAL":
            flags.append("EXPERIMENTAL_MODEL")
        if set(meta.get("trainingDataSource") or []) == {"SYNTHETIC"}:
            flags.append("SYNTHETIC_TRAINING_ONLY")
        if th.source != "VALIDATION":
            flags.append("THRESHOLDS_NOT_FROM_VALIDATION_TARGET")
        if inp.capture_view == "UNKNOWN":
            flags.append("CAPTURE_VIEW_UNKNOWN")
        return {
            "schemaVersion": "1.0",
            "engineName": ENGINE_NAME,
            "motionSessionId": str(inp.motion_session_id),
            "inputSource": inp.landmark_source,
            "inputPoseModelVersion": f"{inp.pose_model.variant}:{inp.pose_model.version}",
            "inputArtifactHash": manifest_hash(inp),  # type: ignore[arg-type]
            "classificationSource": "SERVER_TRAINED_MODEL",
            "classificationModelId": pkg.model_id,
            "classificationModelVersion": str(meta["modelVersion"]),
            "classificationModelChecksum": pkg.package_checksum,
            "modelWeightsChecksum": pkg.weights_checksum,
            "modelArchitecture": pkg.model_config["architecture"],
            "modelStatus": pkg.status,
            "trainingDataSource": list(meta.get("trainingDataSource") or []),
            "datasetVersion": str(meta["trainingDatasetVersion"]),
            "evaluationStatus": str(meta["evaluationStatus"]),
            "featureVersion": FEATURE_VERSION,
            "featureSet": pkg.feature_schema["featureSet"],
            "featureSchemaHash": pkg.feature_schema["schemaHash"],
            "classificationStatus": r["classificationStatus"],
            "predictedExerciseType": r["predictedExerciseType"],
            "predictedScore": r["predictedScore"],
            "scoreMargin": max(0.0, r["scoreMargin"]) if r["scoreMargin"] is not None else None,
            "top2Class": r["top2Class"],
            "top2Score": r["top2Score"],
            "windowAgreement": r["windowAgreement"],
            "scoreCalibrationStatus": pkg.calibration_status,
            "temperature": pkg.temperature,
            "thresholds": th.to_json(),
            "classScores": r["classScores"],
            "windowPredictions": r["windowPredictions"],
            "observationSummary": r["observationSummary"],
            "qualityFlags": flags,
            "limitations": list(LIMITATIONS),
            "recommendedNextAction": r["recommendedNextAction"],
            "inferenceDevice": r["inferenceDevice"],
            "inferenceTimeMs": round((time.perf_counter() - t0) * 1000.0, 3),
            "timingsMs": r["timingsMs"],
        }

    def postprocess(self, raw: dict[str, object]) -> EngineOutput:
        obs = raw["observationSummary"]
        assert isinstance(obs, dict)  # noqa: S101
        metrics = [EngineMetric("CLASSIFICATION_ACCEPTED_WINDOWS", float(obs["acceptedWindows"]), "count")]
        flags = raw["qualityFlags"]
        assert isinstance(flags, list)  # noqa: S101
        return EngineOutput(
            metrics=metrics, quality_flags=["NOT_A_DIAGNOSIS", *flags], warnings=[], exercise_classification=raw
        )
