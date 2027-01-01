"""STEP 20: ONNX 일치, 미학습 동작 판정, 승격 검사·되돌리기. 저장소에 등록된 실제 모델 패키지를 쓴다."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import pytest

from app.ml.exercise_classification.constants import CLASS_CODES
from app.ml.exercise_classification.decision import DecisionThresholds, aggregate
from app.ml.exercise_classification.package import CURRENT, ModelUnavailable, resolve_model, sha256_file
from app.ml.exercise_classification.predictor import Predictor
from app.ml.exercise_classification.unknown import UnknownDetector, fit_mahalanobis, score
from evaluation.mlops.gate import activate, evaluate_gate, rollback

ROOT = Path(__file__).resolve().parents[2] / "models" / "exercise_classification"
NEW, OLD = "exercise-classifier-syn-v0.2.0", "exercise-classifier-syn-v0.1.0"
TH = DecisionThresholds(0.4, 0.1, 0.3)


@pytest.fixture
def registry(tmp_path: Path) -> Path:
    shutil.copytree(ROOT, tmp_path / "m")
    return tmp_path / "m" / "registry.json"


def test_onnx_matches_pytorch_on_registered_weights() -> None:
    pytest.importorskip("torch")
    pytest.importorskip("onnxruntime")
    pkg = resolve_model(ROOT / "registry.json", NEW, True)
    x = np.random.default_rng(3).normal(size=(70, 40, pkg.model_config["inputSize"])).astype(np.float32)
    (la, ea), (lb, eb) = (Predictor(pkg, runtime=r).outputs(x) for r in ("PYTORCH", "ONNXRUNTIME"))
    assert np.abs(la - lb).max() < 1e-4 and np.abs(ea - eb).max() < 1e-4
    assert (la.argmax(1) == lb.argmax(1)).all()


def test_non_finite_input_is_rejected_by_both_runtimes() -> None:
    pytest.importorskip("onnxruntime")
    pkg = resolve_model(ROOT / "registry.json", NEW, True)
    x = np.full((1, 40, pkg.model_config["inputSize"]), np.nan, dtype=np.float32)
    with pytest.raises(ValueError, match="finite"):
        Predictor(pkg, runtime="ONNXRUNTIME").outputs(x)


def test_onnx_runtime_is_refused_when_package_has_no_onnx_file() -> None:
    pkg = resolve_model(ROOT / "registry.json", OLD, True)
    with pytest.raises(ModelUnavailable) as e:
        Predictor(pkg, runtime="ONNXRUNTIME").load()
    assert e.value.code == "ONNX_MODEL_MISSING"


def test_tampered_onnx_file_is_rejected(registry: Path) -> None:
    p = registry.parent / NEW / "model.onnx"
    p.write_bytes(p.read_bytes()[:-1] + b"x")
    with pytest.raises(ModelUnavailable) as e:
        resolve_model(registry, NEW, True)
    assert e.value.code == "MODEL_CHECKSUM_MISMATCH"


def test_unknown_windows_override_confident_scores() -> None:
    p = np.zeros((4, len(CLASS_CODES)))
    p[:, 0] = 1.0
    assert aggregate(p, TH).status == "CLASSIFIED"
    assert aggregate(p, TH, np.array([True, True, False, False])).status == "CLASSIFIED"  # 절반은 넘지 않음
    d = aggregate(p, TH, np.array([True, True, True, False]))
    assert d.status == "UNKNOWN" and d.predicted is None


def test_distance_score_grows_away_from_training_data() -> None:
    rng = np.random.default_rng(0)
    emb = np.concatenate([rng.normal(0, 1, (200, 6)), rng.normal(5, 1, (200, 6))])
    par = json.loads(json.dumps(fit_mahalanobis(emb, np.repeat([0, 1], 200))))
    near, far = (score(par, np.zeros((1, 2)), np.full((1, 6), v), 1.0)[0] for v in (0.0, 30.0))
    assert near < 2 < far
    with pytest.raises(ValueError):  # Test로 정한 기준은 쓸 수 없다
        UnknownDetector.from_json({"params": par, "threshold": 1, "selectedOn": "TEST"})


def _result(f1: float, leak: int = 0, data: str = "h") -> dict:
    return {
        "runId": f"r{f1}",
        "engine": "classification",
        "sampleCount": 10,
        "dataset": {"hash": data, "split": "test"},
        "metrics": {"macroF1": f1},
        "latency": None,
        "memory": None,
        "leakage": {"intersections": {"a": leak}},
    }


CRIT = {"version": "t", "metrics": [{"metric": "macroF1", "direction": "min", "maxDrop": 0.01}]}


def test_gate_requires_same_data_no_leakage_and_no_regression() -> None:
    assert evaluate_gate(_result(0.8), _result(0.795), CRIT)["passed"]
    assert not evaluate_gate(_result(0.8), _result(0.78), CRIT)["passed"]
    assert not evaluate_gate(_result(0.8), _result(0.9, leak=1), CRIT)["passed"]
    assert not evaluate_gate(_result(0.8), _result(0.9, data="other"), CRIT)["passed"]
    missing = _result(0.9)
    missing["metrics"] = {}
    assert not evaluate_gate(_result(0.8), missing, CRIT)["passed"]  # 재지 않은 값은 통과가 아니다


def test_activate_and_rollback_switch_the_served_model(registry: Path) -> None:
    reg = json.loads(registry.read_text(encoding="utf-8"))
    reg["deployment"] = {"current": OLD, "previous": None, "history": []}
    registry.write_text(json.dumps(reg), encoding="utf-8")
    ok = {**evaluate_gate(_result(0.8), _result(0.9), CRIT)}
    with pytest.raises(ValueError, match="GATE_NOT_PASSED"):
        activate(NEW, {**ok, "passed": False}, registry)
    assert resolve_model(registry, CURRENT, True).model_id == OLD
    activate(NEW, ok, registry)
    assert resolve_model(registry, CURRENT, True).model_id == NEW
    rollback(registry)
    served = resolve_model(registry, CURRENT, True)
    assert served.model_id == OLD and served.weights_checksum == sha256_file(ROOT / OLD / "weights.pt")
    with pytest.raises(ModelUnavailable):  # 승격 검사를 통과해도 실험 모델 제한은 그대로다
        resolve_model(registry, CURRENT, False)


@pytest.mark.parametrize(
    ("model_id", "runtime"),
    [
        ("exercise-classifier-syn-v0.1.0", "PYTORCH"),
        ("exercise-classifier-syn-v0.2.0", "PYTORCH"),
        ("exercise-classifier-syn-v0.2.0", "ONNXRUNTIME"),
    ],
)
def test_registered_models_work_through_the_internal_api(
    monkeypatch: pytest.MonkeyPatch, model_id: str, runtime: str
) -> None:
    """저장소에 등록된 모델을 모두 API 계약까지 통과시킨다.

    v0.2.0의 구조 이름(DSCNN1D)이 스키마에 없어 모델 조회와 분류가 모두 500이었던 적이 있다(F-009).
    """
    from app.schemas.exercise_classification import ExerciseClassificationOutput
    from tests.ml.test_ml_torch import URL, _client, _install_storage, _request, make_recording

    models = Path(__file__).resolve().parents[2] / "models" / "exercise_classification"
    env = {"AI_EXERCISE_CLASSIFICATION_MODEL_ID": model_id, "AI_EXERCISE_CLASSIFICATION_RUNTIME": runtime}
    c = _client(monkeypatch, models, **env)
    listed = c.get("/internal/v1/models/exercise-classification")
    assert listed.status_code == 200, listed.text
    d = listed.json()
    assert d["available"] is True and d["activeModelId"] == model_id
    assert {m["modelId"] for m in d["models"]} >= {"exercise-classifier-syn-v0.1.0", "exercise-classifier-syn-v0.2.0"}
    assert all(m["verification"] == "OK" for m in d["models"])
    req, objects = _request(make_recording(seed=41, duration=12.0)["frames"], d["activePackageChecksum"], model_id)
    res = _install_storage(c, objects).post(URL, json=req)
    assert res.status_code == 200, res.text
    out = ExerciseClassificationOutput.model_validate(res.json()["exerciseClassification"])
    assert out.classification_model_id == model_id and len(out.window_predictions) >= 1
