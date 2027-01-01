"""Cross-Encoder 리랭커(로컬). 점수는 정답 확률이 아니라 순서를 정하는 값이다."""

from __future__ import annotations

import threading
import time
from abc import ABC, abstractmethod
from contextlib import nullcontext
from pathlib import Path
from typing import Any

import numpy as np

from app.rag.embeddings.provider import force_offline
from app.rag.errors import RagModelUnavailable
from app.rag.model_registry import RagModelSpec, installed, verify_files, weight_bytes
from app.services.model_resources import ModelResourceManager


class RerankerProvider(ABC):
    spec: RagModelSpec

    @abstractmethod
    def score(self, query: str, passages: list[str]) -> list[float]: ...


class LocalReranker(RerankerProvider):
    def __init__(
        self,
        spec: RagModelSpec,
        root: Path,
        threads: int = 2,
        batch_size: int = 8,
        resources: ModelResourceManager | None = None,
    ) -> None:
        self.spec = spec
        self._root = root
        self._threads = threads
        self._batch = batch_size
        self._model: Any = None
        self._lock = threading.Lock()
        self.load_ms: float | None = None
        self._resources = resources
        if resources is not None:
            resources.register(
                spec.model_id,
                "RERANKER",
                estimate_bytes=weight_bytes(root, spec),
                installed=lambda: installed(root, spec),
                load=self.load,
                unload=self.unload,
            )

    def unload(self) -> None:
        with self._lock:
            self._model = None
            self.load_ms = None

    def load(self) -> Any:
        with self._lock:
            if self._model is None:
                t0 = time.perf_counter()
                path = verify_files(self._root, self.spec)
                force_offline()
                import torch
                from sentence_transformers import CrossEncoder

                torch.set_num_threads(self._threads)
                self._model = CrossEncoder(
                    str(path),
                    device="cpu",
                    max_length=self.spec.max_sequence_length,
                    local_files_only=True,
                    trust_remote_code=False,
                )
                self.load_ms = round((time.perf_counter() - t0) * 1000, 1)
            return self._model

    def score(self, query: str, passages: list[str]) -> list[float]:
        if not passages:
            return []
        with self._resources.lease(self.spec.model_id) if self._resources else nullcontext():
            s = self.load().predict([(query, p) for p in passages], batch_size=self._batch, show_progress_bar=False)
        arr = np.asarray(s, dtype=np.float64).reshape(-1)
        if arr.shape != (len(passages),) or not np.isfinite(arr).all():
            raise RagModelUnavailable("RERANKER_OUTPUT_INVALID")
        return [float(x) for x in arr]
