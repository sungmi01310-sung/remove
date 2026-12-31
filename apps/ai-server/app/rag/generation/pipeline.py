"""근거 기반 답변 생성 파이프라인(LangChain Runnable).

질문 점검 → AuthorizedCandidateRetriever(RRF·리랭커) → Context Builder → [근거 충분?]
  → ChatPromptTemplate → 기존 LlmProvider Adapter → PydanticOutputParser → Citation·Grounding 검증

LangChain은 단계 연결에만 쓴다. Agent·Tool·메모리·외부 추적은 쓰지 않으며, 권한은 이 파이프라인 밖(NestJS)에서 끝난다.
"""

from __future__ import annotations

import os
import time
from collections.abc import Sequence
from dataclasses import dataclass, field

os.environ["LANGSMITH_TRACING"] = "false"
os.environ["LANGCHAIN_TRACING_V2"] = "false"

from langchain_core.exceptions import OutputParserException  # noqa: E402
from langchain_core.output_parsers import PydanticOutputParser  # noqa: E402
from langchain_core.prompt_values import PromptValue  # noqa: E402
from langchain_core.runnables import Runnable, RunnableBranch, RunnableLambda  # noqa: E402

from app.llm.budget import estimate_tokens  # noqa: E402
from app.llm.prompts import sanitize_segment_text  # noqa: E402
from app.llm.providers import GenerationConfig, LlmProvider  # noqa: E402
from app.rag.citations.validator import check_citation  # noqa: E402
from app.rag.contexts.builder import BuiltContext, build_context  # noqa: E402
from app.rag.errors import RagInputInvalid  # noqa: E402
from app.rag.generation.prompts import REPAIR, RagPrompt  # noqa: E402
from app.rag.generation.schema import MAX_RAW_OUTPUT_CHARS, LlmRagAnswer, answer_json_schema  # noqa: E402
from app.rag.reranking.provider import RerankerProvider  # noqa: E402
from app.rag.retrieval.langchain_retriever import AuthorizedCandidateRetriever  # noqa: E402
from app.rag.retrieval.ranking import Candidate, RankingConfig, RankingResult  # noqa: E402
from app.rag.validation.conflicts import SourceConflict, detect_numeric_conflicts  # noqa: E402
from app.rag.validation.grounding import ClaimVerdict, validate_claim  # noqa: E402
from app.rag.validation.question import unsupported_reason  # noqa: E402

PIPELINE_NAME = "knowledge-answer-generation"
PIPELINE_VERSION = "1.0.0"
_MESSAGE_OVERHEAD = 64
_SAFETY = 128


@dataclass(frozen=True)
class AbstentionThresholds:
    """dev 데이터로 정한 검색 점수 하한. 확률이 아니며 모델마다 다시 정한다. None이면 쓰지 않는다."""

    min_dense: float | None = None
    min_rerank: float | None = None


@dataclass(frozen=True)
class AnswerConfig:
    generation: GenerationConfig
    max_sources: int = 5
    max_schema_retries: int = 1
    thresholds: AbstentionThresholds = AbstentionThresholds()


@dataclass
class AnswerState:
    question: str
    ranking: RankingResult | None = None
    context: BuiltContext | None = None
    raw: LlmRagAnswer | None = None
    status: str = "GENERATION_FAILED"
    reason: str | None = None
    verdicts: list[ClaimVerdict] = field(default_factory=list)
    conflicts: list[SourceConflict] = field(default_factory=list)
    limitations: list[str] = field(default_factory=list)
    llm_called: bool = False
    schema_retries: int = 0
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    llm_ms: float = 0.0
    total_ms: float = 0.0


def evidence_is_weak(result: RankingResult, t: AbstentionThresholds) -> bool:
    """Top K가 있다는 이유만으로 답하지 않는다: 가장 좋은 후보의 점수가 dev에서 정한 하한보다 낮으면 근거 부족."""
    if not result.items:
        return True
    if t.min_rerank is not None:
        scores = [r.reranker_score for r in result.items if r.reranker_score is not None]
        if scores:
            return max(scores) < t.min_rerank
    if t.min_dense is not None:
        dense = [r.candidate.dense_score for r in result.items if r.candidate.dense_score is not None]
        return not dense or max(dense) < t.min_dense
    return False


def context_budget(prompt: RagPrompt, question: str, g: GenerationConfig) -> int:
    system, user = prompt.split()
    fixed = estimate_tokens(system) + estimate_tokens(user) + estimate_tokens(question) + _MESSAGE_OVERHEAD + _SAFETY
    budget = g.num_ctx - g.max_output_tokens - fixed
    if budget < 256:
        raise RagInputInvalid("CONTEXT_BUDGET_TOO_SMALL")
    return budget


def _messages(pv: PromptValue) -> list[dict[str, str]]:
    role = {"system": "system", "human": "user", "ai": "assistant"}
    return [{"role": role[m.type], "content": str(m.content)} for m in pv.to_messages()]


