"""STEP 16 검색 평가. 후보 검색은 운영과 같은 PostgreSQL SQL로 한다(파이썬에서 흉내 내지 않는다).

1) build : 문서 파싱 → 청킹 → 실제 임베딩 → <run>.build.json
2) (백엔드) yarn workspace @remove/backend eval:knowledge-candidates <dir> → <run>.cand.json
3) score : 순위 결합·재정렬 → 지표

설정은 dev split으로만 고른다. test는 설정을 확정한 뒤 한 번 실행한다.
"""

from __future__ import annotations

import argparse
import json
import time
import uuid
from collections import defaultdict
from pathlib import Path

from app.rag.chunking.chunker import ChunkConfig, chunk_document
from app.rag.embeddings.provider import LocalEmbeddingProvider
from app.rag.evaluation.metrics import Span, mean, percentile, question_metrics
from app.rag.model_registry import resolve
from app.rag.normalization import normalize
from app.rag.parsers.base import ParserLimits
from app.rag.parsers.sandbox import parse_document
from app.rag.reranking.provider import LocalReranker
from app.rag.retrieval.ranking import Candidate, RankingConfig, rank_candidates

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "evaluation" / "knowledge"
MODELS = ROOT / "models" / "rag"
KS = (1, 3, 5, 10)
NS = uuid.UUID("16000000-0000-4000-8000-000000000016")


def questions(split: str) -> list[dict]:
    # v2는 답변 검증 규칙을 고친 뒤 확인하려고 따로 고정한 test2다(검색 설정 선택에는 쓰지 않는다)
    files = ("questions_v1.json", "questions_v2_test.json")
    qs = [q for f in files for q in json.loads((DATA / f).read_text(encoding="utf-8"))["questions"]]
    return [q for q in qs if split in ("all", q["split"])]


def cmd_build(a: argparse.Namespace) -> None:
    manifest = json.loads((DATA / "corpus_manifest.json").read_text(encoding="utf-8"))["documents"]
    sums = json.loads((DATA / "corpus_checksums.json").read_text(encoding="utf-8"))
    emb = LocalEmbeddingProvider(resolve(a.model, "EMBEDDING"), MODELS, a.threads)
    limits = ParserLimits(200, 1_000_000)
    parsed = []
    for d in manifest:
        doc = parse_document(d["format"], (DATA / "corpus" / sums[d["versionId"]]["file"]).read_bytes(), limits)
        parsed.append((d, doc, normalize(doc)))
    qs = questions(a.split)
    qvec = []
    qms = []
    emb.embed(["준비"], "QUERY", 1)
    for q in qs:
        t0 = time.perf_counter()
        qvec.append(emb.embed([q["question"]], "QUERY", 1)[0])
        qms.append((time.perf_counter() - t0) * 1000)
    a.out.mkdir(parents=True, exist_ok=True)
    for spec in a.chunkings.split(","):
        strategy, size, overlap = spec.split(":")
        cfg = ChunkConfig(strategy, int(size), int(overlap))
        run = f"{a.model}__{strategy}-{size}-{overlap}__{a.split}"
        t0 = time.perf_counter()
        versions = []
        for d, doc, norm in parsed:
            chunks = chunk_document(doc, norm, d["title"], cfg, emb, emb.max_body_tokens)
            vecs = emb.embed([c.search_text for c in chunks], "PASSAGE", 8)
            versions.append(
                d
                | {
                    "characterCount": len(doc.text),
                    "chunks": [
                        {
                            "id": str(uuid.uuid5(NS, f"{run}|{d['versionId']}|{c.index}")),
                            "index": c.index,
                            "content": c.content,
                            "searchText": c.search_text,
                            "contentHash": c.content_hash,
                            "sourceStart": c.source_start,
                            "sourceEnd": c.source_end,
                            "pageStart": c.page_start,
                            "pageEnd": c.page_end,
                            "sectionPath": list(c.section_path),
                            "tokenCount": c.token_count,
                            "vector": [round(float(x), 7) for x in v],
                        }
                        for c, v in zip(chunks, vecs, strict=True)
                    ],
                }
            )
        body = {
            "runId": run,
            "modelId": a.model,
            "modelKey": emb.spec.model_key,
            "chunking": {"strategy": strategy, "size": int(size), "overlap": int(overlap)},
            "split": a.split,
            "versions": versions,
            "queryEmbeddingMs": [round(x, 2) for x in qms],
            "questions": [
                {"id": q["questionId"], "text": q["question"], "vector": [round(float(x), 7) for x in v]}
                for q, v in zip(qs, qvec, strict=True)
            ],
        }
        (a.out / f"{run}.build.json").write_text(json.dumps(body, ensure_ascii=False), encoding="utf-8")
        n = sum(len(v["chunks"]) for v in versions)
        print(f"{run}: {n} chunks, {time.perf_counter() - t0:.1f}s", flush=True)


