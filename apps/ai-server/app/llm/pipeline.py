"""치료 일지 초안 생성 파이프라인(2단계: LLM 사실 추출 → 서버 검증·SOAP 조립).

1. 입력 해시 재계산(Worker가 보낸 inputHash와 다르면 거부)
2. Prompt Injection 의심 세그먼트 표시(데이터로만 취급, 지시는 따르지 않음)
3. Token 예산에 맞춰 세그먼트 단위 Chunk 분할(조용한 잘라내기 없음)
4. Chunk별 LLM 구조화 추출 — 스키마 실패 시 최대 N회(≤2) 재시도, 초과 시 LLM_OUTPUT_INVALID
5. 사실 검증 → 중복 병합 → 빠진 지시·일정 규칙 보완 → 모순 표시 → factId 부여 → SOAP 결정적 조립
"""

from __future__ import annotations

import hashlib
import json
import time
from dataclasses import dataclass
from typing import Any

from pydantic import ValidationError

from app.llm.budget import Budget, chunk_segments, estimate_tokens
from app.llm.compact import COMPACT_SCHEMA, parse_compact
from app.llm.errors import LlmInputInvalid, LlmOutputInvalid
from app.llm.extraction import LlmExtraction, LlmFactCandidate, extraction_json_schema
from app.llm.plan_rules import add_rule_plans
from app.llm.prompts import COMPACT_REPAIR_MESSAGE, REPAIR_MESSAGE, PromptTemplate, render_messages
from app.llm.providers import GenerationConfig, LlmProvider
from app.llm.soap import build_soap
from app.llm.validation import (
    CRITICAL_REASONS,
    FactVerdict,
    detect_contradictions,
    injection_flags,
    normalize_for_match,
    validate_fact,
)
from app.schemas.therapy_note import NoteGenerationInput, NoteSegmentIn

ENGINE_NAME = "therapy-note-generation"
# 1.1.0: 지시·수행 구분 검증 추가. 1.2.0: 빠진 지시·일정을 규칙으로 보완, "하지 마세요"를 부정으로 인식
ENGINE_VERSION = "1.2.0"


def canonical_input(segments: list[NoteSegmentIn]) -> str:
    """Worker(TS)와 같은 규칙: [[segmentIndex, speakerLabel, text], ...]의 간결한 JSON."""
    return json.dumps(
        [[s.segment_index, s.speaker_label, s.text] for s in segments], ensure_ascii=False, separators=(",", ":")
    )


def input_hash(segments: list[NoteSegmentIn]) -> str:
    return hashlib.sha256(canonical_input(segments).encode("utf-8")).hexdigest()


def _sha(obj: Any) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


@dataclass(frozen=True)
class PipelineLimits:
    max_chunks: int
    max_schema_retries: int


def _extract_chunk(
    provider: LlmProvider,
    template: PromptTemplate,
    chunk: list[NoteSegmentIn],
    schema: dict[str, Any],
    config: GenerationConfig,
    max_retries: int,
    usage: dict[str, Any],
) -> tuple[list[LlmFactCandidate], int]:
    system, user = render_messages(template, chunk)
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    retries = 0
    for attempt in range(max_retries + 1):
        resp = provider.generate_json(messages, schema, config)
        usage["calls"] += 1
        usage["llmMs"] += resp.duration_ms
        for key, val in (("prompt", resp.prompt_tokens), ("completion", resp.completion_tokens)):
            usage[key] = None if (val is None or usage[key] is None) else usage[key] + val
        try:
            if resp.done_reason == "length":
                raise ValueError("output truncated")
            if template.compact:
                return parse_compact(resp.text, chunk), retries
            return list(LlmExtraction.model_validate_json(resp.text).facts), retries
        except (ValidationError, ValueError):
            if attempt == max_retries:
                break
            retries += 1
            # 직전 출력 내용은 다시 넣지 않는다(오류 내용이 다음 생성에 섞이지 않도록) — 수정 지시만 추가
            messages = [
                *messages[:2],
                {"role": "user", "content": COMPACT_REPAIR_MESSAGE if template.compact else REPAIR_MESSAGE},
            ]
    raise LlmOutputInvalid("LLM_OUTPUT_INVALID")


def _merge(verdicts: list[FactVerdict]) -> list[FactVerdict]:
    merged: dict[tuple[str, str, str, bool], FactVerdict] = {}
    for v in verdicts:
        c = v.candidate
        key = (c.category, normalize_for_match(c.statement), c.laterality, c.negated)
        if key in merged:
            m = merged[key]
            seen = {(e.segmentIndex, normalize_for_match(e.quote)) for e in m.evidence}
            for e in v.evidence:
                if (e.segmentIndex, normalize_for_match(e.quote)) not in seen and len(m.evidence) < 8:
                    m.evidence.append(e)
            m.review_flags = list(dict.fromkeys([*m.review_flags, *v.review_flags]))
        else:
            merged[key] = v
    return list(merged.values())