def build_answer_chain(
    retriever: AuthorizedCandidateRetriever,
    provider: LlmProvider | None,
    prompt: RagPrompt,
    cfg: AnswerConfig,
) -> Runnable[AnswerState, AnswerState]:
    parser: PydanticOutputParser[LlmRagAnswer] = PydanticOutputParser(pydantic_object=LlmRagAnswer)
    template = prompt.template()

    def retrieve(state: AnswerState) -> AnswerState:
        docs = retriever.invoke(state.question)
        if docs:
            state.ranking = docs[0].metadata["result"]
        else:
            state.ranking = retriever.run_ranking(state.question)
        if state.ranking and not evidence_is_weak(state.ranking, cfg.thresholds):
            ranked = [d.metadata["ranked"] for d in docs]
            state.context = build_context(
                ranked, context_budget(prompt, state.question, cfg.generation), cfg.max_sources
            )
        return state

    def abstain(state: AnswerState) -> AnswerState:
        state.status = "INSUFFICIENT_EVIDENCE"
        excluded_all = state.context is not None and not state.context.sources
        state.reason = "CONTEXT_EMPTY" if excluded_all else "RETRIEVAL_SCORE_LOW"
        return state

    def call_llm(state: AnswerState) -> AnswerState:
        assert state.context is not None  # noqa: S101 - 분기 조건이 보장한다
        if provider is None:
            state.reason = "LLM_DISABLED"
            return state
        ctx = state.context
        pv = template.invoke({"context": ctx.text, "question": sanitize_segment_text(state.question)})
        base = _messages(pv)
        messages = base
        schema = answer_json_schema([s.source_id for s in ctx.sources])
        prompt_tokens: int | None = 0
        completion_tokens: int | None = 0
        state.llm_called = True
        for attempt in range(cfg.max_schema_retries + 1):
            resp = provider.generate_json(messages, schema, cfg.generation)
            state.llm_ms += resp.duration_ms
            pt, ct = resp.prompt_tokens, resp.completion_tokens
            prompt_tokens = None if pt is None or prompt_tokens is None else prompt_tokens + pt
            completion_tokens = None if ct is None or completion_tokens is None else completion_tokens + ct
            state.prompt_tokens, state.completion_tokens = prompt_tokens, completion_tokens
            try:
                if resp.done_reason == "length" or len(resp.text) > MAX_RAW_OUTPUT_CHARS:
                    raise ValueError("output truncated")
                state.raw = parser.parse(resp.text)
                return state
            except (OutputParserException, ValueError):
                if attempt < cfg.max_schema_retries:
                    state.schema_retries += 1
                    messages = [*base, {"role": "user", "content": REPAIR}]
        state.reason = "LLM_OUTPUT_INVALID"
        return state

    def validate(state: AnswerState) -> AnswerState:
        return validate_answer(state) if state.raw is not None else state

    def has_context(state: AnswerState) -> bool:
        return state.context is not None and bool(state.context.sources)

    return RunnableLambda(retrieve) | RunnableBranch(
        (has_context, RunnableLambda(call_llm) | RunnableLambda(validate)), RunnableLambda(abstain)
    )


def validate_answer(state: AnswerState) -> AnswerState:
    """LLM 출력에서 검증을 통과한 주장만 남기고 최종 상태를 서버가 정한다."""
    assert state.raw is not None and state.context is not None  # noqa: S101
    raw, sources = state.raw, {s.source_id: s for s in state.context.sources}
    if raw.status == "UNSUPPORTED_QUESTION":
        state.status, state.reason = "UNSUPPORTED_QUESTION", "MODEL_DECLINED"
        return state
    seen: set[str] = set()
    for claim in raw.claims:
        key = "".join(claim.text.split())
        if key in seen:
            continue
        seen.add(key)
        checks = [check_citation(c.sourceId, c.quote, sources) for c in claim.citations]
        heads = " ".join(
            " ".join([c.source.candidate.title, *c.source.candidate.section_path])
            for c in checks
            if c.source is not None
        )
        state.verdicts.append(validate_claim(claim.text, checks, heads))
    ok = [v for v in state.verdicts if v.accepted]
    state.limitations = [t for t in raw.limitations if t and "<" not in t and "http" not in t.lower()]
    if raw.status == "INSUFFICIENT_EVIDENCE" or not ok:
        # 모델이 근거 부족이라고 하면 함께 낸 주장도 쓰지 않는다
        state.status = "INSUFFICIENT_EVIDENCE"
        state.reason = "MODEL_ABSTAINED" if raw.status == "INSUFFICIENT_EVIDENCE" else "NO_VERIFIED_CLAIM"
        for v in ok:
            v.reject_reasons.append("MODEL_ABSTAINED")
        return state
    focus = {
        (c.source_id, c.start - c.source.candidate.source_start, c.end - c.source.candidate.source_start)
        for v in ok
        for c in v.citations
        if c.status == "VERIFIED" and c.source is not None and c.start is not None and c.end is not None
    }
    state.conflicts = detect_numeric_conflicts(state.context.sources, focus)
    cited_docs = {
        c.source.candidate.document_id
        for v in ok
        for c in v.citations
        if c.status == "VERIFIED" and c.source is not None
    }
    if state.conflicts or (raw.status == "CONFLICTING_EVIDENCE" and len(cited_docs) >= 2):
        state.status = "CONFLICTING_EVIDENCE"
    elif raw.status in ("PARTIAL_ANSWER", "CONFLICTING_EVIDENCE") or len(ok) < len(state.verdicts):
        state.status = "PARTIAL_ANSWER"
    else:
        state.status = "ANSWERED"
    return state


def answer_question(
    question: str,
    candidates: Sequence[Candidate],
    ranking: RankingConfig,
    reranker: RerankerProvider | None,
    provider: LlmProvider | None,
    prompt: RagPrompt,
    cfg: AnswerConfig,
) -> AnswerState:
    t0 = time.perf_counter()
    state = AnswerState(question=question)
    reason = unsupported_reason(question)
    if reason:
        state.status, state.reason = "UNSUPPORTED_QUESTION", reason
    else:
        retriever = AuthorizedCandidateRetriever(candidates=list(candidates), ranking=ranking, reranker=reranker)
        state = build_answer_chain(retriever, provider, prompt, cfg).invoke(state)
    state.total_ms = round((time.perf_counter() - t0) * 1000, 1)
    return state
