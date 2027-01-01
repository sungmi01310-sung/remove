"""RAG 검색 평가를 공통 결과 형식으로 남긴다. 채점은 STEP 16 도구(scripts/evaluate_knowledge_retrieval.py)를 그대로 쓴다.

1) python -m scripts.evaluate_knowledge_retrieval build --chunkings SECTION:256:32 --split test --out <폴더>
2) KNOWLEDGE_EVAL_DATABASE_URL=… tsx test/knowledge/tools/eval-candidates.ts <폴더>   (운영과 같은 SQL, 평가 전용 DB)
3) python -m evaluation.rag.run <폴더>

test·test2는 STEP 16에서 이미 쓴 질문이다. 여기서는 설정을 고르지 않고 회귀 확인에만 쓴다(split 이름에 REGRESSION).
작업 폴더에는 질문 벡터와 본문 조각이 들어가므로 Git에 넣지 않는다.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from app.rag.model_registry import resolve
from app.rag.reranking.provider import LocalReranker
from app.rag.retrieval.ranking import RankingConfig
from app.rag.retrieval_settings import load_retrieval_settings
from evaluation.common.datasets import dataset_ref
from evaluation.common.result import EvalResult
from scripts.evaluate_knowledge_retrieval import MODELS, load_run, score_run

RERANKER = "mmarco-mminilmv2-l12"
KEYS = [f"{m}@{k}" for m in ("recall", "precision", "ndcg") for k in (1, 3, 5, 10)] + ["mrr"]


def no_answer(result: dict, threshold: float | None) -> dict | None:
    """답이 없는 질문을 재정렬 점수 기준으로 보류했는지(LLM을 부르기 전 단계만)."""
    if threshold is None:
        return None
    low = [r for r in result["unanswerable"] if r["topRerank"] is None or r["topRerank"] < threshold]
    wrong = [r for r in result["perQuestion"] if r["topRerank"] is None or r["topRerank"] < threshold]
    return {
        "noAnswerQuestions": len(result["unanswerable"]),
        "abstainedBeforeLlm": len(low),
        "answerableQuestions": len(result["perQuestion"]),
        "wronglyAbstained": len(wrong),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("dir", type=Path)
    ap.add_argument("--threads", type=int, default=4)
    a = ap.parse_args()
    st = load_retrieval_settings()
    rr = LocalReranker(resolve(RERANKER, "RERANKER"), MODELS, a.threads)
    rr.score("준비", ["준비"])
    for path in sorted(a.dir.glob("*.build.json")):
        build = load_run(path)[0]
        split = build["split"]
        version = "v2_test" if split == "test2" else "v1"
        for strategy in ("DENSE_ONLY", "LEXICAL_ONLY", "HYBRID_RRF", "HYBRID_RRF_RERANK"):
            use = rr if strategy == "HYBRID_RRF_RERANK" else None
            r = score_run(path, RankingConfig(strategy, st.rrf_k, st.fused_top, st.rerank_top, 10), use)
            m = {k: round(v, 4) for k, v in r["metrics"].items() if k in KEYS}
            m["contextTokensTop5"] = round(r["metrics"]["contextTokens@5"], 1)
            # 문맥 재현율: 정답 구간 중 LLM에 넘기는 상위 finalTop개 조각에 든 비율
            m["contextRecall"] = round(r["metrics"][f"recall@{st.final_top}"], 4)
            if use:
                m["abstention"] = no_answer(r, st.min_rerank.get(rr.spec.model_key))
            res = EvalResult(
                engine="rag",
                name=f"retrieval-{split}-{strategy.lower().replace('_', '-')}",
                dataset=dataset_ref("knowledge-qa-ko", version, "dev" if split == "dev" else f"{split}-REGRESSION"),
                config={
                    "strategy": strategy,
                    "embedding": build["modelKey"],
                    "reranker": r["reranker"],
                    "chunking": build["chunking"],
                    "rrfK": st.rrf_k,
                    "fusedTop": st.fused_top,
                    "rerankTop": r["rerankTop"],
                    "finalTop": st.final_top,
                    "settingsVersion": st.version,
                },
                metrics=m,
                sample_count=r["evaluated"],
                model_version=build["modelKey"],
                latency={"searchMs": r["latencyMs"]},
                limitations=[
                    "질문과 문서는 같은 과정에서 AI 도구로 만든 합성 자료다. 실제 기관 문서의 성능이 아니다.",
                    "문서 27개, 조각 143개의 작은 모음이다.",
                    "지연은 다른 평가가 함께 돌 때 잰 값이라 성능 비교에 쓰지 않는다.",
                ],
            )
            res.write()
            print(split, strategy, {k: m[k] for k in ("recall@1", "recall@3", "recall@5", "mrr", "ndcg@5")})
            print("   ", m.get("abstention"))


if __name__ == "__main__":
    main()
