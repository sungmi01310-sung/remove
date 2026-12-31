"""검색 기본 설정 파일(retrieval_config.json) 로더."""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from app.rag.chunking.chunker import ChunkConfig
from app.rag.retrieval.ranking import RetrievalStrategy

CONFIG_PATH = Path(__file__).with_name("retrieval_config.json")


@dataclass(frozen=True)
class RetrievalSettings:
    version: str
    chunking: ChunkConfig
    strategy: RetrievalStrategy
    rrf_k: int
    fused_top: int
    rerank_top: int
    final_top: int
    min_dense: dict[str, float]
    min_rerank: dict[str, float]


@lru_cache(maxsize=1)
def load_retrieval_settings() -> RetrievalSettings:
    r = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    c = r["chunking"]
    return RetrievalSettings(
        r["version"],
        ChunkConfig(c["strategy"], c["size"], c["overlap"]),
        r["strategy"],
        r["rrfK"],
        r["fusedTop"],
        r["rerankTop"],
        r["finalTop"],
        r["minDenseScore"],
        r["minRerankScore"],
    )
