"""STEP 17 동시 실행 측정: Copilot 실행(실제 LLM)과 기존 AI 작업이 서로를 얼마나 늦추는지 본다(문서 150).

  python scripts/concurrency_agent.py --out ../../docs/assets/step17/benchmarks/concurrency.json

STEP 16의 측정 틀(concurrency_knowledge.py)에 `agent`와 `rerank` 역할을 더한 것이다. 역할마다 별도 프로세스로 돈다.
Copilot은 실제 Graph와 실제 로컬 LLM을 쓰고, 기록 조회는 메모리의 합성 기록이 대신한다(DB·HTTP 시간 제외).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections.abc import Callable
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]

import concurrency_knowledge as ck  # noqa: E402

REQUEST = "최근 기록을 바탕으로 다음 상담에 필요한 내용을 정리해 줘."


def agent_role() -> Callable[[], object]:
    from app.agents.evaluation import systems
    from app.agents.evaluation.records import RecordGateway, load
    from app.llm.model_registry import load_manifest
    from app.llm.providers import OllamaProvider

    provider = OllamaProvider(ck.LLM_URL, load_manifest()[ck.LLM_ID], timeout_s=900)
    data = load("records_v1.json")

    def once() -> None:
        g = RecordGateway(REQUEST, data["profiles"]["full"], data["documents"])
        r = systems.multi_agent(provider, g, systems.Meter())
        if r["error"] or not any(c["origin"] == "LLM" for c in r["claims"]):
            raise SystemExit(f"Copilot 실패: {r['error']}")

    return once


def rerank_role() -> Callable[[], object]:
    from app.rag.model_registry import resolve
    from app.rag.reranking.provider import LocalReranker
    from scripts.evaluate_knowledge_retrieval import MODELS

    rr = LocalReranker(resolve("mmarco-mminilmv2-l12", "RERANKER"), MODELS, 2)
    ps = ck.passages(20)
    return lambda: rr.score(ck.QUESTION, ps)


ck.ROLES |= {"agent": agent_role, "rerank": rerank_role}
ck.LONG.add("agent")
ck.__file__ = __file__  # 하위 프로세스가 이 파일을 실행하게 한다
SHORT = ("posture", "classifier", "embed", "rerank")
SCENARIOS = {
    "agent": ["agent"],
    **{s: [s] for s in SHORT},
    "stt": ["stt"],
    "soap": ["soap"],
    "agent+stt": ["agent", "stt"],
    **{f"agent+{s}": ["agent", s] for s in SHORT},
    "soap+agent": ["soap", "agent"],
}


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--role")
    p.add_argument("--dir", type=Path)
    p.add_argument("--delay", type=float, default=0)
    p.add_argument("--out", type=Path)
    p.add_argument("--seconds", type=float, default=12.0)
    p.add_argument("--only", default=",".join(SCENARIOS))
    a = p.parse_args()
    if a.role:
        ck.child(a.role, a.dir, float(os.environ.get("AGENT_DELAY", 0)) if a.role == "agent" else a.delay)
        return
    res = json.loads(a.out.read_text(encoding="utf-8")) if a.out.exists() else {"scenarios": {}}
    res |= {
        "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "note": "시나리오마다 1회. 역할별 별도 프로세스, 모델당 2스레드, 합성 데이터. soap+agent는 치료 일지 생성 3초 뒤 Copilot 시작",
    }
    for s in a.only.split(","):
        roles = SCENARIOS[s]
        os.environ["AGENT_DELAY"] = "3" if "soap" in roles else "0"
        if "agent" in roles:
            ck.reset_llm(8192)  # 앞 시나리오의 Prompt 캐시를 비운다(적재 시간은 측정에서 뺀다)
        res["scenarios"][s] = ck.scenario(roles, a.seconds)
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(s, json.dumps(res["scenarios"][s]), flush=True)


if __name__ == "__main__":
    main()
