"""모델 패키지·레지스트리 검증(가중치 로드 없이): 누락·체크섬·스키마·클래스 매핑·구조 버전·승격 정책."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from app.ml.exercise_classification.constants import CLASS_CODES, CLASS_MAPPING_HASH, FEATURE_VERSION
from app.ml.exercise_classification.decision import DecisionThresholds
from app.ml.exercise_classification.normalization import Normalizer
from app.ml.exercise_classification.package import (
    PACKAGE_FILES,
    ModelUnavailable,
    check_promotion,
    resolve_model,
    sha256_file,
    verify_package,
)
from app.ml.exercise_classification.sequences import feature_schema


def _w(p: Path, o: object) -> None:
    p.write_text(json.dumps(o), encoding="utf-8")


def make_package(
    root: Path, model_id: str = "m-test-1", status: str = "EXPERIMENTAL", sources: list[str] | None = None
) -> Path:
    d = root / model_id
    d.mkdir(parents=True)
    fs = feature_schema("FULL")
    (d / "weights.pt").write_bytes(b"not-a-real-weight-file")  # 이 테스트는 가중치를 로드하지 않는다
    _w(
        d / "model-config.json",
        {
            "architecture": "LSTM",
            "architectureVersion": "1.0.0",
            "inputSize": fs["dimension"],
            "numClasses": 5,
            "projectionSize": 8,
            "hiddenSize": 8,
            "numLayers": 1,
            "dropout": 0.0,
        },
    )
    _w(d / "class-mapping.json", {"classes": list(CLASS_CODES), "classMappingHash": CLASS_MAPPING_HASH})
    _w(d / "feature-schema.json", fs)
    _w(
        d / "preprocessing-config.json",
        {"featureSet": "FULL", "featureVersion": FEATURE_VERSION, "sequence": fs["sequence"]},
    )
    x = np.zeros((1, 2, fs["dimension"]))
    _w(d / "normalization-statistics.json", Normalizer.fit(x, np.ones_like(x, dtype=bool), fs["names"]).to_json())
    _w(d / "decision-config.json", {"thresholds": DecisionThresholds(0.7, 0.2, 0.35).to_json(), "temperature": 1.2})
    _w(
        d / "model-metadata.json",
        {
            "modelId": model_id,
            "modelVersion": "0.0.1",
            "promotionStatus": status,
            "trainingDataSource": sources or ["SYNTHETIC"],
            "trainingDatasetVersion": "t",
            "evaluationStatus": "EVALUATED_SYNTHETIC_ONLY",
        },
    )
    _w(d / "evaluation-summary.json", {})
    _w(d / "checksums.json", {n: sha256_file(d / n) for n in PACKAGE_FILES})
    reg = root / "registry.json"
    r = json.loads(reg.read_text()) if reg.exists() else {"registryVersion": "1", "models": []}
    r["models"].append(
        {
            "modelId": model_id,
            "path": model_id,
            "promotionStatus": status,
            "packageChecksum": sha256_file(d / "checksums.json"),
        }
    )
    _w(reg, r)
    return d


def test_valid_package_resolves(tmp_path: Path) -> None:
    make_package(tmp_path)
    pkg = resolve_model(tmp_path / "registry.json", "m-test-1", allow_experimental=True)
    assert pkg.status == "EXPERIMENTAL" and pkg.temperature == 1.2 and pkg.model_config["inputSize"] == 78


def test_not_configured_unregistered_and_experimental_policy(tmp_path: Path) -> None:
    make_package(tmp_path)
    reg = tmp_path / "registry.json"
    for model_id, allow, code in (
        (None, True, "MODEL_NOT_CONFIGURED"),
        ("nope", True, "MODEL_NOT_REGISTERED"),
        ("m-test-1", False, "EXPERIMENTAL_MODEL_NOT_ALLOWED"),
    ):
        with pytest.raises(ModelUnavailable) as e:
            resolve_model(reg, model_id, allow)
        assert e.value.code == code


def test_missing_artifact_and_checksum_mismatch(tmp_path: Path) -> None:
    d = make_package(tmp_path)
    (d / "normalization-statistics.json").write_text("{}", encoding="utf-8")
    with pytest.raises(ModelUnavailable) as e:
        verify_package(d)
    assert e.value.code == "MODEL_CHECKSUM_MISMATCH"
    (d / "weights.pt").unlink()
    with pytest.raises(ModelUnavailable) as e:
        verify_package(d)
    assert e.value.code == "MODEL_ARTIFACT_MISSING"
    with pytest.raises(ModelUnavailable) as e:
        verify_package(tmp_path / "missing")
    assert e.value.code == "MODEL_ARTIFACT_MISSING"


def _rewrite(d: Path, name: str, obj: object) -> None:
    _w(d / name, obj)
    _w(d / "checksums.json", {n: sha256_file(d / n) for n in PACKAGE_FILES})


def test_schema_class_mapping_and_architecture_mismatch(tmp_path: Path) -> None:
    d = make_package(tmp_path, "a")
    fs = json.loads((d / "feature-schema.json").read_text())
    _rewrite(d, "feature-schema.json", {**fs, "names": fs["names"][::-1]})
    with pytest.raises(ModelUnavailable) as e:
        verify_package(d)
    assert e.value.code == "FEATURE_SCHEMA_MISMATCH"
    d = make_package(tmp_path, "b")
    _rewrite(d, "class-mapping.json", {"classes": list(reversed(CLASS_CODES)), "classMappingHash": CLASS_MAPPING_HASH})
    with pytest.raises(ModelUnavailable) as e:
        verify_package(d)
    assert e.value.code == "CLASS_MAPPING_MISMATCH"
    d = make_package(tmp_path, "c")
    cfg = json.loads((d / "model-config.json").read_text())
    _rewrite(d, "model-config.json", {**cfg, "architectureVersion": "9.9.9"})
    with pytest.raises(ModelUnavailable) as e:
        verify_package(d)
    assert e.value.code == "UNSUPPORTED_MODEL_VERSION"


def test_registry_package_checksum_pins_the_package(tmp_path: Path) -> None:
    d = make_package(tmp_path)
    _rewrite(
        d, "evaluation-summary.json", {"changed": True}
    )  # 파일별 체크섬은 맞게 다시 썼지만 레지스트리 고정값과 다름
    with pytest.raises(ModelUnavailable) as e:
        resolve_model(tmp_path / "registry.json", "m-test-1", True)
    assert e.value.code == "MODEL_CHECKSUM_MISMATCH"


def test_synthetic_model_cannot_be_promoted_or_served_as_active(tmp_path: Path) -> None:
    meta = {
        "trainingDataSource": ["SYNTHETIC"],
        "evaluationStatus": "EVALUATED_SYNTHETIC_ONLY",
        "leakageChecksPassed": True,
        "unknownMotionEvaluated": True,
    }
    assert any("SYNTHETIC_ONLY" in r for r in check_promotion(meta, "ACTIVE"))
    assert any("SYNTHETIC_ONLY" in r for r in check_promotion(meta, "DEMO_APPROVED"))
    assert check_promotion(meta, "EXPERIMENTAL") == []
    real = {
        "trainingDataSource": ["CONSENTED_DEMO"],
        "evaluationStatus": "EVALUATED_PARTICIPANT_INDEPENDENT",
        "leakageChecksPassed": True,
        "unknownMotionEvaluated": True,
    }
    assert check_promotion(real, "DEMO_APPROVED") == []
    assert "UNKNOWN_MOTION_EVALUATION_REQUIRED" in check_promotion({**real, "unknownMotionEvaluated": False}, "ACTIVE")
    d = make_package(tmp_path, "s", status="ACTIVE")  # 메타데이터를 ACTIVE로 바꿔도 Synthetic 전용이면 로드 거부
    with pytest.raises(ModelUnavailable) as e:
        verify_package(d)
    assert e.value.code == "SYNTHETIC_MODEL_NOT_SERVABLE"