def load_run(path: Path) -> tuple[dict, dict, dict[str, dict], dict[str, dict]]:
    build = json.loads(path.read_text(encoding="utf-8"))
    cand = json.loads(Path(str(path).replace(".build.json", ".cand.json")).read_text(encoding="utf-8"))
    chunks = {c["id"]: c | {"version": v} for v in build["versions"] for c in v["chunks"]}
    return build, {q["id"]: q for q in cand["questions"]}, chunks, cand


def to_candidates(cq: dict, chunks: dict[str, dict]) -> list[Candidate]:
    merged: dict[str, dict] = defaultdict(dict)
    for i, (cid, s) in enumerate(cq["dense"], 1):
        merged[cid] |= {"dense_rank": i, "dense_score": s}
    for i, (cid, s) in enumerate(cq["lexical"], 1):
        merged[cid] |= {"lexical_rank": i, "lexical_score": s}
    out = []
    for cid, ranks in merged.items():
        c = chunks[cid]
        v = c["version"]
        out.append(
            Candidate(
                cid,
                v["documentId"],
                v["versionId"],
                v["title"],
                tuple(c["sectionPath"]),
                c["content"],
                c["sourceStart"],
                c["sourceEnd"],
                c["pageStart"],
                c["pageEnd"],
                **ranks,
            )
        )
    return out


def span(c: dict) -> Span:
    return Span(c["version"]["versionId"], c["sourceStart"], c["sourceEnd"])


def score_run(path: Path, cfg: RankingConfig, reranker: LocalReranker | None) -> dict:
    build, cands, chunks, _ = load_run(path)
    corpus = [
        span(c) for c in chunks.values() if c["version"]["status"] == "PUBLISHED" and c["version"]["scope"] != "ORG_B"
    ]
    rows, details, unanswerable, ms, excluded = [], [], [], [], []
    by_type: dict[str, list] = defaultdict(list)
    for i, q in enumerate(questions(build["split"])):
        cq = cands[q["questionId"]]
        result = rank_candidates(q["question"], to_candidates(cq, chunks), cfg, reranker)
        total = build["queryEmbeddingMs"][i] + cq["denseMs"] + cq["lexicalMs"] + result.fusion_ms + result.rerank_ms
        ms.append(total)
        ids = [r.candidate.chunk_id for r in result.items]
        for cid in ids:  # 권한·상태 위반은 지표와 별개로 즉시 실패
            v = chunks[cid]["version"]
            assert v["status"] == "PUBLISHED" and v["scope"] != "ORG_B", (q["questionId"], v["versionId"])
        top_dense = max((s for _, s in cq["dense"]), default=None)
        base = {
            "questionId": q["questionId"],
            "type": q["questionType"],
            "topDense": top_dense,
            "topRerank": result.items[0].reranker_score if result.items else None,
        }
        if not q["expectedEvidenceSpans"]:
            excluded.append(q["questionId"])
            unanswerable.append(base)
            continue
        ev = [Span(e["versionId"], e["start"], e["end"]) for e in q["expectedEvidenceSpans"]]
        m = question_metrics([span(chunks[c]) for c in ids], ev, corpus, KS)
        m["contextTokens@5"] = float(sum(chunks[c]["tokenCount"] for c in ids[:5]))
        rows.append(m)
        by_type[q["questionType"]].append(m)
        details.append(base | {k: round(v, 4) for k, v in m.items()} | {"top": ids[:5]})
    return {
        "runId": build["runId"],
        "strategy": cfg.strategy,
        "rrfK": cfg.rrf_k,
        "fusedTop": cfg.fused_top,
        "rerankTop": cfg.rerank_top if reranker else None,
        "reranker": reranker.spec.model_key if reranker else None,
        "chunks": len(corpus),
        "evaluated": len(rows),
        "excludedNoEvidence": excluded,
        "metrics": mean(rows),
        "byType": {t: {"n": len(r)} | mean(r) for t, r in sorted(by_type.items())},
        "latencyMs": {"p50": percentile(ms, 50), "p95": percentile(ms, 95)},
        "perQuestion": details,
        "unanswerable": unanswerable,
    }


