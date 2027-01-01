"""선택된 모델 → 모델 패키지 + 레지스트리 등록.

- 가중치는 state_dict만 저장(weights.pt). 구조는 model-config.json으로 명시한다.
- Synthetic 데이터로만 학습한 모델은 EXPERIMENTAL로만 등록한다(DEMO_APPROVED·ACTIVE 불가 — package.check_promotion).
- 학습 직후 자동 승격하지 않는다. 승격은 cli model:promote(개발자 명시 실행 + 정책 검사)로만.
"""

from __future__ import annotations

import datetime as dt
import json
import shutil
from pathlib import Path

import torch

from app.ml.exercise_classification.constants import CLASS_CODES, CLASS_MAPPING_HASH, FEATURE_VERSION
from app.ml.exercise_classification.package import (
    ONNX_FILE,
    PACKAGE_FILES,
    is_synthetic_only,
    sha256_file,
    verify_package,
)
from app.ml.exercise_classification.sequences import feature_schema

MODELS_ROOT = Path(__file__).resolve().parents[3] / "models" / "exercise_classification"
REGISTRY_PATH = MODELS_ROOT / "registry.json"
CURVE_KEYS = (
    "epoch",
    "trainLoss",
    "validationLoss",
    "trainAccuracy",
    "validationAccuracy",
    "trainMacroF1",
    "validationMacroF1",
    "learningRate",
    "elapsedTimeSeconds",
)


def _w(path: Path, obj: object) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


