"""두 AI 작업을 따로, 그리고 함께 돌려 서로 얼마나 느려지는지 잰다.

  python -m evaluation.performance.concurrent rag llm
  python -m evaluation.performance.concurrent pdf llm
  python -m evaluation.performance.concurrent stt llm --seconds 90

- 작업마다 별도 프로세스에서 실제 모델을 쓴다. 순서는 A 단독, B 단독, 함께, A 단독(되돌아오는지 확인)이다.
- 실시간 분석과의 동시 실행은 `worker`로 배경 작업을 돌리고 apps/backend/test/bench/live-distributed.ts로 잰다.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

import psutil

from evaluation.common.env import AI_ROOT
from evaluation.common.result import EvalResult
from evaluation.common.stats import latency_summary

LLM = "qwen3-4b-instruct-q4km"
PASSAGES = [f"{i}번 문서: 의자에 앉아 무릎을 천천히 펴고 {i}초 동안 유지한 뒤 내린다. " * 6 for i in range(1, 21)]


def work_rag() -> Callable[[int], None]:
    """질문 벡터 1개와 후보 20개 재순위(서비스의 검색 한 번에서 모델이 하는 일)."""
    from app.core.config import Settings
    from app.rag.embeddings.provider import LocalEmbeddingProvider
    from app.rag.model_registry import resolve
    from app.rag.reranking.provider import LocalReranker

    s = Settings()  # type: ignore[call-arg]
    root = Path(s.rag_models_dir)
    emb = LocalEmbeddingProvider(resolve(s.rag_embedding_model_id, "EMBEDDING"), root)
    rer = LocalReranker(resolve(s.rag_reranker_model_id, "RERANKER"), root, s.rag_threads)

    def run(i: int) -> None:
        q = f"무릎 펴기를 {i}초 유지하는 기준은?"
        emb.embed([q], "QUERY", 1)
        rer.score(q, PASSAGES)

    return run


def work_llm() -> Callable[[int], None]:
    """짧은 요청에 64토큰 생성. 모델은 이미 올라가 있다."""
    from app.llm.model_registry import load_manifest
    from evaluation.llm.run import Client

    c = Client("http://127.0.0.1:11435", load_manifest()[LLM].upstream_tag)

    def run(i: int) -> None:
        msg = f"{i}번: 무릎 펴기 운동을 할 때 기록할 항목을 길게 나열하세요."
        d = c.chat([{"role": "user", "content": msg}], 8192, 64)
        if not d["outputTokens"]:
            raise RuntimeError("no output")

    return run


def work_stt() -> Callable[[int], None]:
    """FLEURS dev의 실제 음성 한 문장을 서비스 설정으로 전사."""
    from app.speech.pipeline import DecodingConfig, SttRuntime, transcribe_bytes
    from evaluation.speech.fleurs import load

    items = [u.path.read_bytes() for u in load("dev", 8)]
    rt = SttRuntime(models_dir=AI_ROOT / "models" / "stt", model_id="whisper-small", cpu_threads=2, compute_type="int8")

    def run(i: int) -> None:
        transcribe_bytes(items[i % len(items)], rt, DecodingConfig())

    return run


WORK = {"rag": work_rag, "llm": work_llm, "stt": work_stt}


def serve(kind: str) -> None:
    run = WORK[kind]()
    run(0)  # 모델 적재는 재지 않는다
    print("READY", flush=True)
    for line in sys.stdin:
        end, ms, i = time.perf_counter() + float(line), [], 0
        while time.perf_counter() < end:
            t = time.perf_counter()
            run(i := i + 1)
            ms.append(round((time.perf_counter() - t) * 1000, 1))
        print(json.dumps(ms), flush=True)


class Worker:
    def __init__(self, kind: str) -> None:
        cmd, cwd = [sys.executable, "-m", "evaluation.performance.concurrent", "serve", kind], AI_ROOT
        if kind == "pdf":
            cmd, cwd = ["node", "--import", "tsx", "test/bench/pdf-loop.ts"], AI_ROOT.parent / "backend"
        self.p = subprocess.Popen(  # noqa: S603
            cmd, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8"
        )
        while True:
            line = self.p.stdout.readline()  # type: ignore[union-attr]
            if not line:
                raise RuntimeError(f"{kind} worker stopped")
            if line.strip() == "READY":
                return

    def start(self, seconds: float) -> None:
        self.p.stdin.write(f"{seconds}\n")  # type: ignore[union-attr]
        self.p.stdin.flush()  # type: ignore[union-attr]

    def result(self) -> list[float]:
        return json.loads(self.p.stdout.readline())  # type: ignore[union-attr]

    def close(self) -> None:
        self.p.stdin.close()  # type: ignore[union-attr]
        try:
            self.p.wait(20)
        except subprocess.TimeoutExpired:
            self.p.kill()


class Host:
    """측정하는 동안의 CPU 사용률과 가장 적었던 여유 메모리."""

    def __enter__(self) -> Host:
        self.low, self._stop = float("inf"), threading.Event()
        psutil.cpu_percent()
        self._t = threading.Thread(target=self._loop, daemon=True)
        self._t.start()
        return self

    def _loop(self) -> None:
        while not self._stop.wait(0.5):
            self.low = min(self.low, psutil.virtual_memory().available / 2**20)

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._t.join()
        self.out = {"cpuPercent": psutil.cpu_percent(), "minAvailableMiB": round(self.low)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("a", choices=("serve", "worker", "pdf", *WORK))
    ap.add_argument("b", choices=("pdf", *WORK))
    ap.add_argument("--seconds", type=float, default=60)
    x = ap.parse_args()
    if x.a == "serve":
        return serve(x.b)
    if x.a == "worker":  # 배경 작업만: 다른 측정 도구와 함께 쓴다
        w = Worker(x.b)
        print("READY", flush=True)
        w.start(x.seconds)
        print(json.dumps(latency_summary(w.result())), flush=True)
        return w.close()
    ws = {k: Worker(k) for k in (x.a, x.b)}
    out: dict = {}
    for phase, kinds in (("aAlone", [x.a]), ("bAlone", [x.b]), ("together", [x.a, x.b]), ("aAloneAgain", [x.a])):
        with Host() as h:
            for k in kinds:
                ws[k].start(x.seconds)
            out[phase] = {k: latency_summary(ws[k].result()) for k in kinds}
        out[phase]["host"] = h.out
        print(phase, json.dumps(out[phase]), flush=True)
    for w in ws.values():
        w.close()
    slow = {
        k: round(out["together"][k]["medianMs"] / out[p][k]["medianMs"], 2)
        for k, p in ((x.a, "aAlone"), (x.b, "bAlone"))
    }
    res = EvalResult(
        engine="performance",
        name=f"concurrent-{x.a}-{x.b}",
        dataset=None,
        config={"a": x.a, "b": x.b, "secondsPerPhase": x.seconds, "llm": LLM if "llm" in (x.a, x.b) else None},
        metrics=out | {"medianSlowdown": slow},
        sample_count=sum(out["together"][k]["n"] for k in (x.a, x.b)),
        limitations=[
            "개발 PC 한 대(4코어)에서 작업마다 프로세스 하나로 쟀다.",
            "서비스에서는 음성 인식과 검색이 AI 서버 프로세스 하나 안에서 돈다.",
        ],
    )
    print(slow, res.write().name)


if __name__ == "__main__":
    main()
