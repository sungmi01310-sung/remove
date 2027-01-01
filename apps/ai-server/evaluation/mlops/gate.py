"""모델 승격 검사와 되돌리기. 레지스트리는 기존 models/exercise_classification/registry.json 하나만 쓴다.

기준은 gate_criteria.json에 있다. 기준 모델과 후보를 같은 데이터·같은 분할에서 잰 결과 파일로만 비교하며,
사람이 수치를 직접 넣는 입력은 없다. 통과해도 상태(EXPERIMENTAL)는 바뀌지 않는다. 합성 데이터로만 학습한
모델은 check_promotion이 DEMO_APPROVED·ACTIVE를 계속 막는다.
"""

from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path
from typing import Any

from app.ml.exercise_classification.package import load_registry, verify_package
from evaluation.common.env import AI_ROOT
from evaluation.common.result import comparable, flatten

CRITERIA = Path(__file__).with_name("gate_criteria.json")
REGISTRY = AI_ROOT / "models" / "exercise_classification" / "registry.json"


def evaluate_gate(base: dict[str, Any], cand: dict[str, Any], criteria: dict[str, Any] | None = None) -> dict[str, Any]:
    c = criteria or json.loads(CRITERIA.read_text(encoding="utf-8"))
    b, n = flatten(base["metrics"]), flatten(cand["metrics"])
    checks = [
        {"check": "SAME_TEST_CONDITIONS", "passed": not comparable(base, cand), "detail": comparable(base, cand)},
        {
            "check": "NO_LEAKAGE",
            "passed": bool(cand.get("leakage"))
            and all(v == 0 for k, v in flatten(cand["leakage"]).items() if k != "nearDuplicateThreshold"),
            "detail": cand.get("leakage"),
        },
    ]
    for r in c["metrics"]:
        v, ref = n.get(r["metric"]), b.get(r["metric"])
        limit = r.get("limit")
        if "maxDrop" in r:
            limit = None if ref is None else ref - r["maxDrop"]
        if "maxIncrease" in r:
            limit = None if ref is None else ref + r["maxIncrease"]
        ok = v is not None and limit is not None and (v >= limit if r["direction"] == "min" else v <= limit)
        checks.append(
            {
                "check": r["metric"],
                "direction": r["direction"],
                "limit": limit,
                "value": v,
                "baseline": ref,
                "passed": ok,
            }
        )
    return {
        "criteriaVersion": c["version"],
        "baselineRun": base["runId"],
        "candidateRun": cand["runId"],
        "checks": checks,
        "passed": all(x["passed"] for x in checks),
    }


def _write(path: Path, reg: dict[str, Any]) -> None:
    """임시 파일에 쓰고 바꿔 넣는다(중간에 끊겨도 이전 레지스트리가 남는다)."""
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(reg, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def activate(model_id: str, gate: dict[str, Any], path: Path = REGISTRY) -> dict[str, Any]:
    if not gate["passed"]:
        raise ValueError("GATE_NOT_PASSED")
    return _switch(model_id, "ACTIVATE", path, {k: gate[k] for k in ("criteriaVersion", "baselineRun", "candidateRun")})


def rollback(path: Path = REGISTRY) -> dict[str, Any]:
    prev = (load_registry(path).get("deployment") or {}).get("previous")
    if not prev:
        raise ValueError("NO_PREVIOUS_MODEL")
    return _switch(prev, "ROLLBACK", path, None)


def _switch(model_id: str, action: str, path: Path, gate: dict[str, Any] | None) -> dict[str, Any]:
    reg = load_registry(path)
    entry = next((m for m in reg["models"] if m["modelId"] == model_id), None)
    if entry is None:
        raise ValueError("MODEL_NOT_REGISTERED")
    verify_package(path.parent / entry["path"], entry["packageChecksum"])  # 바꾸기 전에 파일 무결성 확인
    dep = reg.get("deployment") or {"current": None, "previous": None, "history": []}
    now = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
    dep["history"].append({"at": now, "action": action, "from": dep["current"], "to": model_id, "gate": gate})
    dep["previous"], dep["current"] = dep["current"], model_id
    reg["deployment"] = dep
    _write(path, reg)
    return dep
