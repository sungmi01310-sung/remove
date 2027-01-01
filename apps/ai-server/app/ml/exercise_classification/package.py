"""모델 패키지·레지스트리 검증(PyTorch 없이 실행 가능 — 가중치 로드는 predictor.py).

패키지(models/exercise_classification/<modelId>/):
    weights.pt                    state_dict만(torch.load(weights_only=True)로 로드, 임의 Pickle 객체 실행 안 함)
    model-config.json             구조·Hyperparameter
    class-mapping.json            학습 클래스 순서
    feature-schema.json           Feature 이름·순서·차원·schemaHash
    preprocessing-config.json     Sequence 설정·Feature set
    normalization-statistics.json Train으로 fit한 평균·표준편차(hash 포함)
    decision-config.json          Validation으로 정한 판정 기준 + Temperature
    model-metadata.json           출처·데이터셋·실험·상태
    evaluation-summary.json       평가 요약(개인정보 없음)
    checksums.json                위 파일들의 SHA-256
레지스트리(registry.json)는 패키지별 checksums.json의 SHA-256(packageChecksum)과 상태를 기록한다.
체크섬은 무결성만 보장한다 — 신뢰는 저장소에 커밋된 레지스트리·서버 설정 경로로 한정한다(외부 업로드 경로 없음).

상태(promotionStatus): TRAINED → EVALUATED → EXPERIMENTAL / DEMO_APPROVED / ACTIVE, DEPRECATED, REJECTED.
- ACTIVE는 서비스에서 선택 가능한 배포 모델이라는 뜻일 뿐 임상 검증 모델이 아니다.
- trainingDataSource에 SYNTHETIC만 있는 모델은 DEMO_APPROVED·ACTIVE가 될 수 없다(승격·로드 모두 차단).
- EXPERIMENTAL 모델은 개발·테스트 환경에서 명시적으로 허용할 때만 로드한다.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

from app.ml.exercise_classification.constants import CLASS_CODES, CLASS_MAPPING_HASH, FEATURE_VERSION
from app.ml.exercise_classification.decision import DecisionThresholds
from app.ml.exercise_classification.normalization import Normalizer
from app.ml.exercise_classification.sequences import feature_schema
from app.ml.exercise_classification.unknown import UnknownDetector

PACKAGE_FILES = (
    "weights.pt",
    "model-config.json",
    "class-mapping.json",
    "feature-schema.json",
    "preprocessing-config.json",
    "normalization-statistics.json",
    "decision-config.json",
    "model-metadata.json",
    "evaluation-summary.json",
)
ONNX_FILE = "model.onnx"  # 선택 파일. weights.pt에서 변환하며 있으면 checksums.json에 함께 기록한다
SUPPORTED_ARCHITECTURE_VERSIONS = ("1.0.0",)
STATUSES = ("TRAINED", "EVALUATED", "EXPERIMENTAL", "DEMO_APPROVED", "ACTIVE", "DEPRECATED", "REJECTED")
CURRENT = "registry:current"
SERVABLE = ("ACTIVE", "DEMO_APPROVED")
REAL_SOURCES = ("CONSENTED_DEMO", "LICENSED_PUBLIC_DATASET")


class ModelUnavailable(Exception):
    """모델을 사용할 수 없음(결과 미생성). code는 작업 실패 사유로 기록된다."""

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}")
        self.code = code
        self.detail = detail


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


@dataclass(frozen=True)
class VerifiedPackage:
    model_id: str
    directory: Path
    package_checksum: str
    weights_checksum: str
    model_config: dict
    feature_schema: dict
    preprocessing: dict
    normalizer: Normalizer
    thresholds: DecisionThresholds
    temperature: float
    calibration_status: str
    metadata: dict
    evaluation: dict
    status: str
    unknown_detector: UnknownDetector | None = None
    onnx_path: Path | None = None


def is_synthetic_only(metadata: dict) -> bool:
    sources = set(metadata.get("trainingDataSource") or [])
    return not sources or not (sources & set(REAL_SOURCES))


def check_promotion(metadata: dict, target: str) -> list[str]:
    """승격 가능 여부 사유 목록(빈 목록 = 가능). 자동 승격은 없고 개발자 명시 실행 + 이 검사 통과가 필요."""
    reasons: list[str] = []
    if target not in STATUSES:
        return ["UNKNOWN_STATUS"]
    if target in SERVABLE:
        if is_synthetic_only(metadata):
            reasons.append("SYNTHETIC_ONLY_MODEL_CANNOT_BE_SERVED_AS_" + target)
        ev = metadata.get("evaluationStatus")
        if ev not in ("EVALUATED_PARTICIPANT_INDEPENDENT",):
            reasons.append("PARTICIPANT_INDEPENDENT_EVALUATION_REQUIRED")
        if not metadata.get("leakageChecksPassed"):
            reasons.append("LEAKAGE_CHECKS_REQUIRED")
        if not metadata.get("unknownMotionEvaluated"):
            reasons.append("UNKNOWN_MOTION_EVALUATION_REQUIRED")
    return reasons


def verify_package(directory: Path, expected_package_checksum: str | None = None) -> VerifiedPackage:
    if not directory.is_dir():
        raise ModelUnavailable("MODEL_ARTIFACT_MISSING", str(directory.name))
    checks_path = directory / "checksums.json"
    if not checks_path.is_file():
        raise ModelUnavailable("MODEL_ARTIFACT_MISSING", "checksums.json")
    pkg_sum = sha256_file(checks_path)
    if expected_package_checksum is not None and pkg_sum != expected_package_checksum:
        raise ModelUnavailable("MODEL_CHECKSUM_MISMATCH", "checksums.json")
    checks = _json(checks_path)
    for name in PACKAGE_FILES:
        p = directory / name
        if not p.is_file():
            raise ModelUnavailable("MODEL_ARTIFACT_MISSING", name)
        if checks.get(name) != sha256_file(p):
            raise ModelUnavailable("MODEL_CHECKSUM_MISMATCH", name)
    onnx_path = directory / ONNX_FILE if ONNX_FILE in checks else None
    if onnx_path is not None and not onnx_path.is_file():
        raise ModelUnavailable("MODEL_ARTIFACT_MISSING", ONNX_FILE)
    if onnx_path is not None and checks[ONNX_FILE] != sha256_file(onnx_path):
        raise ModelUnavailable("MODEL_CHECKSUM_MISMATCH", ONNX_FILE)

    cfg = _json(directory / "model-config.json")
    cm = _json(directory / "class-mapping.json")
    fs = _json(directory / "feature-schema.json")
    pre = _json(directory / "preprocessing-config.json")
    meta = _json(directory / "model-metadata.json")
    ev = _json(directory / "evaluation-summary.json")
    dec = _json(directory / "decision-config.json")

    if cfg.get("architectureVersion") not in SUPPORTED_ARCHITECTURE_VERSIONS:
        raise ModelUnavailable("UNSUPPORTED_MODEL_VERSION", str(cfg.get("architectureVersion")))
    if tuple(cm.get("classes", [])) != CLASS_CODES or cm.get("classMappingHash") != CLASS_MAPPING_HASH:
        raise ModelUnavailable("CLASS_MAPPING_MISMATCH")
    if cfg.get("numClasses") != len(CLASS_CODES):
        raise ModelUnavailable("CLASS_MAPPING_MISMATCH", "numClasses")
    if fs.get("featureVersion") != FEATURE_VERSION:
        raise ModelUnavailable("FEATURE_SCHEMA_MISMATCH", "featureVersion")
    runtime = feature_schema(fs["featureSet"], fs.get("sequence"))
    if runtime["schemaHash"] != fs.get("schemaHash") or runtime["names"] != fs.get("names"):
        raise ModelUnavailable("FEATURE_SCHEMA_MISMATCH", "schemaHash")
    if cfg.get("inputSize") != fs["dimension"]:
        raise ModelUnavailable("FEATURE_SCHEMA_MISMATCH", "inputSize")
    try:
        norm = Normalizer.from_json(_json(directory / "normalization-statistics.json"))
    except (KeyError, ValueError) as exc:
        raise ModelUnavailable("NORMALIZER_MISMATCH", str(exc)) from exc
    if list(norm.feature_names) != fs["names"]:
        raise ModelUnavailable("NORMALIZER_MISMATCH", "feature names")
    if pre.get("featureSet") != fs["featureSet"]:
        raise ModelUnavailable("FEATURE_SCHEMA_MISMATCH", "featureSet")
    status = str(meta.get("promotionStatus"))
    if status not in STATUSES:
        raise ModelUnavailable("UNSUPPORTED_MODEL_VERSION", "status")
    if status in SERVABLE and is_synthetic_only(meta):
        raise ModelUnavailable("SYNTHETIC_MODEL_NOT_SERVABLE")
    return VerifiedPackage(
        model_id=str(meta["modelId"]),
        directory=directory,
        package_checksum=pkg_sum,
        weights_checksum=checks["weights.pt"],
        model_config=cfg,
        feature_schema=fs,
        preprocessing=pre,
        normalizer=norm,
        thresholds=DecisionThresholds.from_json(dec["thresholds"]),
        temperature=float(dec.get("temperature", 1.0)),
        calibration_status=str(dec.get("calibrationStatus", "NOT_CALIBRATED")),
        metadata=meta,
        evaluation=ev,
        status=status,
        unknown_detector=UnknownDetector.from_json(dec.get("unknownDetector")),
        onnx_path=onnx_path,
    )


def load_registry(registry_path: Path) -> dict:
    if not registry_path.is_file():
        return {"registryVersion": "1", "models": []}
    return _json(registry_path)


def resolve_model(registry_path: Path, model_id: str | None, allow_experimental: bool) -> VerifiedPackage:
    """서버 설정으로 지정한 모델 하나를 검증해 반환. 지정이 없거나 정책상 불가면 ModelUnavailable."""
    if not model_id:
        raise ModelUnavailable("MODEL_NOT_CONFIGURED")
    reg = load_registry(registry_path)
    if model_id == CURRENT:  # 승격·되돌리기 CLI가 바꾸는 값(cli model:activate, model:rollback)
        model_id = (reg.get("deployment") or {}).get("current")
        if not model_id:
            raise ModelUnavailable("MODEL_NOT_CONFIGURED")
    entry = next((m for m in reg.get("models", []) if m.get("modelId") == model_id), None)
    if entry is None:
        raise ModelUnavailable("MODEL_NOT_REGISTERED", model_id)
    status = entry.get("promotionStatus")
    if status in ("DEPRECATED", "REJECTED", "TRAINED", "EVALUATED"):
        raise ModelUnavailable("MODEL_NOT_PROMOTED", str(status))
    if status == "EXPERIMENTAL" and not allow_experimental:
        raise ModelUnavailable("EXPERIMENTAL_MODEL_NOT_ALLOWED")
    pkg = verify_package(registry_path.parent / entry["path"], entry.get("packageChecksum"))
    if pkg.status != status or pkg.model_id != model_id:
        raise ModelUnavailable("MODEL_REGISTRY_MISMATCH")
    return pkg
