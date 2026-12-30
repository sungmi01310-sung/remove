import hashlib
from pathlib import Path

import pytest

from app.core.config import Settings
from app.engines.base import AnalysisEngine, EngineInfo, EngineInputError, EngineOutput
from app.engines.pipeline_check import PipelineCheckEngine
from app.engines.registry import DuplicateEngineError, EngineRegistry, build_registry
from app.models.registry import ModelMetadata, ModelRegistrationError, ModelRegistry, ModelStatus, loaded_models
from app.schemas.internal import PipelineCheckInput


def test_build_registry_registers_only_implemented_engine() -> None:
    reg = build_registry(Settings())
    assert reg.get("PIPELINE_CHECK") is not None
    # STEP 09: POSTURE_ANALYSIS 구현(기하 알고리즘) — 등록·실행 가능
    assert reg.status("POSTURE_ANALYSIS")[1] is True
    # STEP 10: MOTION_ANALYSIS 구현(운동 동작 기하 분석) — 등록·실행 가능
    engine, ok, _ = reg.status("MOTION_ANALYSIS")
    assert ok is True and engine is not None and engine.info.engine_name == "exercise-motion-analysis"
    # STEP 12: GAIT_ANALYSIS 구현(보행 기하·Signal 알고리즘)
    engine, ok, _ = reg.status("GAIT_ANALYSIS")
    assert ok is True and engine is not None and engine.info.engine_name == "gait-analysis"
    assert engine.info.kind == "GEOMETRY_ALGORITHM"
    # STEP 14: TRANSCRIPTION 등록(사전 학습 Whisper). 실행 가능 여부는 모델 설치·런타임에 따라 health_check가 판단
    engine, _ok, reason = reg.status("TRANSCRIPTION")
    assert engine is not None and engine.info.engine_name == "consultation-transcription"
    assert engine.info.kind == "AI_MODEL"
    assert reason in (None, "MODEL_NOT_INSTALLED", "STT_RUNTIME_UNAVAILABLE")
    for t in ("REPORT_GENERATION", "KNOWLEDGE_INDEXING"):
        engine, ok, reason = reg.status(t)
        assert engine is None and ok is False and reason == "NOT_IMPLEMENTED"


def test_duplicate_registration_is_rejected() -> None:
    reg = EngineRegistry()
    reg.register(PipelineCheckEngine(Settings()))
    with pytest.raises(DuplicateEngineError):
        reg.register(PipelineCheckEngine(Settings()))


def test_unknown_analysis_type_is_rejected() -> None:
    class Bogus(PipelineCheckEngine):
        info = EngineInfo("BOGUS", "x", "1", "NUMERIC_CHECK", "SYNTHETIC_TEST")

    with pytest.raises(ValueError):
        EngineRegistry().register(Bogus(Settings()))


def test_engine_init_failure_is_isolated() -> None:
    reg = EngineRegistry()

    def boom() -> AnalysisEngine:
        raise RuntimeError("model file missing")

    reg.register_factory("PIPELINE_CHECK", boom)
    engine, ok, reason = reg.status("PIPELINE_CHECK")
    assert engine is None and ok is False and reason == "INIT_FAILED"


def test_engine_lifecycle_runs_in_order() -> None:
    calls: list[str] = []

    class Traced(AnalysisEngine):
        info = EngineInfo("PIPELINE_CHECK", "traced", "1", "NUMERIC_CHECK", "SYNTHETIC_TEST")

        def health_check(self):
            return True, None

        def validate_input(self, payload, file_bytes):
            calls.append("validate")
            return payload

        def preprocess(self, validated):
            calls.append("preprocess")
            return validated

        def execute(self, processed):
            calls.append("execute")
            return processed

        def postprocess(self, raw):
            calls.append("postprocess")
            return EngineOutput(metrics=[])

    Traced().run(None, None)
    assert calls == ["validate", "preprocess", "execute", "postprocess"]


@pytest.mark.parametrize(
    ("points", "expected"),
    [
        ([[1, 0], [0, 0], [1, 0]], 0.0),
        ([[1, 1], [0, 0], [1, 0]], 45.0),
        ([[1, 0], [0, 0], [0, 1]], 90.0),
        ([[-1, 0], [0, 0], [1, 0]], 180.0),
    ],
)
def test_pipeline_check_angle(points, expected) -> None:
    out = PipelineCheckEngine(Settings()).run(PipelineCheckInput(points=points), None)
    angle = next(m for m in out.metrics if m.code == "ANGLE_BETWEEN_VECTORS")
    assert angle.value == pytest.approx(expected, abs=1e-6)
    assert angle.unit == "deg"


@pytest.mark.parametrize("points", [[[0, 0], [0, 0], [1, 1]], [[0, 0], [1, 1, 1], [2, 2]]])
def test_pipeline_check_rejects_degenerate_or_mixed_input(points) -> None:
    with pytest.raises(EngineInputError):
        PipelineCheckEngine(Settings()).run(PipelineCheckInput(points=points), None)


def test_pipeline_check_requires_input() -> None:
    with pytest.raises(EngineInputError):
        PipelineCheckEngine(Settings()).run(PipelineCheckInput(points=[]), None)


# ── Model Registry ─────────────────────────────────────


def meta(path: str, checksum: str = "a" * 64, **kw) -> ModelMetadata:
    return ModelMetadata(
        model_id="pose-test",
        model_name="pose-test",
        model_version="0.0.1",
        framework="onnx",
        artifact_path=path,
        checksum=checksum,
        input_schema_version="1.0",
        output_schema_version="1.0",
        **kw,
    )


def test_no_models_loaded_in_step07() -> None:
    assert loaded_models() == []


def test_model_registration_and_checksum(tmp_path: Path) -> None:
    artifact = tmp_path / "pose.onnx"
    artifact.write_bytes(b"synthetic-model-bytes")
    reg = ModelRegistry(tmp_path)
    stored = reg.register(
        meta("pose.onnx", hashlib.sha256(b"synthetic-model-bytes").hexdigest(), status=ModelStatus.READY)
    )
    assert stored.status is ModelStatus.NOT_LOADED  # 등록만으로 READY가 되지 않는다
    assert reg.verify_checksum("pose-test") is True
    assert reg.ready() == []


@pytest.mark.parametrize(
    ("path", "kw"),
    [
        ("https://example.com/model.onnx", {}),
        ("../outside.onnx", {}),
        ("model.pkl", {}),
        ("model.exe", {}),
    ],
)
def test_model_registration_rejects_unsafe_artifacts(tmp_path: Path, path: str, kw: dict) -> None:
    with pytest.raises(ModelRegistrationError):
        ModelRegistry(tmp_path).register(meta(path, **kw))


def test_model_registration_rejects_bad_checksum_and_duplicates(tmp_path: Path) -> None:
    reg = ModelRegistry(tmp_path)
    with pytest.raises(ModelRegistrationError):
        reg.register(meta("pose.onnx", checksum="XYZ"))
    reg.register(meta("pose.onnx"))
    with pytest.raises(ModelRegistrationError):
        reg.register(meta("pose.onnx"))


def test_pickle_requires_explicit_trust(tmp_path: Path) -> None:
    assert ModelRegistry(tmp_path).register(meta("model.pt", trusted_serialization=True)).model_id == "pose-test"