def write_package(
    cfg: dict,
    sel: dict,
    evaluation: dict,
    summary: dict,
    data,
    temperature: float,
    thresholds,
    env: dict,
    *,
    unknown_detector: dict | None = None,
    onnx: Path | None = None,
) -> dict:  # type: ignore[no-untyped-def]
    pcfg = cfg["package"]
    model_id = pcfg["modelId"]
    out = MODELS_ROOT / model_id
    if out.exists():
        raise FileExistsError(f"model package already exists: {model_id} (새 버전 ID를 사용하세요)")
    out.mkdir(parents=True)
    res = sel["result"]
    torch.save(sel["train"].best_state, out / "weights.pt")
    _w(out / "model-config.json", sel["train"].model_config)
    _w(out / "class-mapping.json", {"classes": list(CLASS_CODES), "classMappingHash": CLASS_MAPPING_HASH})
    seq = {**cfg.get("sequence", {})}
    fs = feature_schema(sel["fs"], seq)
    _w(out / "feature-schema.json", fs)
    _w(
        out / "preprocessing-config.json",
        {
            "featureSet": sel["fs"],
            "featureVersion": FEATURE_VERSION,
            "sequence": fs["sequence"],
            "coordinate": "2D image landmarks (World Landmark 미사용)",
        },
    )
    _w(out / "normalization-statistics.json", sel["norm"].to_json())
    _w(
        out / "decision-config.json",
        {
            "thresholds": thresholds.to_json(),
            "temperature": round(temperature, 6),
            "calibrationStatus": "TEMPERATURE_SCALED_ON_VALIDATION",
            "aggregationRule": "MEAN_WINDOW_PROBABILITY_WITH_MAJORITY_AGREEMENT",
            **({"unknownDetector": unknown_detector} if unknown_detector else {}),
        },
    )
    m = data.manifest
    sources = sorted(m["sourceDistribution"])
    meta = {
        "modelId": model_id,
        "modelName": pcfg.get("modelName", "remove-exercise-classifier"),
        "modelVersion": pcfg["modelVersion"],
        "architecture": sel["train"].model_config["architecture"],
        "trainingRunId": f"{summary['batchId']}/{res['id']}",
        "trainingDatasetVersion": m["datasetVersion"],
        "datasetManifestHash": m["checksum"],
        "splitManifestHash": data.split["splitManifestHash"],
        "featureVersion": FEATURE_VERSION,
        "featureSet": sel["fs"],
        "featureSchemaHash": fs["schemaHash"],
        "normalizationConfigHash": sel["norm"].to_json()["hash"],
        "classMappingHash": CLASS_MAPPING_HASH,
        "trainingDataSource": sources,
        "participantIndependent": data.split["participantIndependent"],
        "participants": summary["participants"],
        "recordings": summary["recordings"],
        "windows": summary["windows"],
        "parameterCount": res["parameterCount"],
        "evaluationStatus": "EVALUATED_SYNTHETIC_ONLY"
        if set(sources) == {"SYNTHETIC"}
        else (
            "EVALUATED_PARTICIPANT_INDEPENDENT"
            if data.split["participantIndependent"]
            else "EVALUATED_RECORDING_LEVEL_ONLY"
        ),
        "leakageChecksPassed": True,
        "unknownMotionEvaluated": evaluation["unknownMotion"].get("status") == "EVALUATED",
        "realHumanEvaluation": "NOT_PERFORMED" if set(sources) == {"SYNTHETIC"} else "PERFORMED",
        "trainingEnvironment": env,
        "createdAt": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "promotionStatus": "EXPERIMENTAL",
        "approvalNote": "SYNTHETIC TRAINING ONLY — NOT VALIDATED FOR REAL HUMAN MOTION CLASSIFICATION"
        if is_synthetic_only({"trainingDataSource": sources})
        else "개발 데모 평가용",
    }
    _w(out / "model-metadata.json", meta)
    ev = {
        "selectedExperiment": evaluation["selectedExperiment"],
        "selectionMetric": evaluation["selectionMetric"],
        "testWindow": {
            k: evaluation["window"][k]
            for k in (
                "sampleCount",
                "accuracy",
                "macroPrecision",
                "macroRecall",
                "macroF1",
                "weightedF1",
                "perClass",
                "confusionMatrix",
                "missingClasses",
            )
        },
        "testRecording": {k: evaluation["recording"].get(k) for k in ("recordingCount", "accuracy", "macroF1")},
        "testParticipant": {k: evaluation["participant"][k] for k in ("accuracyMin", "accuracyMax", "accuracyStd")},
        "testCaptureView": evaluation["captureView"]["groups"],
        "calibration": evaluation["calibration"],
        "thresholds": evaluation["thresholds"],
        "acceptance": evaluation["acceptance"],
        "unknownMotion": evaluation["unknownMotion"],
        "reproducibility": evaluation.get("reproducibility"),
        # 선택 모델의 Epoch별 학습 기록(Learning Curve 화면용 — 실제 학습 결과)
        "learningCurve": [{k: h[k] for k in CURVE_KEYS} for h in sel["train"].history],
        "testRecordingConfusion": evaluation["recording"].get("confusionMatrix"),
        "experiments": summary["experiments"],
        "dataSources": sources,
        "note": "평가 수치는 Synthetic 데이터에서 측정한 값이며 실제 사람 운동 분류 성능이 아니다."
        if set(sources) == {"SYNTHETIC"}
        else "",
    }
    _w(out / "evaluation-summary.json", ev)
    files = list(PACKAGE_FILES)
    if onnx is not None:
        shutil.copyfile(onnx, out / ONNX_FILE)
        files.append(ONNX_FILE)
    _w(out / "checksums.json", {name: sha256_file(out / name) for name in files})
    pkg_sum = sha256_file(out / "checksums.json")
    verify_package(out, pkg_sum)  # 쓴 직후 검증
    reg = (
        json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
        if REGISTRY_PATH.is_file()
        else {"registryVersion": "1", "models": []}
    )
    reg["models"] = [x for x in reg["models"] if x["modelId"] != model_id] + [
        {
            "modelId": model_id,
            "modelVersion": pcfg["modelVersion"],
            "path": model_id,
            "architecture": meta["architecture"],
            "packageChecksum": pkg_sum,
            "weightsChecksum": sha256_file(out / "weights.pt"),
            "promotionStatus": "EXPERIMENTAL",
            "trainingDataSource": sources,
            "registeredAt": meta["createdAt"],
        }
    ]
    _w(REGISTRY_PATH, reg)
    return {"modelId": model_id, "packageChecksum": pkg_sum, "path": str(out)}