def generate_note(
    inp: NoteGenerationInput,
    provider: LlmProvider,
    template: PromptTemplate,
    config: GenerationConfig,
    limits: PipelineLimits,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    if input_hash(inp.segments) != inp.input_hash:
        raise LlmInputInvalid("NOTE_INPUT_HASH_MISMATCH")
    if template.version != inp.prompt_version:
        raise LlmInputInvalid("PROMPT_VERSION_MISMATCH")
    system, _ = template.split()
    budget = Budget(
        num_ctx=config.num_ctx,
        max_output_tokens=config.max_output_tokens,
        prompt_overhead_tokens=estimate_tokens(system) + 200,
    )
    chunks = chunk_segments(list(inp.segments), budget, limits.max_chunks)
    flags = injection_flags(list(inp.segments))
    injected = {int(f["segmentIndex"]) for f in flags}  # type: ignore[call-overload]
    seg_map = {s.segment_index: s for s in inp.segments}
    schema = COMPACT_SCHEMA if template.compact else extraction_json_schema()

    usage: dict[str, Any] = {"calls": 0, "llmMs": 0.0, "prompt": 0, "completion": 0}
    candidates: list[LlmFactCandidate] = []
    retries = 0
    for chunk in chunks:
        found, r = _extract_chunk(provider, template, chunk, schema, config, limits.max_schema_retries, usage)
        candidates.extend(found)
        retries += r
    t_llm = time.perf_counter()

    verdicts = [validate_fact(c, seg_map, injected) for c in candidates]
    accepted = add_rule_plans(_merge([v for v in verdicts if not v.rejected]), list(inp.segments), injected)
    rejected = [v for v in verdicts if v.rejected]
    contradictions = detect_contradictions(accepted)
    accepted.sort(key=lambda v: (min(e.segmentIndex for e in v.evidence), v.candidate.category))

    facts: list[dict[str, Any]] = []
    for i, v in enumerate(accepted, start=1):
        c = v.candidate
        facts.append(
            {
                "factId": f"F{i:03d}",
                "category": c.category,
                "statement": c.statement,
                "bodyPart": c.bodyPart,
                "laterality": c.laterality,
                "negated": c.negated,
                "painScore": c.painScore,
                "speaker": c.speaker,
                "evidence": [{"segmentIndex": e.segmentIndex, "quote": e.quote} for e in v.evidence],
                "validationStatus": "NEEDS_REVIEW" if v.review_flags else "ACCEPTED",
                "validationFlags": v.review_flags,
            }
        )
    rejected_out = [
        {
            "category": v.candidate.category,
            "statement": v.candidate.statement[:500],
            "evidence": [{"segmentIndex": e.segmentIndex, "quote": e.quote[:500]} for e in v.candidate.evidence],
            "reasons": v.reject_reasons,
        }
        for v in rejected
    ]
    soap = build_soap(facts)
    ident = provider.identity()
    warnings: list[str] = []
    if ident.is_mock:
        warnings.append("MOCK_PROVIDER_OUTPUT")
    if not ({s.speaker_label for s in inp.segments} & {"PATIENT", "THERAPIST"}):
        warnings.append("SPEAKER_LABELS_UNVERIFIED")
    if flags:
        warnings.append("PROMPT_INJECTION_SUSPECTED")
    if rejected:
        warnings.append("CANDIDATES_REJECTED")
    if not facts:
        warnings.append("NO_SUPPORTED_FACTS")

    gen_cfg = config.as_dict()
    return {
        "schemaVersion": "1.0",
        "engineName": ENGINE_NAME,
        "engineVersion": ENGINE_VERSION,
        "consultationId": str(inp.consultation_id),
        "transcriptId": str(inp.transcript_id),
        "transcriptRevision": inp.transcript_revision,
        "inputHash": inp.input_hash,
        "provider": {
            "providerType": ident.provider_type,
            "modelId": ident.model_id,
            "upstreamModel": ident.upstream_model,
            "modelDigest": ident.model_digest,
            "runtimeVersion": ident.runtime_version,
            "isMock": ident.is_mock,
        },
        "promptTemplateId": template.template_id,
        "promptVersion": template.version,
        "promptHash": template.sha256,
        "generationConfig": gen_cfg,
        "generationConfigHash": _sha(gen_cfg),
        "chunkCount": len(chunks),
        "llmCallCount": usage["calls"],
        "tokenUsage": {
            "promptTokens": usage["prompt"],
            "completionTokens": usage["completion"],
            "estimatedInputTokens": sum(estimate_tokens(s.text) for s in inp.segments),
            "estimationMethod": "UTF8_BYTES_DIV_2",
        },
        "facts": facts,
        "rejectedFacts": rejected_out,
        "soap": soap,
        "inputFlags": flags,
        "warnings": warnings,
        "validationSummary": {
            "candidateFactCount": len(candidates) + sum("RULE_DETECTED_PLAN" in f["validationFlags"] for f in facts),
            "acceptedFactCount": sum(1 for f in facts if f["validationStatus"] == "ACCEPTED"),
            "needsReviewFactCount": sum(1 for f in facts if f["validationStatus"] == "NEEDS_REVIEW"),
            "rejectedFactCount": len(rejected),
            "unsupportedClaimCount": sum(
                1
                for v in rejected
                if {"EVIDENCE_NOT_FOUND", "UNSUPPORTED_CLAIM", "MEDICAL_CLAIM_NOT_IN_SOURCE"} & set(v.reject_reasons)
            ),
            "criticalMismatchCount": sum(
                1 for v in verdicts if CRITICAL_REASONS & set(v.reject_reasons + v.review_flags)
            ),
            "contradictionCount": contradictions,
            "schemaRetryCount": retries,
            "citedSegmentCount": len({e["segmentIndex"] for f in facts for e in f["evidence"]}),
        },
        "timings": {
            "llmMs": round(usage["llmMs"], 1),
            "validationMs": round((time.perf_counter() - t_llm) * 1000, 1),
            "totalMs": round((time.perf_counter() - t0) * 1000, 1),
        },
        "reviewRequired": True,
        "draft": True,
    }
