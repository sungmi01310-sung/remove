"""Knowledge AI 실행 서비스(STEP 16). HTTP 계층과 app.rag 알고리즘 사이에서 모델 수명·동시성·오류 변환을 맡는다.

- 임베딩·리랭커는 슬롯 1개, LLM은 STEP 15 일지 생성과 같은 슬롯을 쓴다(CPU·메모리 보호).
- 로그·지표에는 질문·문서 본문·답변·ID를 남기지 않는다(고정 코드·건수·시간만).
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import threading
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any, TypeVar

from app.core.config import Settings
from app.core.exceptions import AppError
from app.core.metrics import AiMetrics
from app.engines.therapy_note import build_provider
from app.llm.errors import LlmError
from app.llm.model_registry import resolve_model
from app.llm.providers import GenerationConfig, LlmProvider
from app.rag.chunking.chunker import CHUNKER_VERSION, ChunkConfig, chunk_document
from app.rag.embeddings.provider import LocalEmbeddingProvider
from app.rag.errors import RagError, RagInputInvalid, RagModelUnavailable
from app.rag.model_registry import installed, load_manifest, resolve
from app.rag.normalization import NORMALIZER_VERSION, normalize
from app.rag.parsers.base import ParserLimits
from app.rag.parsers.sandbox import parse_in_subprocess
from app.rag.reranking.provider import LocalReranker
from app.rag.retrieval.ranking import Candidate, RankingConfig, RankingResult, rank_candidates
from app.rag.retrieval_settings import load_retrieval_settings
from app.schemas.knowledge import (
    ChunkingOptions,
    KnowledgeAnswerRequest,
    KnowledgeAnswerResponse,
    KnowledgeCandidateIn,
    KnowledgeChunkOut,
    KnowledgeEmbeddingRequest,
    KnowledgeEmbeddingResponse,
    KnowledgeModelsResponse,
    KnowledgeModelState,
    KnowledgeProcessRequest,
    KnowledgeProcessResponse,
    KnowledgeRankRequest,
    KnowledgeRankResponse,
    PageSpan,
)
from app.services.model_resources import ModelCapacityExceeded, ModelResourceManager
from app.services.storage import StorageReader

logger = logging.getLogger("app.knowledge")
T = TypeVar("T")
HEALTH_TTL_SECONDS = 15.0


def _candidate(c: KnowledgeCandidateIn) -> Candidate:
    return Candidate(
        chunk_id=str(c.chunk_id),
        document_id=str(c.document_id),
        document_version_id=str(c.document_version_id),
        title=c.title,
        section_path=tuple(c.section_path),
        content=c.content,
        source_start=c.source_start,
        source_end=c.source_end,
        page_start=c.page_start,
        page_end=c.page_end,
        dense_rank=c.dense_rank,
        dense_score=c.dense_score,
        lexical_rank=c.lexical_rank,
        lexical_score=c.lexical_score,
    )


class KnowledgeService:
    def __init__(
        self,
        settings: Settings,
        storage: StorageReader,
        metrics: AiMetrics,
        llm_semaphore: asyncio.Semaphore,
        provider: LlmProvider | None = None,
        resources: ModelResourceManager | None = None,
    ) -> None:
        self._resources = resources
        self._s = settings
        self._storage = storage
        self._metrics = metrics
        self._llm_slot = llm_semaphore
        self._model_slot = asyncio.Semaphore(1)
        self._parse_slot = asyncio.Semaphore(1)
        self._root = Path(settings.rag_models_dir)
        self._embedders: dict[str, LocalEmbeddingProvider] = {}
        self._reranker: LocalReranker | None = None
        self._provider = provider
        self._lock = threading.Lock()
        self._llm_health: tuple[float, tuple[bool, str | None]] | None = None

    # ── 모델 ─────────────────────────────────────────────

    def embedder(self, model_id: str) -> LocalEmbeddingProvider:
        spec = resolve(model_id, "EMBEDDING")
        with self._lock:
            if model_id not in self._embedders:
                self._embedders[model_id] = LocalEmbeddingProvider(
                    spec, self._root, self._s.rag_threads, self._resources
                )
            return self._embedders[model_id]

    def reranker(self) -> LocalReranker | None:
        if not self._s.rag_reranker_enabled:
            return None
        with self._lock:
            if self._reranker is None:
                spec = resolve(self._s.rag_reranker_model_id, "RERANKER")
                self._reranker = LocalReranker(spec, self._root, self._s.rag_threads, resources=self._resources)
            return self._reranker

    def llm(self) -> LlmProvider:
        with self._lock:
            if self._provider is None:
                s = self._s
                self._provider = build_provider(s, resolve_model(s.llm_model_id, s.environment, s.llm_provider))
            return self._provider

    def _llm_status(self) -> tuple[bool, str | None]:
        if not self._s.llm_enabled:
            return False, "DISABLED_BY_CONFIG"
        now = time.monotonic()
        if self._llm_health and now - self._llm_health[0] < HEALTH_TTL_SECONDS:
            return self._llm_health[1]
        try:
            result = self.llm().health()
        except LlmError as exc:
            result = (False, exc.code)
        self._llm_health = (now, result)
        return result

    def status(self) -> tuple[bool, str | None]:
        """기동·Capability용 가벼운 점검(모델을 로드하지 않음)."""
        if not self._s.rag_enabled:
            return False, "DISABLED_BY_CONFIG"
        try:
            if not installed(self._root, resolve(self._s.rag_embedding_model_id, "EMBEDDING")):
                return False, "RAG_MODEL_NOT_INSTALLED"
        except RagModelUnavailable as exc:
            return False, exc.code
        return True, None

    async def models(self) -> KnowledgeModelsResponse:
        from app.rag.generation.prompts import DEFAULT_RAG_PROMPT

        cfg = load_retrieval_settings()
        ok, reason = await asyncio.to_thread(self._llm_status)
        states = []
        for spec in load_manifest().values():
            is_emb = spec.kind == "EMBEDDING"
            e = self._embedders.get(spec.model_id) if is_emb else None
            r = self._reranker if not is_emb and self._reranker and self._reranker.spec == spec else None
            states.append(
                KnowledgeModelState(
                    model_id=spec.model_id,
                    model_key=spec.model_key,
                    kind=spec.kind,
                    license=spec.license,
                    dimension=spec.dimension,
                    max_sequence_length=spec.max_sequence_length,
                    installed=installed(self._root, spec),
                    loaded=bool((e or r) and (e or r).load_ms is not None),  # type: ignore[union-attr]
                    active=spec.model_id
                    == (self._s.rag_embedding_model_id if is_emb else self._s.rag_reranker_model_id),
                )
            )
        return KnowledgeModelsResponse(
            enabled=self._s.rag_enabled,
            retrieval_config_version=cfg.version,
            chunking=ChunkingOptions(
                strategy=cfg.chunking.strategy, size=cfg.chunking.size, overlap=cfg.chunking.overlap
            ),
            strategy=cfg.strategy if self._s.rag_reranker_enabled else "HYBRID_RRF",
            reranker_enabled=self._s.rag_reranker_enabled,
            prompt_version=DEFAULT_RAG_PROMPT,
            llm_available=ok,
            llm_unavailable_reason=reason,
            llm_model_id=self._s.llm_model_id,
            models=states,
        )

    # ── 공통 실행 ────────────────────────────────────────

    async def _guard(
        self, operation: str, slot: asyncio.Semaphore, limit_s: float, wait: float, fn: Callable[[], Awaitable[T]]
    ) -> T:
        if not self._s.rag_enabled:
            raise AppError("KNOWLEDGE_UNAVAILABLE", status_code=422, retryable=False)
        try:
            await asyncio.wait_for(slot.acquire(), timeout=wait)
        except TimeoutError as exc:
            self._metrics.capacity_rejections.inc()
            self._metrics.rag_operations_total.labels(operation, "capacity_exceeded").inc()
            raise AppError("CAPACITY_EXCEEDED", status_code=503, retryable=True) from exc
        t0 = time.perf_counter()
        outcome, code = "error", "INTERNAL_SERVER_ERROR"
        # 시간 초과로 응답한 뒤에도 worker thread는 남은 계산을 마칠 때까지 돈다 → 끝난 뒤에 슬롯을 돌려준다
        task = asyncio.ensure_future(fn())
        try:
            result = await asyncio.wait_for(asyncio.shield(task), timeout=limit_s)
            outcome, code = "success", ""
            return result
        except TimeoutError as exc:
            outcome, code = "timeout", "INFERENCE_TIMEOUT"
            raise AppError("INFERENCE_TIMEOUT", status_code=504, retryable=True) from exc
        except ModelCapacityExceeded as exc:
            outcome, code = "capacity_exceeded", "MODEL_MEMORY_BUDGET"
            raise AppError("CAPACITY_EXCEEDED", status_code=503, retryable=True) from exc
        except RagError as exc:
            code = exc.code
            public = (
                "KNOWLEDGE_MODEL_UNAVAILABLE" if isinstance(exc, RagModelUnavailable) else "KNOWLEDGE_INPUT_INVALID"
            )
            if exc.retryable:
                public = "SERVICE_UNAVAILABLE"
            raise AppError(public, message=exc.code, status_code=exc.status_code, retryable=exc.retryable) from exc  # type: ignore[arg-type]
        except LlmError as exc:
            code = exc.code
            public = "LLM_PROVIDER_UNAVAILABLE" if exc.retryable else "LLM_MODEL_NOT_ALLOWED"
            raise AppError(public, status_code=exc.status_code, retryable=exc.retryable) from exc  # type: ignore[arg-type]
        except AppError as exc:
            code = exc.code
            raise
        finally:
            if task.done():
                slot.release()
            else:

                def _late(t: asyncio.Task[Any]) -> None:
                    slot.release()
                    if not t.cancelled():
                        t.exception()

                task.add_done_callback(_late)
            elapsed = time.perf_counter() - t0
            self._metrics.rag_operations_total.labels(operation, outcome).inc()
            self._metrics.rag_operation_duration_seconds.labels(operation).observe(elapsed)
            if code:
                self._metrics.rag_errors_total.labels(operation, code).inc()
            logger.info(
                "knowledge_operation",
                extra={
                    "event": "KNOWLEDGE_OPERATION",
                    "operation": operation,
                    "status": outcome.upper(),
                    "durationMs": round(elapsed * 1000, 1),
                    "errorCode": code or None,
                },
            )

    # ── 문서 처리 ────────────────────────────────────────

    async def process(self, req: KnowledgeProcessRequest) -> KnowledgeProcessResponse:
        return await self._guard(
            "process",
            self._parse_slot,
            self._s.rag_process_timeout_seconds,
            self._s.rag_process_timeout_seconds,
            lambda: asyncio.to_thread(self._process, req),
        )

    def _process(self, req: KnowledgeProcessRequest) -> KnowledgeProcessResponse:
        s = self._s
        if req.file.size_bytes > s.rag_max_document_bytes:
            raise RagInputInvalid("DOCUMENT_TOO_LARGE")
        data = self._storage.read_document(req.file, str(req.organization_id))
        t0 = time.perf_counter()
        doc = parse_in_subprocess(
            req.source_format,
            data,
            ParserLimits(s.rag_max_pages, s.rag_max_characters),
            s.rag_parser_timeout_seconds,
            s.rag_parser_max_memory_bytes,
        )
        t1 = time.perf_counter()
        norm = normalize(doc)
        t2 = time.perf_counter()
        c = req.chunking
        cfg = ChunkConfig(c.strategy, c.size, c.overlap) if c else load_retrieval_settings().chunking
        emb = self.embedder(req.embedding_model_id)
        chunks = chunk_document(doc, norm, req.title, cfg, emb, emb.max_body_tokens)
        t3 = time.perf_counter()
        warnings = list(doc.warnings)
        if norm.dropped_spans:
            warnings.append("REPEATED_HEADER_FOOTER_REMOVED")
        self._metrics.rag_chunks_created_total.inc(len(chunks))
        return KnowledgeProcessResponse(
            document_version_id=req.document_version_id,
            parser_name=doc.parser_name,
            parser_version=doc.parser_version,
            normalizer_version=NORMALIZER_VERSION,
            chunker_version=CHUNKER_VERSION,
            chunking=ChunkingOptions(strategy=cfg.strategy, size=cfg.size, overlap=cfg.overlap),
            chunking_config_hash=cfg.config_hash(emb.spec.model_key),
            source_text_sha256=hashlib.sha256(doc.text.encode("utf-8", "surrogatepass")).hexdigest(),
            character_count=len(doc.text),
            page_count=len(doc.pages) or None,
            pages=[PageSpan(page_number=p.page_number, start=p.start, end=p.end) for p in doc.pages],
            section_count=sum(1 for x in doc.sections if x.title),
            chunks=[
                KnowledgeChunkOut(
                    index=x.index,
                    content=x.content,
                    search_text=x.search_text,
                    source_start=x.source_start,
                    source_end=x.source_end,
                    page_start=x.page_start,
                    page_end=x.page_end,
                    section_path=list(x.section_path),
                    token_count=x.token_count,
                    content_hash=x.content_hash,
                )
                for x in chunks
            ],
            warnings=warnings,
            timings={
                "parseMs": round((t1 - t0) * 1000, 1),
                "normalizeMs": round((t2 - t1) * 1000, 1),
                "chunkMs": round((t3 - t2) * 1000, 1),
            },
        )

    # ── 임베딩·검색 ─────────────────────────────────────

    async def embed(self, req: KnowledgeEmbeddingRequest) -> KnowledgeEmbeddingResponse:
        # 질문 임베딩은 사용자가 기다리므로 짧게, 문서 배치는 앞 배치가 끝날 때까지 기다린다
        wait = self._s.rag_query_wait_seconds if req.purpose == "QUERY" else self._s.rag_model_timeout_seconds
        return await self._guard(
            f"embed_{req.purpose.lower()}",
            self._model_slot,
            self._s.rag_model_timeout_seconds,
            wait,
            lambda: asyncio.to_thread(self._embed, req),
        )

    def _embed(self, req: KnowledgeEmbeddingRequest) -> KnowledgeEmbeddingResponse:
        emb = self.embedder(req.model_id)
        if req.expected_model_key is not None and req.expected_model_key != emb.spec.model_key:
            raise RagModelUnavailable("EMBEDDING_MODEL_KEY_MISMATCH")
        t0 = time.perf_counter()
        vec = emb.embed(list(req.texts), req.purpose, self._s.rag_embedding_batch_size)
        self._metrics.rag_embeddings_total.labels(emb.spec.model_id, req.purpose).inc(len(req.texts))
        return KnowledgeEmbeddingResponse(
            model_id=emb.spec.model_id,
            model_key=emb.spec.model_key,
            dimension=vec.shape[1],
            normalized=True,
            vectors=vec.astype(float).tolist(),
            duration_ms=round((time.perf_counter() - t0) * 1000, 1),
        )

    def _ranking_config(self, req: KnowledgeRankRequest) -> RankingConfig:
        c = load_retrieval_settings()
        return RankingConfig(
            strategy=req.strategy or (c.strategy if self._s.rag_reranker_enabled else "HYBRID_RRF"),
            rrf_k=c.rrf_k,
            fused_top=c.fused_top,
            rerank_top=c.rerank_top,
            final_top=req.final_top or c.final_top,
        )

    def _thresholds(self, req: KnowledgeRankRequest) -> Any:
        from app.rag.generation.pipeline import AbstentionThresholds

        c = load_retrieval_settings()
        return AbstentionThresholds(
            min_dense=c.min_dense.get(req.embedding_model_key or ""),
            min_rerank=c.min_rerank.get(self._reranker.spec.model_key) if self._reranker else None,
        )

    async def rank(self, req: KnowledgeRankRequest) -> KnowledgeRankResponse:
        return await self._guard(
            "rank",
            self._model_slot,
            self._s.rag_model_timeout_seconds,
            self._s.rag_query_wait_seconds,
            lambda: asyncio.to_thread(self._rank, req),
        )

    def _rank(self, req: KnowledgeRankRequest) -> KnowledgeRankResponse:
        from app.rag.generation.pipeline import evidence_is_weak

        cfg = self._ranking_config(req)
        reranker = self.reranker() if cfg.strategy == "HYBRID_RRF_RERANK" else None
        result = rank_candidates(req.question, [_candidate(c) for c in req.candidates], cfg, reranker)
        self._record_retrieval(result)
        weak = evidence_is_weak(result, self._thresholds(req))
        from app.rag.generation.output import ranked_items, retrieval_metadata

        return KnowledgeRankResponse(
            items=ranked_items(result, None),
            retrieval=retrieval_metadata(
                result,
                None,
                load_retrieval_settings().version,
                req.embedding_model_key,
                self._reranker_key(result),
                weak,
            ),
        )

    def _reranker_key(self, result: RankingResult) -> str | None:
        used = result.executed_strategy == "HYBRID_RRF_RERANK" and self._reranker is not None
        return self._reranker.spec.model_key if used and self._reranker else None

    def _record_retrieval(self, r: RankingResult) -> None:
        self._metrics.rag_retrieval_total.labels(r.executed_strategy).inc()
        if r.rerank_ms:
            self._metrics.rag_rerank_duration_seconds.observe(r.rerank_ms / 1000)

    # ── 답변 생성 ────────────────────────────────────────

    async def answer(self, req: KnowledgeAnswerRequest) -> KnowledgeAnswerResponse:
        return await self._guard(
            "answer",
            self._llm_slot,
            self._s.llm_timeout_seconds,
            self._s.concurrency_wait_seconds,
            lambda: asyncio.to_thread(self._answer, req),
        )

    def generation_config(self) -> GenerationConfig:
        s = self._s
        return GenerationConfig(
            temperature=s.llm_temperature,
            seed=s.llm_seed,
            top_p=1.0,
            num_ctx=s.rag_num_ctx,
            max_output_tokens=s.rag_max_output_tokens,
        )

    def _answer(self, req: KnowledgeAnswerRequest) -> KnowledgeAnswerResponse:
        from app.rag.generation.output import build_response
        from app.rag.generation.pipeline import AnswerConfig, answer_question
        from app.rag.generation.prompts import RAG_PROMPTS

        s = self._s
        if req.llm_model_id != s.llm_model_id:
            raise AppError("LLM_MODEL_NOT_ALLOWED", status_code=422, retryable=False)
        prompt = RAG_PROMPTS.get(req.prompt_version)
        if prompt is None:
            raise RagInputInvalid("PROMPT_VERSION_UNKNOWN")
        ok, reason = self._llm_status()
        if not ok:
            retry = reason not in ("DISABLED_BY_CONFIG", "LLM_MODEL_NOT_ALLOWED", "LLM_MODEL_DIGEST_MISMATCH")
            raise AppError("LLM_PROVIDER_UNAVAILABLE", status_code=503 if retry else 422, retryable=retry)
        ranking = self._ranking_config(req)
        reranker = self.reranker() if ranking.strategy == "HYBRID_RRF_RERANK" else None
        provider = self.llm()
        gen = self.generation_config()
        state = answer_question(
            req.question,
            [_candidate(c) for c in req.candidates],
            ranking,
            reranker,
            provider,
            prompt,
            AnswerConfig(gen, s.rag_max_sources, s.rag_max_schema_retries, self._thresholds(req)),
        )
        if state.ranking is not None:
            self._record_retrieval(state.ranking)
        self._metrics.rag_answers_total.labels(state.status).inc()
        for v in state.verdicts:
            for r in v.reject_reasons:
                self._metrics.rag_claim_rejections_total.labels(r).inc()
        for v in state.verdicts:
            for c in v.citations:
                self._metrics.rag_citations_total.labels(c.status).inc()
        if state.llm_called:
            self._metrics.rag_generation_duration_seconds.observe(state.llm_ms / 1000)
        return build_response(
            req.question_id,
            state,
            provider.identity() if state.llm_called else None,
            prompt,
            gen,
            load_retrieval_settings().version,
            req.embedding_model_key,
            self._reranker_key(state.ranking) if state.ranking else None,
        )
