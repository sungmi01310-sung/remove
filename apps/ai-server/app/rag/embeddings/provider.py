"""임베딩 Provider(로컬 SentenceTransformer). 질문·문서 접두어를 모델 규칙대로 붙이고 L2 정규화한다."""

from __future__ import annotations

import os
import threading
import time
from abc import ABC, abstractmethod
from contextlib import nullcontext
from pathlib import Path
from typing import Any, Literal

import numpy as np

from app.rag.errors import RagInputInvalid, RagModelUnavailable
from app.rag.model_registry import RagModelSpec, installed, verify_files, weight_bytes
from app.services.model_resources import ModelResourceManager

EmbeddingPurpose = Literal["QUERY", "PASSAGE"]


def force_offline() -> None:
    """transformers import 전에 호출. 실행 중 모델 저장소·추적 서비스 접속을 막는다."""
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"


class EmbeddingProvider(ABC):
    spec: RagModelSpec

    @abstractmethod
    def embed(self, texts: list[str], purpose: EmbeddingPurpose, batch_size: int) -> np.ndarray: ...

    @abstractmethod
    def offsets(self, text: str) -> list[tuple[int, int]]: ...

    @property
    @abstractmethod
    def max_body_tokens(self) -> int: ...


def check_vectors(vec: np.ndarray, count: int, dimension: int) -> np.ndarray:
    """차원·유한값·영벡터 검사. 잘못된 벡터는 저장하지 않는다."""
    if vec.shape != (count, dimension):
        raise RagModelUnavailable("EMBEDDING_DIMENSION_MISMATCH")
    if not np.isfinite(vec).all():
        raise RagModelUnavailable("EMBEDDING_NOT_FINITE")
    norms = np.linalg.norm(vec, axis=1)
    if count and not np.allclose(norms, 1.0, atol=1e-3):
        raise RagModelUnavailable("EMBEDDING_NOT_NORMALIZED")
    return vec


class LocalEmbeddingProvider(EmbeddingProvider):
    def __init__(
        self, spec: RagModelSpec, root: Path, threads: int = 2, resources: ModelResourceManager | None = None
    ) -> None:
        self.spec = spec
        self._root = root
        self._threads = threads
        self._model: Any = None
        self._tokenizer: Any = None
        self._lock = threading.Lock()
        self.load_ms: float | None = None
        self._resources = resources
        if resources is not None:
            resources.register(
                spec.model_id,
                "EMBEDDING",
                estimate_bytes=weight_bytes(root, spec),
                installed=lambda: installed(root, spec),
                load=self.load,
                unload=self.unload,
            )

    def unload(self) -> None:
        with self._lock:
            self._model = None
            self.load_ms = None

    def _tok(self) -> Any:
        """Tokenizer만 가볍게 로드한다(청킹에는 모델 가중치가 필요 없다)."""
        with self._lock:
            if self._tokenizer is None:
                from tokenizers import Tokenizer

                path = verify_files(self._root, self.spec) / "tokenizer.json"
                tok = Tokenizer.from_file(str(path))
                tok.no_truncation()
                tok.no_padding()
                self._tokenizer = tok
            return self._tokenizer

    def offsets(self, text: str) -> list[tuple[int, int]]:
        return [tuple(o) for o in self._tok().encode(text, add_special_tokens=False).offsets]

    def token_count(self, text: str) -> int:
        return len(self._tok().encode(text, add_special_tokens=True).ids)

    @property
    def max_body_tokens(self) -> int:
        prefix = len(self._tok().encode(self.spec.passage_prefix, add_special_tokens=True).ids)
        return self.spec.max_sequence_length - prefix

    def load(self) -> Any:
        self._tok()
        with self._lock:
            if self._model is None:
                t0 = time.perf_counter()
                force_offline()
                import torch
                from sentence_transformers import SentenceTransformer

                torch.set_num_threads(self._threads)
                model = SentenceTransformer(
                    str(verify_files(self._root, self.spec)),
                    device="cpu",
                    local_files_only=True,
                    trust_remote_code=False,
                )
                model.max_seq_length = self.spec.max_sequence_length
                model.eval()
                self._model = model
                self.load_ms = round((time.perf_counter() - t0) * 1000, 1)
            return self._model

    def embed(self, texts: list[str], purpose: EmbeddingPurpose, batch_size: int) -> np.ndarray:
        if not texts or any(not t.strip() for t in texts):
            raise RagInputInvalid("EMBEDDING_INPUT_EMPTY")
        prefix = self.spec.query_prefix if purpose == "QUERY" else self.spec.passage_prefix
        inputs = [prefix + t for t in texts]
        if any(self.token_count(t) > self.spec.max_sequence_length for t in inputs):
            raise RagInputInvalid("EMBEDDING_INPUT_TOO_LONG")  # 조용히 잘라내지 않는다
        with self._resources.lease(self.spec.model_id) if self._resources else nullcontext():
            vec = self.load().encode(
                inputs, batch_size=batch_size, normalize_embeddings=True, convert_to_numpy=True, show_progress_bar=False
            )
        return check_vectors(np.asarray(vec, dtype=np.float32), len(texts), self.spec.dimension or 0)
