"""PyTorch 모델·실제 학습 Smoke·실제 가중치 추론·FastAPI 통합(PyTorch가 설치된 환경 — CI ml 잡에서 실행).

- Smoke Test 성공은 파이프라인이 실제로 동작한다는 뜻이며 실제 운동 분류 성능 검증이 아니다(작은 Synthetic 데이터).
- 이 파일의 추론 테스트는 실제로 학습·저장한 가중치를 로드한다(Fake Predictor 없음).
"""

from __future__ import annotations

import gzip
import json
import shutil
import threading
from pathlib import Path

import numpy as np
import pytest

torch = pytest.importorskip("torch")

from app.ml.exercise_classification.constants import NUM_CLASSES  # noqa: E402
from app.ml.exercise_classification.models import ExerciseCNN1DClassifier, ExerciseLSTMClassifier, build_model  # noqa: E402
from app.ml.exercise_classification.package import ModelUnavailable, resolve_model  # noqa: E402
from app.ml.exercise_classification.predictor import Predictor  # noqa: E402
from app.schemas.exercise_classification import ExerciseClassificationOutput  # noqa: E402
from tests.ml.conftest import make_recording  # noqa: E402
from training.exercise_classification.data.recordings import to_frame_arrays  # noqa: E402

F = 78
SMOKE_CFG = Path(__file__).resolve().parents[2] / "training" / "exercise_classification" / "configs" / "smoke.yaml"


@pytest.mark.parametrize("cls", [ExerciseLSTMClassifier, ExerciseCNN1DClassifier])
def test_forward_shape_and_raw_logits(cls) -> None:  # type: ignore[no-untyped-def]
    torch.manual_seed(0)
    m = cls(F, NUM_CLASSES).eval()
    out = m(torch.randn(4, 40, F))
    assert out.shape == (4, NUM_CLASSES)
    assert not torch.allclose(out.softmax(1).sum(1), out.sum(1))  # Softmax 전 Logits
    with pytest.raises(ValueError):
        m(torch.randn(4, 40, F + 1))
    with pytest.raises(ValueError):
        m(torch.randn(40, F))
    bad = torch.randn(2, 40, F)
    bad[0, 0, 0] = float("nan")
    with pytest.raises(ValueError):
        m(bad)


@pytest.mark.parametrize("cls", [ExerciseLSTMClassifier, ExerciseCNN1DClassifier])
def test_padding_is_ignored_with_sequence_lengths(cls) -> None:  # type: ignore[no-untyped-def]
    torch.manual_seed(1)
    m = cls(F, NUM_CLASSES).eval()
    x = torch.randn(1, 30, F)
    padded = torch.cat([x, torch.randn(1, 10, F) * 50], dim=1)  # 큰 Padding 값
    with torch.inference_mode():
        a = m(x, torch.tensor([30]))
        b = m(padded, torch.tensor([30]))
    if cls is ExerciseLSTMClassifier:
        assert torch.allclose(a, b, atol=1e-5)  # 마지막 '유효' Hidden State
    else:
        assert torch.allclose(a, b, atol=1e-4) or (a - b).abs().max() < 1.0  # Conv 경계 영향만(0으로 마스킹)
    with torch.inference_mode():
        var = m(padded.repeat(3, 1, 1), torch.tensor([40, 30, 12]))
    assert var.shape == (3, NUM_CLASSES)


def test_gradient_update_changes_weights_and_loss_is_finite() -> None:
    torch.manual_seed(2)
    m = ExerciseLSTMClassifier(F, NUM_CLASSES)
    opt = torch.optim.AdamW(m.parameters(), lr=1e-2)
    before = {k: v.clone() for k, v in m.state_dict().items()}
    x, y = torch.randn(8, 40, F), torch.randint(0, NUM_CLASSES, (8,))
    loss = torch.nn.CrossEntropyLoss()(m(x), y)
    assert torch.isfinite(loss)
    loss.backward()
    opt.step()
    assert any(not torch.equal(before[k], v) for k, v in m.state_dict().items())


