"""Dataset Registry. evaluation/datasets/registry.json이 유일한 목록이다.

파일이 저장소에 있는 데이터셋은 체크섬을 다시 계산해 대조한다. 내려받아 쓰는 데이터셋(localOnly)은 이 PC에 있을 때만
대조하고, 없으면 MISSING_LOCALLY로 표시한다(있는 것처럼 취급하지 않는다).
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from evaluation.common.env import AI_ROOT
from evaluation.common.result import canonical_hash

REGISTRY = AI_ROOT / "evaluation" / "datasets" / "registry.json"
DATA_TYPES = (
    "SYNTHETIC",
    "TTS_GENERATED",
    "PUBLIC_LICENSED",
    "CONSENTED_VOLUNTEER",
    "MANUAL_FIXTURE",
    "REAL_DEVICE_RECORDING",
)
REQUIRED = (
    "datasetId",
    "version",
    "dataType",
    "engines",
    "source",
    "license",
    "usagePermission",
    "publicationPermission",
    "collectionPurpose",
    "sampleCount",
    "participantCount",
    "labelDefinition",
    "annotationMethod",
    "splitDefinition",
    "localOnly",
    "fileChecksums",
    "createdAt",
    "limitations",
)


def sha256_normalized(path: Path) -> str:
    """텍스트는 줄바꿈을 LF로 맞춰 해시한다(Windows checkout에서 CRLF로 바뀌어도 같은 값)."""
    data = path.read_bytes()
    if path.suffix in {".json", ".md", ".txt", ".csv", ".tsv", ".yaml"}:
        data = data.replace(b"\r\n", b"\n")
    return hashlib.sha256(data).hexdigest()


def load_registry(path: Path = REGISTRY) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def validate(reg: dict, root: Path = AI_ROOT) -> list[dict]:
    seen, out = set(), []
    for d in reg["datasets"]:
        errs = [f"missing:{k}" for k in REQUIRED if k not in d]
        key = (d.get("datasetId"), d.get("version"))
        if key in seen:
            errs.append("duplicate")
        seen.add(key)
        if d.get("dataType") not in DATA_TYPES:
            errs.append("dataType")
        if not d.get("fileChecksums"):
            errs.append("fileChecksums")
        missing = 0
        for rel, expected in (d.get("fileChecksums") or {}).items():
            p = root / rel
            if not p.is_file():
                missing += 1
                if not d.get("localOnly"):
                    errs.append(f"missing file:{rel}")
            elif sha256_normalized(p) != expected:
                errs.append(f"checksum:{rel}")
        state = "INVALID" if errs else "MISSING_LOCALLY" if missing else "VERIFIED"
        out.append({"datasetId": key[0], "version": key[1], "state": state, "errors": errs, "missingFiles": missing})
    return out


def dataset_ref(dataset_id: str, version: str, split: str | None = None) -> dict:
    """결과 파일에 넣을 데이터셋 식별 정보. 등록되지 않았거나 체크섬이 다르면 평가를 시작하지 않는다."""
    reg = load_registry()
    d = next((x for x in reg["datasets"] if (x["datasetId"], x["version"]) == (dataset_id, version)), None)
    if d is None:
        raise KeyError(f"dataset not registered: {dataset_id} {version}")
    state = validate({"datasets": [d]})[0]
    if state["state"] != "VERIFIED":
        raise ValueError(f"dataset not usable: {dataset_id} {version} {state}")
    return {
        "datasetId": dataset_id,
        "version": version,
        "hash": canonical_hash(d["fileChecksums"]),
        "split": split,
        "dataType": d["dataType"],
    }
