"""PR마다 도는 가벼운 점검(모델 추론·LLM 없음, 몇 초).

  python -m evaluation.smoke

- Dataset Registry: 저장소에 있는 파일의 체크섬이 맞는지. 내려받아 쓰는 자료는 없으면 없다고 표시한다.
- 결과 파일: 필수 항목, 상태 규칙(실행하지 않은 항목에 수치가 없을 것), runId와 파일 이름 일치, 등록된 데이터셋인지.
- 배포 기준 모델이 승격 기준을 지금도 통과하는지.
성능 수치를 새로 재지 않는다. 전체 측정은 .github/workflows/evaluation.yml(수동 실행)과 로컬에서 한다.
"""

from __future__ import annotations

import json
import sys

from evaluation.common.datasets import load_registry, validate
from evaluation.common.env import AI_ROOT
from evaluation.common.result import REQUIRED, RESULTS, STATUSES, canonical_hash, load_results
from evaluation.mlops.gate import evaluate_gate
from evaluation.summary import OUT, render

MODELS = AI_ROOT / "models" / "exercise_classification"
SYNTHETIC_LOAD = "synthetic-load"


def check_results() -> tuple[int, list[str]]:
    r0 = load_registry()
    reg = {(d["datasetId"], d["version"]) for d in r0["datasets"]}
    reg |= {(g["generatorId"], g["version"]) for g in r0["generators"]}  # seed로 매번 만드는 합성 자료
    n, bad = 0, []
    for p in sorted(RESULTS.rglob("*.json")):
        r = json.loads(p.read_text(encoding="utf-8"))
        if "runId" not in r or "derived" in p.parts:
            continue
        n += 1
        e = [f"missing {k}" for k in REQUIRED if k not in r]
        if not e:
            if r["runId"] != p.stem:
                e.append("runId differs from file name")
            if r["status"] not in STATUSES or (r["status"] != "COMPLETED" and (r["metrics"] or not r.get("reason"))):
                e.append("status rule")
            if canonical_hash(r["config"]) != r["configHash"] and r["dataset"]["datasetId"] != SYNTHETIC_LOAD:
                e.append("configHash")
            ds = r["dataset"]
            # 여러 묶음을 합쳐 쓴 평가는 버전을 "+"로 잇는다. 묶음마다 등록돼 있어야 한다
            if ds is not None and any((ds["datasetId"], v) not in reg for v in ds["version"].split("+")):
                e.append(f"unregistered dataset {ds['datasetId']} {ds['version']}")
        bad += [f"{p.name}: {x}" for x in e]
    return n, bad


def main() -> int:
    data = validate(load_registry())
    n, bad = check_results()
    bad += [
        f"dataset {d['datasetId']} {d['version']}: {d['state']}"
        for d in data
        if d["state"] not in ("VERIFIED", "MISSING_LOCALLY")
    ]
    if not OUT.exists() or OUT.read_text(encoding="utf-8") != render():
        bad.append("evaluation summary is stale: run python -m evaluation.summary")
    dep = json.loads((MODELS / "registry.json").read_text(encoding="utf-8"))["deployment"]
    current = dep["current"]
    # 배포 기록이 가리키는 결과 파일을 지금 기준으로 다시 비교한다(기록에 적힌 '통과'를 믿지 않는다)
    last = next((h for h in reversed(dep["history"]) if h["to"] == current and h["gate"]), None)
    runs = {r["runId"]: r for r in load_results(RESULTS / "classification")}
    gate = (
        evaluate_gate(runs[last["gate"]["baselineRun"]], runs[last["gate"]["candidateRun"]])
        if last
        else {"passed": False}
    )
    bad += [] if gate["passed"] else [f"deployed model {current} fails the promotion gate"]
    print(
        json.dumps(
            {
                "datasets": {d["state"]: sum(x["state"] == d["state"] for x in data) for d in data},
                "resultFiles": n,
                "deployedModel": current,
                "gatePassed": gate["passed"],
                "problems": bad,
            },
            ensure_ascii=False,
            indent=1,
        )
    )
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
