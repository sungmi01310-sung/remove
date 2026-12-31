"""STEP 16 문서 처리·임베딩·재정렬 성능 측정(실제 모델, CPU). 모델마다 새 프로세스로 실행해 메모리를 따로 잰다.

python scripts/benchmark_knowledge.py --out ../../docs/assets/step16/benchmarks/processing.json
"""

from __future__ import annotations

import argparse
import json
import platform
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import psutil

from app.rag.chunking.chunker import ChunkConfig, chunk_document
from app.rag.evaluation.metrics import percentile
from app.rag.model_registry import resolve
from app.rag.normalization import normalize
from app.rag.parsers.base import ParserLimits
from app.rag.parsers.sandbox import parse_document, parse_in_subprocess
from scripts.evaluate_knowledge_retrieval import DATA, MODELS

LIMITS = ParserLimits(max_pages=200, max_characters=1_000_000)
THREADS = 2


def rss() -> float:
    return round(psutil.Process().memory_info().rss / 2**20, 1)


def peak() -> float:
    m = psutil.Process().memory_info()
    return round(getattr(m, "peak_wset", m.rss) / 2**20, 1)


def timed(fn, n: int) -> dict:  # type: ignore[no-untyped-def,type-arg]
    xs = []
    for _ in range(n):
        t = time.perf_counter()
        fn()
        xs.append((time.perf_counter() - t) * 1000)
    return {"n": n, "p50Ms": round(percentile(xs, 50), 2), "p95Ms": round(percentile(xs, 95), 2)}


def documents() -> list[dict]:
    files = json.loads((DATA / "corpus_checksums.json").read_text(encoding="utf-8"))
    docs = json.loads((DATA / "corpus_manifest.json").read_text(encoding="utf-8"))["documents"]
    return [d | {"file": files[d["versionId"]]["file"]} for d in docs]


def bench_processing() -> dict:
    from app.rag.embeddings.provider import LocalEmbeddingProvider

    emb = LocalEmbeddingProvider(resolve("multilingual-e5-small", "EMBEDDING"), MODELS, THREADS)
    cfg = ChunkConfig("SECTION", 256, 32)
    rows = []
    for d in documents():
        data = (DATA / "corpus" / d["file"]).read_bytes()
        doc = parse_document(d["format"], data, LIMITS)
        norm = normalize(doc)
        chunks = chunk_document(doc, norm, d["title"], cfg, emb, emb.max_body_tokens)
        rows.append(
            {
                "file": d["file"],
                "format": d["format"],
                "bytes": len(data),
                "characters": len(doc.text),
                "pages": len(doc.pages) or None,
                "chunks": len(chunks),
                "parse": timed(lambda d=d, data=data: parse_document(d["format"], data, LIMITS), 10),
                "chunk": timed(
                    lambda doc=doc, norm=norm, d=d: chunk_document(
                        doc, norm, d["title"], cfg, emb, emb.max_body_tokens
                    ),
                    10,
                ),
            }
        )
    pdf = next(d for d in documents() if d["format"] == "PDF")
    raw = (DATA / "corpus" / pdf["file"]).read_bytes()
    sandbox = timed(lambda: parse_in_subprocess(pdf["format"], raw, LIMITS, 60, 768 * 2**20), 5)
    return {"documents": rows, "pdfInSubprocess": {"file": pdf["file"], **sandbox}}


def bench_embedding(model: str) -> dict:
    from app.rag.embeddings.provider import LocalEmbeddingProvider

    base = rss()
    emb = LocalEmbeddingProvider(resolve(model, "EMBEDDING"), MODELS, THREADS)
    t = time.perf_counter()
    emb.load()
    load = time.perf_counter() - t
    loaded = rss()
    run = next((DATA / "corpus").glob("*.md")).read_text(encoding="utf-8")
    passages = [p for d in sorted((DATA / "corpus").glob("*.md")) for p in d.read_text(encoding="utf-8").split("\n## ")]
    passages = (passages * 3)[:64]
    q = run.splitlines()[0]
    emb.embed([q], "QUERY", 1)
    out = {
        "model": model,
        "loadSeconds": round(load, 2),
        "rssBeforeMiB": base,
        "rssLoadedMiB": loaded,
        "query": timed(lambda: emb.embed([q], "QUERY", 1), 30),
        "passages": len(passages),
        "meanTokens": round(float(np.mean([emb.token_count(p) for p in passages])), 1),
        "batches": [],
    }
    for b in (1, 8, 16, 32):
        t = time.perf_counter()
        emb.embed(passages, "PASSAGE", b)
        s = time.perf_counter() - t
        out["batches"].append({"batchSize": b, "seconds": round(s, 2), "chunksPerSecond": round(len(passages) / s, 1)})
    return out | {"peakMiB": peak()}


def bench_reranker(model: str) -> dict:
    from app.rag.reranking.provider import LocalReranker

    base = rss()
    r = LocalReranker(resolve(model, "RERANKER"), MODELS, THREADS)
    t = time.perf_counter()
    r.load()
    load = time.perf_counter() - t
    ps = [p for d in sorted((DATA / "corpus").glob("*.md")) for p in d.read_text(encoding="utf-8").split("\n## ")][:20]
    q = "카메라와 대상자 사이의 거리는 몇 m로 하나요?"
    r.score(q, ps[:2])
    n = 20 if "minilm" in model else 3
    return {
        "model": model,
        "loadSeconds": round(load, 2),
        "rssBeforeMiB": base,
        "rssLoadedMiB": rss(),
        "top": [{"passages": k, **timed(lambda k=k: r.score(q, ps[:k]), n)} for k in (10, 15, 20)],
        "peakMiB": peak(),
    }


JOBS = {
    "processing": bench_processing,
    **{
        f"embedding:{m}": (lambda m=m: bench_embedding(m))
        for m in ("multilingual-e5-small", "multilingual-e5-base", "bge-m3")
    },
    **{f"reranker:{m}": (lambda m=m: bench_reranker(m)) for m in ("mmarco-mminilmv2-l12", "bge-reranker-v2-m3")},
}


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path)
    p.add_argument("--job")
    p.add_argument("--only", default=",".join(JOBS))
    a = p.parse_args()
    if a.job:
        print("@@" + json.dumps(JOBS[a.job](), ensure_ascii=False))
        return
    res = {}
    if a.out.exists():
        res = json.loads(a.out.read_text(encoding="utf-8"))
    res["environment"] = {
        "os": platform.platform(),
        "python": platform.python_version(),
        "logicalCpus": psutil.cpu_count(),
        "ramGiB": round(psutil.virtual_memory().total / 2**30, 1),
        "threads": THREADS,
    }
    for j in a.only.split(","):
        r = subprocess.run(  # noqa: S603 — 자기 자신만 실행
            [sys.executable, __file__, "--job", j], capture_output=True, text=True, encoding="utf-8", check=False
        )
        line = next((x for x in r.stdout.splitlines() if x.startswith("@@")), None)
        if line is None:
            raise SystemExit(f"{j} failed\n{r.stderr[-1500:]}")
        res[j] = json.loads(line[2:])
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(j, "ok", flush=True)


if __name__ == "__main__":
    main()
