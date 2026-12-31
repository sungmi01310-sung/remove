"""LangChain Retriever. 검색 범위는 생성자에 주입된 후보로 고정된다 — 질문·LLM이 범위를 넓힐 수 없다."""

from __future__ import annotations

from typing import Any

from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.documents import Document
from langchain_core.retrievers import BaseRetriever
from pydantic import ConfigDict

from app.rag.retrieval.ranking import RankingConfig, RankingResult, rank_candidates


class AuthorizedCandidateRetriever(BaseRetriever):
    model_config = ConfigDict(arbitrary_types_allowed=True)

    candidates: list[Any]
    ranking: RankingConfig
    reranker: Any = None

    def run_ranking(self, query: str) -> RankingResult:
        return rank_candidates(query, self.candidates, self.ranking, self.reranker)

    def _get_relevant_documents(self, query: str, *, run_manager: CallbackManagerForRetrieverRun) -> list[Document]:
        result = self.run_ranking(query)
        return [
            Document(
                id=r.candidate.chunk_id, page_content=r.candidate.content, metadata={"ranked": r, "result": result}
            )
            for r in result.items
        ]
