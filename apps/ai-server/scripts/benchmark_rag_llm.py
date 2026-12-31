"""STEP 16 답변 생성 시간 측정(실제 Ollama). 콜드 스타트 1회와 웜 상태 N회를 재고, Ollama가 보고한 단계별 시간을 쓴다.

  python scripts/benchmark_rag_llm.py --build <retrieval build.json> --out ../../docs/assets/step16/benchmarks/llm.json

질문은 dev split이다. 질문·문서·출력 본문은 저장하지 않는다. 메모리는 docker stats를 약 2초 간격으로 읽은 최댓값이다.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import threading
import time
from pathlib import Path

import httpx

from app.llm.model_registry import load_manifest
from app.llm.providers import GenerationConfig, OllamaProvider
from app.rag.evaluation.metrics import percentile
from app.rag.generation.pipeline import AbstentionThresholds, AnswerConfig, answer_question
from app.rag.generation.prompts import DEFAULT_RAG_PROMPT, RAG_PROMPTS
from app.rag.model_registry import resolve
from app.rag.reranking.provider import LocalReranker
from app.rag.retrieval.ranking import RankingConfig
from app.rag.retrieval_settings import load_retrieval_settings
from scripts.evaluate_knowledge_retrieval import MODELS, load_run, questions, to_candidates


class Recording(OllamaProvider):
    calls: list[dict] = []

    def _client(self, timeout: float) -> httpx.Client:
        c = super()._client(timeout)

        def hook(r: httpx.Response) -> None:
            r.read()
            if r.request.url.path == "/api/chat" and r.status_code == 200:
                d = r.json()
                self.calls.append({k: d.get(k) or 0 for k in d if k.endswith(("_duration", "_count"))})

        c.event_hooks["response"].append(hook)
        return c


class Memory(threading.Thread):
    def __init__(self, container: str) -> None:
        super().__init__(daemon=True)
        self.container, self.peak, self.stop = container, 0.0, False

    def run(self) -> None:
        while not self.stop:
            out = subprocess.run(  # noqa: S603 - 고정 인자
                ["docker", "stats", "--no-stream", "--format", "{{.MemUsage}}", self.container],  # noqa: S607
                capture_output=True,
                text=True,
                check=False,
            ).stdout
            m = re.match(r"([\d.]+)(MiB|GiB)", out)
            if m:
                self.peak = max(self.peak, float(m[1]) / (1024 if m[2] == "MiB" else 1))


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--build", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--model", default="qwen3-4b-instruct-q4km")
    p.add_argument("--base-url", default="http://127.0.0.1:11435")
    p.add_argument("--container", default="remove-ollama")
    p.add_argument("--warm", type=int, default=4)
    a = p.parse_args()
    spec = load_manifest()[a.model]
    provider = Recording(a.base_url, spec, timeout_s=600)
    rs = load_retrieval_settings()
    build, cands, chunks, _ = load_run(a.build)
    rr = LocalReranker(resolve("mmarco-mminilmv2-l12", "RERANKER"), MODELS, 2)
    rr.load()
    qs = [q for q in questions(build["split"]) if q["answerable"]][: a.warm + 1]
    cfg = AnswerConfig(
        GenerationConfig(temperature=0.0, seed=42, top_p=1.0, num_ctx=4096, max_output_tokens=768),
        thresholds=AbstentionThresholds(min_rerank=rs.min_rerank.get(rr.spec.model_key)),
    )
    ranking = RankingConfig("HYBRID_RRF_RERANK", rs.rrf_k, rs.fused_top, rs.rerank_top, rs.final_top)
    httpx.post(f"{a.base_url}/api/generate", json={"model": spec.upstream_tag, "keep_alive": 0}, timeout=60)
    while httpx.get(f"{a.base_url}/api/ps", timeout=10).json()["models"]:
        time.sleep(0.5)
    mem = Memory(a.container)
    mem.start()
    rows = []
    for i, q in enumerate(qs):
        n = len(provider.calls)
        s = answer_question(
            q["question"],
            to_candidates(cands[q["questionId"]], chunks),
            ranking,
            rr,
            provider,
            RAG_PROMPTS[DEFAULT_RAG_PROMPT],
            cfg,
        )
        if len(provider.calls) != n + 1:
            raise SystemExit("LLM 호출 수가 예상과 다릅니다")
        c = provider.calls[-1]
        rows.append(
            {
                "state": "COLD" if i == 0 else "WARM",
                "loadSeconds": round(c["load_duration"] / 1e9, 2),
                "promptEvalSeconds": round(c["prompt_eval_duration"] / 1e9, 2),
                "generationSeconds": round(c["eval_duration"] / 1e9, 2),
                "promptTokens": c["prompt_eval_count"],
                "completionTokens": c["eval_count"],
                "promptTokensPerSecond": round(c["prompt_eval_count"] / (c["prompt_eval_duration"] / 1e9), 1),
                "generationTokensPerSecond": round(c["eval_count"] / (c["eval_duration"] / 1e9), 1),
                "totalSeconds": round(s.total_ms / 1000, 1),
            }
        )
        print(rows[-1], flush=True)
    mem.stop = True
    mem.join(timeout=10)
    warm = [r["totalSeconds"] for r in rows[1:]]
    res = {
        "model": a.model,
        "numCtx": 4096,
        "maxOutputTokens": 768,
        "note": "CPU 추론, 순차 실행. 첫 행은 모델을 내린 뒤 실행한 콜드 스타트",
        "containerPeakGiB": round(mem.peak, 2),
        "warmTotalSecondsP50": round(percentile(warm, 50), 1),
        "runs": rows,
    }
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