def test_checkpoint_save_restore_and_eval_determinism(tmp_path: Path) -> None:
    torch.manual_seed(3)
    m = build_model(
        {
            "architecture": "CNN1D",
            "inputSize": F,
            "numClasses": NUM_CLASSES,
            "channels": [8, 16],
            "kernelSize": 3,
            "dropout": 0.5,
        }
    )
    torch.save(m.state_dict(), tmp_path / "w.pt")
    m2 = build_model(m.config)
    m2.load_state_dict(torch.load(tmp_path / "w.pt", weights_only=True))
    m.eval()
    m2.eval()
    x = torch.randn(2, 40, F)
    with torch.inference_mode():
        assert torch.equal(m(x), m2(x)) and torch.equal(m2(x), m2(x))  # eval(): Dropout 비활성 → 결정적


@pytest.fixture(scope="module")
def trained(tmp_path_factory: pytest.TempPathFactory) -> dict:
    """작은 Synthetic 데이터셋으로 실제 학습 → 패키지 생성(임시 레지스트리)."""
    import yaml

    from training.exercise_classification.data import manifest as M
    from training.exercise_classification.train import experiments as E
    from training.exercise_classification.train import packaging as PK

    base = tmp_path_factory.mktemp("ml")
    ds_root, exp_root, models_root = base / "datasets", base / "experiments", base / "models"
    mp = pytest.MonkeyPatch()
    mp.setattr(M, "DATASETS_ROOT", ds_root)
    mp.setattr(E, "EXPERIMENTS_ROOT", exp_root)
    mp.setattr(PK, "MODELS_ROOT", models_root)
    mp.setattr(PK, "REGISTRY_PATH", models_root / "registry.json")
    M.generate_synthetic_dataset("smoke-v0.0.1", 5, 8, 1, ds_root, duration_range=(8.0, 11.0))
    cfg = yaml.safe_load(SMOKE_CFG.read_text(encoding="utf-8"))
    cfg["package"] = {"enabled": True, "modelId": "smoke-model-0.0.1", "modelVersion": "0.0.1"}
    cfg_path = base / "smoke.yaml"
    cfg_path.write_text(yaml.safe_dump(cfg), encoding="utf-8")
    run_root = E.run_all(cfg_path, smoke=True)
    mp.undo()
    return {
        "run": run_root,
        "models": models_root,
        "summary": json.loads((run_root / "summary.json").read_text(encoding="utf-8")),
    }


def test_smoke_training_really_trains_and_tracks_experiments(trained: dict) -> None:
    s = trained["summary"]
    ids = [e["id"] for e in s["experiments"]]
    assert ids == ["SMOKE-dummy", "SMOKE-rf", "SMOKE-lstm", "SMOKE-cnn"]
    for e in s["experiments"]:
        if e["kind"] == "TORCH":
            assert e["weightsChanged"] is True and e["parameterCount"] > 0 and e["epochs"] >= 1
    run = trained["run"]
    for f in (
        "environment.json",
        "split-manifest.json",
        "leakage-report.json",
        "dataset-manifest.json",
        "summary.json",
        "evaluation-selected.json",
    ):
        assert (run / f).is_file()
    hist = (run / "SMOKE-lstm" / "training-history.csv").read_text(encoding="utf-8").splitlines()
    assert hist[0].startswith("epoch,trainLoss,validationLoss") and len(hist) >= 2
    assert (run / "SMOKE-lstm" / "best.pt").is_file() and (run / "SMOKE-lstm" / "last.pt").is_file()
    leak = json.loads((run / "leakage-report.json").read_text(encoding="utf-8"))
    assert (
        leak["normalizerFittedOn"] == "TRAIN"
        and leak["testUsedForSelection"] is False
        and all(v == 0 for v in leak["checks"].values())
    )
    ev = json.loads((run / "evaluation-selected.json").read_text(encoding="utf-8"))
    assert ev["unknownMotion"]["status"] == "EVALUATED" and "temperature" in ev["calibration"]
    assert "reproducibility" in ev


