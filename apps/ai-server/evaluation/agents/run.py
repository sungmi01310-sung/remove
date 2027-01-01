"""Agent 평가를 공통 결과 형식으로 남긴다. 채점은 STEP 17 도구(scripts/evaluate_agent.py)를 그대로 쓴다.

  python -m evaluation.agents.run recorded          STEP 17에서 저장한 LLM 출력을 지금 코드로 다시 채점
  python -m evaluation.agents.run live --split dev  제품 구조(D)를 실제 LLM으로 다시 실행해 채점

규칙 분류(RULE)와 고정 Workflow(C)는 LLM이 없어 매번 지금 코드로 다시 실행한다.
test 시나리오는 STEP 17에서 이미 썼다. 회귀 확인에만 쓰고 이 결과로 규칙이나 프롬프트를 고치지 않는다.
"""

from __future__ import annotations

import argparse
import tempfile
from pathlib import Path

from app.agents.evaluation.records import load
from evaluation.common.datasets import dataset_ref
from evaluation.common.result import EvalResult, canonical_hash
from scripts import evaluate_agent as ev

LIMITS = [
    "합성 요청과 합성 기록이다. 기록 조회는 메모리 Gateway가 대신하며 NestJS·DB 시간은 들어 있지 않다.",
    "시나리오를 만든 쪽과 규칙을 만든 쪽이 같다. 낯선 표현에서는 더 낮을 수 있다.",
]


def split_name(split: str) -> str:
    return "dev" if split == "dev" else "test-REGRESSION"


def slim(d: dict) -> dict:
    """혼동 행렬 등 큰 값은 그대로 두되 질문 본문이 없음을 보장한다(시나리오 ID만 남는다)."""
    return {k: v for k, v in d.items() if k != "failures"} | {
        "failedScenarioIds": [f["scenarioId"] for f in d.get("failures", [])]
    }


def write(name: str, split: str, config: dict, metrics: dict, n: int, **kw: object) -> None:
    EvalResult(
        engine="agent",
        name=f"{name}-{split}",
        dataset=dataset_ref("agent-tasks-ko", "v1", split_name(split)),
        config=config,
        metrics=metrics,
        sample_count=n,
        limitations=LIMITS,
        **kw,  # type: ignore[arg-type]
    ).write()


def planning(split: str, body: dict, model: str) -> None:
    rows = [s for s in body["scenarios"] if s["split"] == split]
    recorded = {r["scenarioId"]: r for r in ev.read(ev.RESULTS / f"plan-{model}.jsonl")}
    for mode in ("RULE", "LLM", "HYBRID"):
        m = ev.plan_scores(ev.plans(rows, None if mode == "RULE" else recorded, mode))
        write(
            f"planning-{mode.lower()}",
            split,
            {"mode": mode, "model": None if mode == "RULE" else model, "llmOutput": "STEP17_RECORDED"},
            m,
            len(rows),
            model_version=None if mode == "RULE" else model,
        )
        print(split, mode, m["intent"]["accuracy"], m["intent"]["macroF1"], m["tools"]["f1"], m["llmShare"])


def structures(split: str, body: dict, data: dict, model: str, root: Path, origin: str, only: str = "ABCD") -> None:
    tasks = {s["scenarioId"]: s for s in body["scenarios"]}
    subset = set(body["endToEndSubset"][split])
    for system in only:
        p = root / (f"run-C-{split}.jsonl" if system == "C" else f"run-{system}-{model}-{split}.jsonl")
        rows = [r for r in ev.read(p) if r["scenarioId"] in subset]
        if not rows:
            continue
        m = slim(ev.run_scores(rows, tasks, data))
        lat = {"runMs": {"p50": m.pop("p50Ms"), "p95": m.pop("p95Ms"), "n": len(rows)}}
        write(
            f"structure-{system.lower()}-{origin.lower()}",
            split,
            {
                "system": {"A": "PLAIN_LLM", "B": "SINGLE_AGENT", "C": "FIXED_WORKFLOW", "D": "MULTI_AGENT"}[system],
                "model": None if system == "C" else model,
                "execution": "CURRENT_CODE" if system == "C" else origin,
                "rowsHash": canonical_hash(rows),
            },
            m,
            len(rows),
            model_version=None if system == "C" else model,
            latency=lat,
        )
        print(split, system, origin, m["taskSuccess"], m["factF1"], m["averageLlmCalls"], lat["runMs"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=("recorded", "live"))
    ap.add_argument("--split", choices=("dev", "test"), nargs="+", default=["dev", "test"])
    ap.add_argument("--model", default=ev.MODELS[0])
    ap.add_argument("--base-url", default="http://127.0.0.1:11435")
    a = ap.parse_args()
    body, data = load("tasks_v1.json"), load("records_v1.json")
    source = ev.RESULTS
    with tempfile.TemporaryDirectory() as tmp:
        for split in a.split:
            if a.cmd == "recorded":
                planning(split, body, a.model)
            for system in "C" if a.cmd == "recorded" else "D":
                ev.RESULTS = Path(tmp)
                ns = argparse.Namespace(system=system, model=a.model, split=split, base_url=a.base_url, limit=None)
                ev.cmd_run(ns)
                ev.RESULTS = source
            if a.cmd == "recorded":
                structures(split, body, data, a.model, source, "STEP17_RECORDED", "ABD")
                structures(split, body, data, a.model, Path(tmp), "CURRENT_CODE", "C")
            else:
                structures(split, body, data, a.model, Path(tmp), "CURRENT_CODE", "D")


if __name__ == "__main__":
    main()