def cmd_score(a: argparse.Namespace) -> None:
    reranker = LocalReranker(resolve(a.reranker, "RERANKER"), MODELS, a.threads) if a.reranker else None
    if reranker:
        reranker.score("준비", ["준비"])
    out = []
    print(f"{'run':58} {'strategy':18} R@1   R@3   R@5   R@10  MRR   nDCG5 P@5   ctx5  p95ms")
    for path in sorted(a.dir.glob(a.glob + ".build.json")):
        for strategy in a.strategies.split(","):
            for k in (int(x) for x in a.rrf_k.split(",")):
                for top in (int(x) for x in a.rerank_top.split(",")):
                    use = reranker if strategy == "HYBRID_RRF_RERANK" else None
                    r = score_run(path, RankingConfig(strategy, k, max(a.fused_top, top), top, 10), use)
                    out.append(r)
                    m = r["metrics"]
                    tag = f"{strategy.replace('HYBRID_RRF', 'HYB')} k{k}" + (f" t{top}" if use else "")
                    cols = [m[x] for x in ("recall@1", "recall@3", "recall@5", "recall@10", "mrr", "ndcg@5")]
                    print(
                        f"{r['runId'][:58]:58} {tag:18} "
                        + " ".join(f"{c:.3f}" for c in [*cols, m["precision@5"]])
                        + f" {m['contextTokens@5']:5.0f} {r['latencyMs']['p95']:.0f}",
                        flush=True,
                    )
                    if not use:
                        break
                if strategy in ("DENSE_ONLY", "LEXICAL_ONLY"):
                    break
    if a.out:
        a.out.parent.mkdir(parents=True, exist_ok=True)
        a.out.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--threads", type=int, default=4)
    sub = p.add_subparsers(required=True)
    b = sub.add_parser("build")
    b.add_argument("--model", default="multilingual-e5-small")
    b.add_argument("--chunkings", required=True, help="SECTION:256:32,...")
    b.add_argument("--split", choices=["dev", "test", "test2"], required=True)
    b.add_argument("--out", type=Path, required=True)
    b.set_defaults(fn=cmd_build)
    s = sub.add_parser("score")
    s.add_argument("dir", type=Path)
    s.add_argument("--glob", default="*")
    s.add_argument("--strategies", default="DENSE_ONLY,LEXICAL_ONLY,HYBRID_RRF")
    s.add_argument("--rrf-k", default="60")
    s.add_argument("--fused-top", type=int, default=15)
    s.add_argument("--rerank-top", default="15")
    s.add_argument("--reranker")
    s.add_argument("--out", type=Path)
    s.set_defaults(fn=cmd_score)
    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