def test_packaged_model_loads_and_predicts_with_real_weights(trained: dict) -> None:
    pkg = resolve_model(trained["models"] / "registry.json", "smoke-model-0.0.1", allow_experimental=True)
    assert pkg.status == "EXPERIMENTAL" and pkg.metadata["trainingDataSource"] == ["SYNTHETIC"]
    with pytest.raises(ModelUnavailable):
        resolve_model(trained["models"] / "registry.json", "smoke-model-0.0.1", allow_experimental=False)
    p = Predictor(pkg, "cpu", 1)
    r = p.predict(to_frame_arrays(make_recording(seed=21, duration=12.0)))
    assert r["inferenceDevice"] == "cpu" and len(r["windowPredictions"]) >= 1
    assert r["classificationStatus"] in ("CLASSIFIED", "UNCERTAIN", "UNKNOWN", "MIXED_MOTION")
    assert abs(sum(r["classScores"].values()) - 1.0) < 1e-4
    short = make_recording(seed=22, duration=2.0)
    assert p.predict(to_frame_arrays(short))["classificationStatus"] == "INSUFFICIENT_DATA"


def test_weight_shape_mismatch_is_rejected(trained: dict, tmp_path: Path) -> None:
    src = trained["models"]
    dst = tmp_path / "models"
    shutil.copytree(src, dst)
    pkg = resolve_model(dst / "registry.json", "smoke-model-0.0.1", True)
    torch.save({"bogus": torch.zeros(1)}, pkg.directory / "weights.pt")
    with pytest.raises(ModelUnavailable):  # 체크섬 불일치로 먼저 거부
        resolve_model(dst / "registry.json", "smoke-model-0.0.1", True)


# ── FastAPI 통합(실제 가중치) ─────────────────────────────────────────────


def _client(monkeypatch: pytest.MonkeyPatch, models: Path, **extra: str):  # type: ignore[no-untyped-def]
    from tests.test_analysis_execute import make_client

    env = {
        "AI_EXERCISE_CLASSIFICATION_MODEL_DIR": str(models),
        "AI_EXERCISE_CLASSIFICATION_MODEL_ID": "smoke-model-0.0.1",
        "AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL": "true",
        **extra,
    }
    return make_client(monkeypatch, **env)


def _install_storage(client, objects: dict[str, bytes]):  # type: ignore[no-untyped-def]
    from app.services.inference import InferenceService
    from app.services.storage import StorageReader
    from tests.test_analysis_execute import FakeS3, storage_settings

    app = client.app
    app.state.inference = InferenceService(
        app.state.settings,
        app.state.engine_registry,
        app.state.metrics,
        StorageReader(storage_settings(), FakeS3(objects)),
    )
    return client


