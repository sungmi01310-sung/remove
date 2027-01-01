"""분류 엔진 비활성 경로(PyTorch 없이 검증): 모델 미지정·PyTorch 미설치·설정 비활성·production의 EXPERIMENTAL 차단.
모델이 없으면 랜덤 가중치로 대체하지 않고 사용 불가 사유 코드를 보고한다. STEP 07~10 엔진은 영향을 받지 않는다."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.engines.exercise_classification import ExerciseClassificationEngine
from app.engines.registry import build_registry
from app.main import create_app
from tests.ml.test_ml_registry import make_package


def _settings(tmp: Path, **kw: object) -> Settings:
    return Settings(AI_EXERCISE_CLASSIFICATION_MODEL_DIR=str(tmp), **kw)  # type: ignore[arg-type]


def test_not_configured_by_default_and_other_engines_unaffected(tmp_path: Path) -> None:
    reg = build_registry(Settings())
    eng, ok, reason = reg.status("EXERCISE_CLASSIFICATION")
    assert eng is not None and ok is False and reason == "MODEL_NOT_CONFIGURED"
    for t in ("POSTURE_ANALYSIS", "MOTION_ANALYSIS", "PIPELINE_CHECK"):
        assert reg.status(t)[1] is True


def test_torch_not_installed_is_reported(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    make_package(tmp_path)
    monkeypatch.setitem(sys.modules, "torch", None)  # import torch → ImportError
    s = _settings(
        tmp_path, AI_EXERCISE_CLASSIFICATION_MODEL_ID="m-test-1", AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL=True
    )
    assert ExerciseClassificationEngine(s).health_check() == (False, "TORCH_NOT_INSTALLED")


def test_disabled_and_production_policies(tmp_path: Path) -> None:
    make_package(tmp_path)
    s = _settings(tmp_path, AI_EXERCISE_CLASSIFICATION_MODEL_ID="m-test-1", AI_EXERCISE_CLASSIFICATION_ENABLED=False)
    assert ExerciseClassificationEngine(s).health_check() == (False, "DISABLED_BY_CONFIG")
    s = _settings(
        tmp_path,
        AI_EXERCISE_CLASSIFICATION_MODEL_ID="m-test-1",
        AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL=True,
        APP_ENV="production",
        AI_INTERNAL_SERVICE_TOKEN="x" * 40,
    )
    assert ExerciseClassificationEngine(s).health_check() == (False, "EXPERIMENTAL_MODEL_NOT_ALLOWED")


def test_models_endpoint_lists_registry_without_weights(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from tests.test_analysis_execute import make_client

    make_package(tmp_path)
    c = make_client(monkeypatch, AI_EXERCISE_CLASSIFICATION_MODEL_DIR=str(tmp_path))
    d = c.get("/internal/v1/models/exercise-classification").json()
    assert d["available"] is False and d["unavailableReason"] == "MODEL_NOT_CONFIGURED" and d["activeModelId"] is None
    m = d["models"][0]
    assert (
        m["modelId"] == "m-test-1"
        and m["verification"] == "OK"
        and m["serving"] is False
        and m["promotionStatus"] == "EXPERIMENTAL"
    )
    assert "weights" not in str(m).lower() or "weightsChecksum" in str(m)  # 가중치 파일 자체·경로는 없음
    assert "path" not in m
    assert c.get("/internal/v1/models/exercise-classification", headers={"Authorization": ""}).status_code == 401


def test_configured_model_is_checked_at_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    """PyTorch 적재(수 초)를 첫 요청이 아니라 서버 시작 때 끝낸다. 모델을 켜지 않은 서버는 건드리지 않는다."""
    calls: list[str] = []
    monkeypatch.setattr(ExerciseClassificationEngine, "health_check", lambda self: (calls.append("x"), (True, None))[1])
    with TestClient(create_app(Settings(AI_EXERCISE_CLASSIFICATION_MODEL_ID="m-test-1"))):
        assert calls == ["x"]
    with TestClient(create_app(Settings())):
        assert calls == ["x"]


def test_evaluation_summary_is_served_from_the_generated_file() -> None:
    with TestClient(create_app(Settings(AI_INTERNAL_SERVICE_TOKEN="t" * 40))) as c:
        assert c.get("/internal/v1/evaluation/summary").status_code == 401
        d = c.get("/internal/v1/evaluation/summary", headers={"Authorization": f"Bearer {'t' * 40}"}).json()
    assert d["items"] and all(i["runId"] and i["measuredAt"] for i in d["items"])
    assert d["notRun"] and all("value" not in n for n in d["notRun"])  # 실행하지 않은 평가에는 수치가 없다
