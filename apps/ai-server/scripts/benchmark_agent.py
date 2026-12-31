"""STEP 17 성능 측정(문서 150). 결과: docs/assets/step17/benchmarks/*.json

  stack      : 실행 중인 전체 스택(NestJS·Outbox·BullMQ·Worker·FastAPI·PostgreSQL)을 치료사 API로 호출하고 실행 추적에서 구간 시간을 읽는다
  checkpoint : 실제 PostgreSQL Checkpointer의 저장 비용과, 도중에 멈춘 실행을 이어 갈 때 걸리는 시간(Mock LLM)

사람이 검토하는 시간은 어떤 값에도 들어가지 않는다. 요청·기록은 모두 합성 데이터다.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx
import psutil

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.agents.evaluation.grading import percentile  # noqa: E402

OUT = Path(__file__).resolve().parents[3] / "docs" / "assets" / "step17" / "benchmarks"
SPECIALISTS = ("patient_record_agent", "motion_analysis_agent", "consultation_agent", "knowledge_rag_agent")
# 이름: (요청, 환자 선택, LLM 사용 여부)
SCENARIOS = {
    "A 단일 조회(자세 이력)": ("자세 측정값 이력을 보여 줘.", True, False),
    "B 자세·보행 비교": ("자세하고 보행 측정 변화를 같이 비교해 줘.", True, False),
    "C 상담 요약": ("이전 상담 기록을 요약해 줘.", True, True),
    "D 문서 검색": ("정면 자세 촬영 방법을 문서에서 찾아 줘.", False, False),
    "E 상담 준비(여러 기록)": ("최근 기록을 바탕으로 다음 상담에 필요한 내용을 정리해 줘.", True, True),
}
END = {"WAITING_FOR_REVIEW", "COMPLETED", "PARTIAL", "FAILED", "CANCELLED", "EXPIRED", "REJECTED"}


def stats(values: list[float]) -> dict[str, Any]:
    v = [x for x in values if x is not None]
    if not v:
        return {"n": 0, "p50": None, "p95": None, "max": None}
    return {
        "n": len(v),
        "p50": round(percentile(v, 0.5) or 0, 1),
        "p95": round(percentile(v, 0.95) or 0, 1),
        "max": round(max(v), 1),
    }


def ts(value: str) -> float:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000


class Client:
    def __init__(self, base: str, origin: str, email: str, password: str) -> None:
        self.http = httpx.Client(base_url=f"{base}/api/v1", headers={"origin": origin}, timeout=60)
        csrf = self.get("/auth/csrf")["csrfToken"]
        body = {"email": email, "password": password}
        self.http.post("/auth/login", json=body, headers={"x-csrf-token": csrf}).raise_for_status()

    def get(self, path: str) -> Any:
        r = self.http.get(path)
        r.raise_for_status()
        return r.json()["data"]

    def post(self, path: str, body: Any = None) -> Any:
        token = httpx.QueryParams("v=" + (self.http.cookies.get("remove_csrf") or ""))["v"]
        r = self.http.post(path, json=body or {}, headers={"x-csrf-token": token, "idempotency-key": str(uuid.uuid4())})
        r.raise_for_status()
        return r.json()["data"]

    def delete(self, path: str) -> None:
        token = httpx.QueryParams("v=" + (self.http.cookies.get("remove_csrf") or ""))["v"]
        self.http.delete(path, headers={"x-csrf-token": token}).raise_for_status()

    def wait(self, run_id: str, states: set[str]) -> dict[str, Any]:
        while True:
            run = self.get(f"/agent/runs/{run_id}")
            if run["status"] in states:
                return run  # type: ignore[no-any-return]
            time.sleep(0.05 if run["status"] != "GENERATING" else 0.3)


class Sampler:
    """프로세스 RSS·CPU와 Ollama 컨테이너 메모리의 최대값(0.5초 간격)."""

    def __init__(self, pids: dict[str, int]) -> None:
        self.procs = {k: psutil.Process(p) for k, p in pids.items()}
        self.peak: dict[str, float] = {}
        self.cpu: dict[str, list[float]] = {}
        self._stop = threading.Event()
        self._threads = [
            threading.Thread(target=self._run, daemon=True),
            threading.Thread(target=self._docker, daemon=True),
        ]

    def _run(self) -> None:
        psutil.cpu_percent()
        while not self._stop.wait(0.5):
            self.cpu.setdefault("system", []).append(psutil.cpu_percent())
            for k, p in self.procs.items():
                mb = sum(x.memory_info().rss for x in [p, *p.children(recursive=True)]) / 2**20
                self.peak[k] = max(self.peak.get(k, 0), round(mb, 1))

    def _docker(self) -> None:
        while not self._stop.is_set():
            r = subprocess.run(
                ["docker", "stats", "--no-stream", "--format", "{{.MemUsage}}", "remove-ollama"],  # noqa: S607
                capture_output=True,
                text=True,
            )  # noqa: S603, S607
            used = r.stdout.split("/")[0].strip()
            if used.endswith("GiB"):
                self.peak["ollama"] = max(self.peak.get("ollama", 0), round(float(used[:-3]) * 1024, 1))

    def __enter__(self) -> Sampler:
        for t in self._threads:
            t.start()
        return self

    def __exit__(self, *_: Any) -> None:
        self._stop.set()
        for t in self._threads:
            t.join(timeout=5)


def one(c: Client, text: str, patient: str | None, approve: bool) -> dict[str, Any]:
    thread = c.post("/agent/threads", {"patientId": patient})["id"]
    t0 = time.time() * 1000
    run_id = c.post("/agent/runs", {"threadId": thread, "request": text})["runId"]
    accepted = time.time() * 1000
    run = c.wait(run_id, END)
    done = time.time() * 1000
    nodes = {n["name"]: n for n in c.get(f"/agent/runs/{run_id}/trace")["nodes"]}
    ex = {k: n["executions"][-1] for k, n in nodes.items() if n["executions"]}
    dur = {k: e["durationMs"] for k, e in ex.items() if e["durationMs"] is not None}
    spec = [ex[k] for k in SPECIALISTS if k in ex and ex[k]["endedAt"]]
    llm = [x for n in nodes.values() for x in n["llmCalls"]]
    first = min(ts(e["startedAt"]) for e in ex.values())
    last = max(ts(e["endedAt"]) for k, e in ex.items() if e["endedAt"] and k != "human_review")
    row = {
        "status": run["status"],
        "outcome": run["outcome"],
        "totalMs": round(done - t0, 1),
        "acceptMs": round(accepted - t0, 1),
        "queueMs": round(first - t0, 1),
        "graphMs": round(last - first, 1),
        "nodeMs": dur,
        "toolMs": {x["toolName"]: x["durationMs"] for n in nodes.values() for x in n["tools"]},
        "specialistWallMs": round(max(ts(e["endedAt"]) for e in spec) - min(ts(e["startedAt"]) for e in spec), 1)
        if spec
        else None,
        "specialistSumMs": sum(e["durationMs"] for e in spec),
        "llmCalls": len(llm),
        "llmMs": sum(x["durationMs"] or 0 for x in llm),
        "tokens": [sum(x["inputTokens"] or 0 for x in llm), sum(x["outputTokens"] or 0 for x in llm)],
        "graphSteps": run["usage"]["graphSteps"] if run["usage"] else None,
    }
    if approve and run["status"] == "WAITING_FOR_REVIEW":
        d = c.get(f"/agent/runs/{run_id}/review")["draft"]
        body = {
            "draftVersion": d["version"],
            "draftContentHash": d["contentSha256"],
            "evidenceSnapshotHash": d["evidenceSnapshotHash"],
        }
        t1 = time.time() * 1000
        c.post(f"/agent/runs/{run_id}/review/approve", body)
        final = c.wait(run_id, END - {"WAITING_FOR_REVIEW"})
        row |= {"resumeMs": round(time.time() * 1000 - t1, 1), "finalStatus": final["status"]}
    c.delete(f"/agent/threads/{thread}")  # 열린 대화 수 제한(50개)에 걸리지 않게 한다
    return row


def summarize(rows: list[dict[str, Any]]) -> dict[str, Any]:
    names = sorted({k for r in rows for k in r["nodeMs"]})
    tools = sorted({k for r in rows for k in r["toolMs"]})
    pick = lambda key: stats([r.get(key) for r in rows])  # noqa: E731
    return {
        **{
            k: pick(k)
            for k in (
                "totalMs",
                "acceptMs",
                "queueMs",
                "graphMs",
                "llmMs",
                "specialistWallMs",
                "specialistSumMs",
                "resumeMs",
            )
        },
        "nodeMs": {k: stats([r["nodeMs"].get(k) for r in rows]) for k in names},
        "toolMs": {k: stats([r["toolMs"].get(k) for r in rows]) for k in tools},
        "llmCalls": round(sum(r["llmCalls"] for r in rows) / len(rows), 2),
        "graphSteps": rows[0]["graphSteps"],
        "statuses": sorted({f"{r['status']}/{r['outcome']}" for r in rows}),
    }


def cmd_stack(a: argparse.Namespace) -> None:
    c = Client(a.api, a.origin, a.email, os.environ["BENCH_PASSWORD"])
    pids = {k: int(v) for k, v in (x.split("=") for x in a.pids.split(",") if x)}
    report: dict[str, Any] = {
        "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "llm": a.llm,
        "maxParallel": a.parallel,
        "machine": f"{platform.processor()} · {psutil.cpu_count()} threads · RAM {psutil.virtual_memory().total / 2**30:.1f} GB",
        "note": "합성 환자 1명. 요청을 하나씩 순서대로 실행. 검토 시간은 제외",
        "scenarios": {},
    }
    with Sampler(pids) as s:
        for name, (text, needs_patient, uses_llm) in SCENARIOS.items():
            if a.only and name[0] not in a.only:
                continue
            n = a.slow if uses_llm else a.fast
            one(c, text, a.patient if needs_patient else None, False) if not uses_llm else None  # 워밍업(집계 제외)
            rows = [one(c, text, a.patient if needs_patient else None, True) for _ in range(n)]
            report["scenarios"][name] = {"request": text, "usesLlm": uses_llm, "summary": summarize(rows), "runs": rows}
            v = report["scenarios"][name]["summary"]
            print(
                name,
                n,
                "total",
                v["totalMs"],
                "queue",
                v["queueMs"]["p50"],
                "llm",
                v["llmMs"]["p50"],
                v["statuses"],
                flush=True,
            )
    report["peakMb"] = s.peak
    report["systemCpuPercent"] = stats(s.cpu.get("system", []))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / a.out).write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(report["peakMb"], report["systemCpuPercent"])


def cmd_checkpoint(a: argparse.Namespace) -> None:
    from langgraph.checkpoint.memory import InMemorySaver

    from app.agents import GRAPH_VERSION
    from app.agents.errors import AgentError
    from app.agents.evaluation import systems
    from app.agents.evaluation.records import RecordGateway, load
    from app.agents.graph import ExecContext, build_graph
    from app.agents.llm import AgentLlm
    from app.agents.persistence import CheckpointManager
    from app.agents.runner import run_graph
    from app.llm.model_registry import load_manifest
    from app.llm.providers import MockProvider
    from app.schemas.agent import AgentExecuteRequest

    data, m = load("records_v1.json"), CheckpointManager(os.environ["AI_AGENT_CHECKPOINT_URL"])
    if not m.ready():
        raise SystemExit("Checkpoint 스키마가 준비되지 않았다")
    llm = AgentLlm(MockProvider(load_manifest()["mock-rule-extractor"]), systems.CONFIG, systems.BUDGET)
    text = "최근 한 달 자세, 보행, 상담 기록을 종합해서 다음 상담에서 확인할 항목을 정리해 줘."

    def go(graph: Any, g: RecordGateway) -> float:
        body = {
            "mode": "RUN",
            "runId": g.run_id,
            "threadId": g.thread_id,
            "attemptId": str(uuid.uuid4()),
            "capabilityToken": "c" * 43,
            "graphVersion": GRAPH_VERSION,
            "resume": None,
        }
        t0 = time.perf_counter()
        run_graph(
            graph,
            AgentExecuteRequest.model_validate(body),
            ExecContext(gateway=g, llm=llm, deadline=time.monotonic() + 60),
        )
        return (time.perf_counter() - t0) * 1000

    def fresh() -> RecordGateway:
        return RecordGateway(text, data["profiles"]["full"], data["documents"])

    memory, pg = build_graph(InMemorySaver()), build_graph(m.saver)
    times: dict[str, list[float]] = {"memory": [], "postgres": [], "fullRestart": [], "resume": []}
    counts, sizes, repeated = [], [], 0
    threads: list[str] = []
    for i in range(a.fast + 1):
        a1, a2, a3 = fresh(), fresh(), fresh()
        threads += [a2.thread_id, a3.thread_id]
        t = go(memory, a1), go(pg, a2)
        # 근거를 모은 뒤 초안 저장 단계에서 끊긴 상황: 다음 시도는 끝난 단계를 다시 하지 않는다
        original = a3.create_draft

        def broken(*_: Any) -> Any:
            raise AgentError("AGENT_TOOL_FAILED", retryable=True)

        a3.create_draft = broken  # type: ignore[method-assign]
        try:
            go(pg, a3)
        except AgentError:
            pass
        a3.create_draft = original  # type: ignore[method-assign]
        before = len(a3.calls)
        resumed = go(pg, a3)
        repeated += len(a3.calls) - before
        if i:  # 첫 회는 워밍업
            times["memory"].append(t[0])
            times["postgres"].append(t[1])
            times["resume"].append(resumed)
            with m.pool.connection() as conn:
                row = conn.execute(
                    "SELECT count(*) AS n, (SELECT coalesce(sum(length(blob)),0) FROM checkpoint_blobs WHERE thread_id=%s) + (SELECT coalesce(sum(length(blob)),0) FROM checkpoint_writes WHERE thread_id=%s) + coalesce(sum(length(checkpoint::text)),0) AS b FROM checkpoints WHERE thread_id=%s",
                    (a2.thread_id,) * 3,
                ).fetchone()
            counts.append(row["n"])
            sizes.append(float(row["b"]))
    m.delete(threads)
    m.close()
    times.pop("fullRestart")
    report = {
        "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "note": "Mock LLM·합성 기록(메모리 Gateway). Graph와 Checkpoint 저장 비용만 비교하며 실제 모델·DB 조회 시간이 아님",
        "runs": {k: stats(v) for k, v in times.items()},
        "checkpointsPerRun": stats(counts),
        "bytesPerThread": stats(sizes),
        "toolCallsRepeatedAfterResume": repeated,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "checkpoint.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n"
    )
    print(json.dumps(report, ensure_ascii=False))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["stack", "checkpoint"])
    ap.add_argument("--api", default="http://127.0.0.1:14100")
    ap.add_argument("--origin", default="http://localhost:13100")
    ap.add_argument("--email", default="therapist.demo@example.test")
    ap.add_argument("--patient", default="0de30000-0000-7000-8004-00000000000b")
    ap.add_argument("--fast", type=int, default=20)
    ap.add_argument("--slow", type=int, default=5)
    ap.add_argument("--only", default="")
    ap.add_argument("--llm", default="mock")
    ap.add_argument("--parallel", type=int, default=3)
    ap.add_argument("--pids", default="", help="이름=PID,… (메모리 측정 대상)")
    ap.add_argument("--out", default="stack.json")
    a = ap.parse_args()
    {"stack": cmd_stack, "checkpoint": cmd_checkpoint}[a.command](a)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