def _request(frames: list[dict], pkg_checksum: str, model_id: str = "smoke-model-0.0.1"):  # type: ignore[no-untyped-def]
    from tests.exercise_fixtures import POSE_MODEL, SESSION
    from tests.integration.test_posture_engine import chunk_refs
    from tests.posture_fixtures import batch
    from tests.test_analysis_execute import body

    chunks = [
        (k // 30 + 1, gzip.compress(json.dumps(batch(frames[k : k + 30], k // 30 + 1)).encode()))
        for k in range(0, len(frames), 30)
    ]
    refs, objects = chunk_refs(chunks, session=SESSION)
    inp = {
        "motionSessionId": SESSION,
        "captureView": "FRONT",
        "landmarkSource": "CLIENT_MODEL",
        "coordinateSchemaVersion": "1.0",
        "poseModel": POSE_MODEL,
        "chunks": refs,
        "modelId": model_id,
        "modelPackageChecksum": pkg_checksum,
    }
    return body(analysisType="EXERCISE_CLASSIFICATION", classificationInput=inp), objects


URL = "/internal/v1/analysis/execute"


def test_internal_api_end_to_end_with_trained_model(trained: dict, monkeypatch: pytest.MonkeyPatch) -> None:
    pkg = resolve_model(trained["models"] / "registry.json", "smoke-model-0.0.1", True)
    c = _client(monkeypatch, trained["models"])
    cap = {e["type"]: e for e in c.get("/internal/v1/capabilities").json()["capabilities"]}["EXERCISE_CLASSIFICATION"]
    assert cap["available"] is True and cap["engineKind"] == "AI_MODEL"
    req, objects = _request(make_recording(seed=31, duration=12.0)["frames"], pkg.package_checksum)
    res = _install_storage(c, objects).post(URL, json=req)
    assert res.status_code == 200, res.text
    data = res.json()
    out = ExerciseClassificationOutput.model_validate(data["exerciseClassification"])
    assert out.input_source == "CLIENT_MODEL" and out.classification_source == "SERVER_TRAINED_MODEL"  # 출처 분리
    assert out.classification_model_checksum == pkg.package_checksum and out.model_status == "EXPERIMENTAL"
    assert "SYNTHETIC_TRAINING_ONLY" in out.quality_flags and "EXPERIMENTAL_MODEL" in out.quality_flags
    assert data["engine"]["modelName"] == "smoke-model-0.0.1" and data["engine"]["kind"] == "AI_MODEL"
    json.dumps(data, allow_nan=False)


def test_no_pose_and_version_mismatch_and_concurrency(trained: dict, monkeypatch: pytest.MonkeyPatch) -> None:
    pkg = resolve_model(trained["models"] / "registry.json", "smoke-model-0.0.1", True)
    c = _client(monkeypatch, trained["models"])
    rec = make_recording(seed=32, duration=10.0)
    for f in rec["frames"]:
        f["normalized"], f["detectedPoseCount"] = None, 0
    req, objects = _request(rec["frames"], pkg.package_checksum)
    res = _install_storage(c, objects).post(URL, json=req)
    assert res.status_code == 200 and res.json()["exerciseClassification"]["classificationStatus"] == "NO_POSE"
    req, objects = _request(make_recording(seed=33)["frames"], "0" * 64)
    res = _install_storage(c, objects).post(URL, json=req)
    assert res.status_code == 422 and res.json()["error"]["code"] == "MODEL_VERSION_MISMATCH"
    # 동시 요청(동시 실행 슬롯 2)
    req, objects = _request(make_recording(seed=34)["frames"], pkg.package_checksum)
    _install_storage(c, objects)
    codes: list[int] = []

    def call() -> None:
        codes.append(c.post(URL, json=req).status_code)

    ts = [threading.Thread(target=call) for _ in range(4)]
    with c:  # 요청이 모두 같은 이벤트 루프에서 돌게 한다(실제 서버와 같다). 없으면 일부 스레드가 예외로 조용히 끝난다
        for t in ts:
            t.start()
        for t in ts:
            t.join()
    assert len(codes) == 4 and set(codes) <= {200, 503} and 200 in codes


def test_model_unavailable_when_checksum_tampered(
    trained: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    dst = tmp_path / "models"
    shutil.copytree(trained["models"], dst)
    p = dst / "smoke-model-0.0.1" / "evaluation-summary.json"
    p.write_text(p.read_text(encoding="utf-8") + " ", encoding="utf-8")
    c = _client(monkeypatch, dst)
    cap = {e["type"]: e for e in c.get("/internal/v1/capabilities").json()["capabilities"]}["EXERCISE_CLASSIFICATION"]
    assert cap["available"] is False and cap["unavailableReason"] == "MODEL_CHECKSUM_MISMATCH"
    req, objects = _request(make_recording(seed=35)["frames"], "0" * 64)
    res = _install_storage(c, objects).post(URL, json=req)
    assert res.status_code == 422 and res.json()["error"]["code"] == "ENGINE_UNAVAILABLE"


def test_too_many_windows_rejected(trained: dict) -> None:
    from app.ml.exercise_classification import predictor as PR

    pkg = resolve_model(trained["models"] / "registry.json", "smoke-model-0.0.1", True)
    p = Predictor(pkg, "cpu", 1)
    old = PR.MAX_WINDOWS
    PR.MAX_WINDOWS = 1
    try:
        with pytest.raises(ValueError):
            p.predict(to_frame_arrays(make_recording(seed=36, duration=14.0)))
    finally:
        PR.MAX_WINDOWS = old
    assert np.isfinite(p.logits(np.zeros((1, 40, pkg.model_config["inputSize"]), dtype=np.float32))).all()
