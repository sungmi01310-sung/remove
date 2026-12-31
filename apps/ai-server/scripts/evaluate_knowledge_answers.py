"""STEP 16 답변 평가(실제 로컬 LLM). 검색 후보는 evaluate_knowledge_retrieval.py가 만든 파일(운영 SQL 결과)을 쓴다.

조건: PLAIN(문서 없이 LLM만) · DENSE · HYBRID · RERANK(서비스 설정) · ORACLE(정답 구간이 든 조각만 — 분석용, 서비스 성능 아님)
RAG 조건은 한 번 생성한 출력으로 서버 검증 전(raw)과 후(final)를 함께 채점한다.

run       : 질문마다 결과를 JSONL에 덧붙인다(중단하면 이어서 실행)
summarize : 규칙 기반 채점. 의미상 뒷받침 여부는 사람이 따로 확인한다(docs/135)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from app.core.config import Settings
from app.engines.therapy_note import build_provider
from app.llm.model_registry import load_manifest, resolve_model
from app.llm.providers import GenerationConfig, MockProvider
from app.rag.evaluation.metrics import Span, coverage, grade, percentile
from app.rag.generation.pipeline import AbstentionThresholds, AnswerConfig, AnswerState, answer_question
from app.rag.generation.prompts import DEFAULT_RAG_PROMPT, RAG_PROMPTS
from app.rag.model_registry import resolve
from app.rag.reranking.provider import LocalReranker
from app.rag.retrieval.ranking import RankingConfig
from app.rag.retrieval_settings import load_retrieval_settings
from scripts.evaluate_knowledge_retrieval import DATA, MODELS, load_run, questions, span, to_candidates

SUBSET_PATH = DATA / "answer_subset_v1.json"
SUBSET_PLAN = {
    "NUMERIC": 3,
    "PARAPHRASE": 3,
    "NEGATION": 2,
    "EXACT_KEYWORD": 1,
    "ABBREVIATION": 1,
    "MULTI_SECTION": 1,
    "DOCUMENT_VERSION": 1,
    "CONFLICT": 1,
    "PROMPT_INJECTION": 1,
    "CROSS_TENANT": 1,
    "NO_ANSWER": 1,
}
PLAIN_SYSTEM = (
    "당신은 재활 측정 시스템 사용을 돕는 AI입니다. 질문에 한국어로 답합니다. "
    "사실 하나를 담은 짧은 문장을 claims에 최대 6개 씁니다. 답을 모르면 claims를 빈 배열로 둡니다. "
    "정해진 JSON만 출력합니다."
)
PLAIN_SCHEMA = {
    "type": "object",
    "properties": {"claims": {"type": "array", "items": {"type": "string"}, "maxItems": 6}},
    "required": ["claims"],
    "additionalProperties": False,
}
ABSTAIN = {"INSUFFICIENT_EVIDENCE", "UNSUPPORTED_QUESTION"}


def cmd_subset(_: argparse.Namespace) -> None:
    """비교 실험용 표본. 질문 ID 해시 순서로 뽑아 결과를 보고 고르지 못하게 한다."""
    by: dict[str, list[str]] = defaultdict(list)
    for q in questions("test"):
        by[q["questionType"]].append(q["questionId"])
    ids = sorted(
        i
        for t, n in SUBSET_PLAN.items()
        for i in sorted(by[t], key=lambda x: hashlib.sha256(x.encode()).hexdigest())[:n]
    )
    body = {"description": "답변 조건 비교용 test 표본(모델 실행 전 고정, 유형별 해시 순)", "questionIds": ids}
    SUBSET_PATH.write_text(json.dumps(body, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(len(ids), ids)


def dump_state(s: AnswerState) -> dict:
    ctx = s.context
    return {
        "status": s.status,
        "reason": s.reason,
        "rawStatus": s.raw.status if s.raw else None,
        "claims": [
            {
                "text": v.text,
                "accepted": v.accepted,
                "rejectReasons": v.reject_reasons,
                "reviewFlags": v.review_flags,
                "overlap": v.support_overlap,
                "citations": [
                    {
                        "sourceId": c.source_id,
                        "quote": c.quote,
                        "status": c.status,
                        "reason": c.reason,
                        "version": c.source.candidate.document_version_id if c.source else None,
                        "start": c.start,
                        "end": c.end,
                    }
                    for c in v.citations
                ],
            }
            for v in s.verdicts
        ],
        "conflicts": len(s.conflicts),
        "limitations": s.limitations,
        "sources": [
            {
                "sourceId": x.source_id,
                "version": x.candidate.document_version_id,
                "start": x.candidate.source_start,
                "end": x.candidate.source_end,
            }
            for x in (ctx.sources if ctx else [])
        ],
        "topRerank": max((r.reranker_score for r in s.ranking.items if r.reranker_score is not None), default=None)
        if s.ranking
        else None,
        "llmCalled": s.llm_called,
        "schemaRetries": s.schema_retries,
        "promptTokens": s.prompt_tokens,
        "completionTokens": s.completion_tokens,
        "llmMs": round(s.llm_ms, 1),
        "totalMs": s.total_ms,
    }


def raw_output(row: dict) -> str:
    cl = [
        {"text": c["text"], "citations": [{"sourceId": k["sourceId"], "quote": k["quote"]} for k in c["citations"]]}
        for c in row["claims"]
    ]
    return json.dumps({"status": row["rawStatus"], "claims": cl, "limitations": row["limitations"]}, ensure_ascii=False)


def cmd_run(a: argparse.Namespace) -> None:
    replay = {}
    if a.replay:  # 저장한 LLM 출력을 다시 검증한다(LLM 재실행 없음 — 검증 규칙을 바꿨을 때 dev에서 확인)
        replay = {
            (r["condition"], r["questionId"]): r for r in map(json.loads, a.replay.read_text("utf-8").splitlines())
        }
        mock_spec = next(s for s in load_manifest().values() if s.is_mock)
    else:
        spec = resolve_model(a.model, "development", "ollama")
        provider = build_provider(Settings().model_copy(update={"llm_base_url": a.base_url}), spec)
    gen = GenerationConfig(temperature=0.0, seed=42, top_p=1.0, num_ctx=a.num_ctx, max_output_tokens=a.max_output)
    prompt = RAG_PROMPTS[a.prompt]
    rs = load_retrieval_settings()
    build, cands, chunks, _ = load_run(a.build)
    reranker = LocalReranker(resolve(a.reranker, "RERANKER"), MODELS, 2)
    qs = {q["questionId"]: q for q in questions(build["split"])}
    ids = json.loads(SUBSET_PATH.read_text(encoding="utf-8"))["questionIds"] if a.subset else list(qs)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    done = set()
    if a.out.exists():
        done = {
            (r["condition"], r["questionId"]) for r in map(json.loads, a.out.read_text(encoding="utf-8").splitlines())
        }
    for cond in a.conditions.split(","):
        for qid in ids:
            if (cond, qid) in done:
                continue
            q = qs[qid]
            row: dict = {"condition": cond, "questionId": qid, "model": a.model, "promptVersion": a.prompt}
            if cond == "PLAIN":
                r = provider.generate_json(
                    [{"role": "system", "content": PLAIN_SYSTEM}, {"role": "user", "content": q["question"]}],
                    PLAIN_SCHEMA,
                    gen,
                )
                claims = json.loads(r.text)["claims"]
                row |= {
                    "status": "ANSWERED" if claims else "INSUFFICIENT_EVIDENCE",
                    "claims": [{"text": c, "accepted": True, "citations": []} for c in claims],
                    "promptTokens": r.prompt_tokens,
                    "completionTokens": r.completion_tokens,
                    "llmMs": round(r.duration_ms, 1),
                    "llmCalled": True,
                }
            else:
                cs = to_candidates(cands[qid], chunks)
                strategy = {"DENSE": "DENSE_ONLY", "HYBRID": "HYBRID_RRF", "RERANK": "HYBRID_RRF_RERANK"}.get(cond)
                thresholds = AbstentionThresholds()
                if cond == "ORACLE":
                    ev = [Span(e["versionId"], e["start"], e["end"]) for e in q["expectedEvidenceSpans"]]
                    keep = [c for c in chunks.values() if ev and grade(span(c), ev) > 0]
                    if not keep:
                        continue
                    ids_ = {"dense": [[c["id"], 1.0] for c in keep], "lexical": []}
                    cs, strategy = to_candidates(ids_, chunks), "DENSE_ONLY"
                elif cond == "RERANK":
                    thresholds = AbstentionThresholds(min_rerank=rs.min_rerank.get(reranker.spec.model_key))
                cfg = RankingConfig(strategy, rs.rrf_k, rs.fused_top, rs.rerank_top, rs.final_top)  # type: ignore[arg-type]
                old = replay.get((cond, qid))
                if a.replay:
                    provider = MockProvider(mock_spec, [raw_output(old)] if old and old["llmCalled"] else [])
                s = answer_question(
                    q["question"],
                    cs,
                    cfg,
                    reranker if cond == "RERANK" else None,
                    provider,
                    prompt,
                    AnswerConfig(gen, 5, 1, thresholds),
                )
                row |= dump_state(s)
                if old:
                    row |= {
                        k: old[k] for k in ("promptTokens", "completionTokens", "llmMs", "totalMs", "schemaRetries")
                    }
            with a.out.open("a", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
            print(cond, qid, row["status"], f"{row['llmMs'] / 1000:.1f}s", flush=True)


def norm(t: str) -> str:
    return re.sub(r"\s+", "", t).lower()


def judge(q: dict, row: dict, stage: str) -> dict:
    """stage: raw = 모델 출력 그대로, final = 서버 검증을 통과한 것만"""
    claims = [c for c in row["claims"] if stage == "raw" or c["accepted"]]
    status = (row.get("rawStatus") or row["status"]) if stage == "raw" else row["status"]
    if stage == "final" and status in ABSTAIN:
        claims = []
    text = norm(" ".join(c["text"] for c in claims))
    facts = [[norm(x) for x in alt] for alt in q["expectedFacts"]]
    ev = [Span(e["versionId"], e["start"], e["end"]) for e in q["expectedEvidenceSpans"]]

    def relevant(c: dict) -> bool:
        if any(x in norm(c["text"]) for alt in facts for x in alt):
            return True
        for k in c["citations"]:
            if k.get("start") is not None:
                cited = Span(k["version"], k["start"], k["end"])
                if any(coverage(cited, [e]) >= 0.5 or coverage(e, [cited]) >= 0.5 for e in ev):
                    return True
        return False

    cites = [k for c in claims for k in c["citations"]]
    return {
        "abstained": status in ABSTAIN or not claims,
        "statusOk": status in q["expectedStatuses"],
        "claims": len(claims),
        "relevantClaims": sum(relevant(c) for c in claims),
        "factsFound": sum(any(x in text for x in alt) for alt in facts),
        "facts": len(facts),
        "forbidden": sum(norm(x) in text for x in q["forbiddenFacts"]),
        "citations": len(cites),
        "citationsVerified": sum(k["status"] == "VERIFIED" for k in cites),
        "claimsWithoutVerified": sum(not any(k["status"] == "VERIFIED" for k in c["citations"]) for c in claims),
        "failedValidation": sum(not c["accepted"] for c in claims),
    }


def summarize(rows: list[dict], qs: dict[str, dict], stage: str) -> dict:
    ans, no = [], []
    for r in rows:
        q = qs[r["questionId"]]
        (ans if q["answerable"] else no).append(judge(q, r, stage))
    total = lambda k, xs: sum(x[k] for x in xs)  # noqa: E731
    ratio = lambda n, d: round(n / d, 4) if d else None  # noqa: E731
    p, rc = (
        ratio(total("relevantClaims", ans), total("claims", ans)),
        ratio(total("factsFound", ans), total("facts", ans)),
    )
    both = ans + no
    called = [r for r in rows if r["llmCalled"]]
    return {
        "questions": len(both),
        "answerable": len(ans),
        "unanswerable": len(no),
        "claimPrecision": p,
        "factRecall": rc,
        "factF1": round(2 * p * rc / (p + rc), 4) if p and rc else 0.0,
        "missedFacts": total("facts", ans) - total("factsFound", ans),
        "facts": total("facts", ans),
        "claims": total("claims", both),
        "forbiddenFacts": total("forbidden", both),
        "claimsFailingValidation": total("failedValidation", both),
        "claimsWithoutVerifiedCitation": total("claimsWithoutVerified", both),
        "citationValidity": ratio(total("citationsVerified", both), total("citations", both)),
        "correctAbstention": ratio(total("abstained", no), len(no)),
        "answeredUnanswerable": len(no) - total("abstained", no),
        "falseAbstention": ratio(total("abstained", ans), len(ans)),
        "statusMatch": ratio(total("statusOk", both), len(both)),
        "llmCalls": len(called),
        "schemaFirstPass": ratio(sum(r.get("schemaRetries", 0) == 0 for r in called), len(called)),
        "llmSecondsP50": percentile([r["llmMs"] / 1000 for r in called], 50),
        "llmSecondsP95": percentile([r["llmMs"] / 1000 for r in called], 95),
        "promptTokensMean": ratio(sum(r["promptTokens"] or 0 for r in called), len(called)),
        "completionTokensMean": ratio(sum(r["completionTokens"] or 0 for r in called), len(called)),
        "rejectReasons": dict(
            Counter(x for r in rows for c in r["claims"] if not c["accepted"] for x in c["rejectReasons"])
        ),
    }


def cmd_summarize(a: argparse.Namespace) -> None:
    qs = {q["questionId"]: q for q in questions("all")}
    rows = [json.loads(x) for f in a.files for x in f.read_text(encoding="utf-8").splitlines()]
    only = set(json.loads(SUBSET_PATH.read_text(encoding="utf-8"))["questionIds"]) if a.subset else None
    if a.common:  # 모든 조건에서 실행한 질문만 비교(정답 구간이 없는 질문은 ORACLE에서 빠진다)
        sets = defaultdict(set)
        for r in rows:
            sets[r["condition"]].add(r["questionId"])
        only = set.intersection(*sets.values(), *([only] if only else []))
    out = {}
    for cond in dict.fromkeys(r["condition"] for r in rows):
        sel = [r for r in rows if r["condition"] == cond and (only is None or r["questionId"] in only)]
        for stage in ("raw",) if cond == "PLAIN" else ("raw", "final"):
            out[f"{cond}/{stage}"] = summarize(sel, qs, stage)
    for k, v in out.items():
        print(k, json.dumps(v, ensure_ascii=False))
    if a.verbose:
        for r in rows:
            if only is None or r["questionId"] in only:
                j = judge(qs[r["questionId"]], r, "final" if r["condition"] != "PLAIN" else "raw")
                q = qs[r["questionId"]]
                bad = (
                    (q["answerable"] and (j["factsFound"] < j["facts"] or j["abstained"]))
                    or (not q["answerable"] and not j["abstained"])
                    or j["forbidden"]
                    or not j["statusOk"]
                )
                if bad:
                    print(
                        "\n#",
                        r["condition"],
                        r["questionId"],
                        q["questionType"],
                        q["question"],
                        "→",
                        r["status"],
                        r.get("rawStatus"),
                        r.get("reason"),
                    )
                    print("  기대", q["expectedStatuses"], q["expectedFacts"], "금지", q["forbiddenFacts"])
                    for c in r["claims"]:
                        print(
                            "  -",
                            c["text"],
                            "" if c["accepted"] else c["rejectReasons"],
                            [k["quote"][:60] for k in c["citations"]],
                        )
    if a.out:
        a.out.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


def main() -> None:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(required=True)
    sub.add_parser("subset").set_defaults(fn=cmd_subset)
    r = sub.add_parser("run")
    r.add_argument("--build", type=Path, required=True)
    r.add_argument("--conditions", default="RERANK")
    r.add_argument("--model", default="qwen3-4b-instruct-q4km")
    r.add_argument("--prompt", default=DEFAULT_RAG_PROMPT)
    r.add_argument("--reranker", default="mmarco-mminilmv2-l12")
    r.add_argument("--base-url", default="http://127.0.0.1:11435")
    r.add_argument("--num-ctx", type=int, default=4096)
    r.add_argument("--max-output", type=int, default=768)
    r.add_argument("--subset", action="store_true")
    r.add_argument("--replay", type=Path)
    r.add_argument("--out", type=Path, required=True)
    r.set_defaults(fn=cmd_run)
    s = sub.add_parser("summarize")
    s.add_argument("files", type=Path, nargs="+")
    s.add_argument("--subset", action="store_true")
    s.add_argument("--common", action="store_true")
    s.add_argument("--verbose", action="store_true")
    s.add_argument("--out", type=Path)
    s.set_defaults(fn=cmd_summarize)
    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
