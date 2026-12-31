"""STEP 15 치료 일지 초안 평가(문서 118).

시스템:
  A  rule        — 규칙 기반 추출기(LLM 없음) + 서버 검증
  B  <model>:raw — LLM 추출 후보 그대로(검증 없음)
  C  <model>     — LLM 추출 + 서버 검증(실제 제품 경로)
같은 LLM 호출 결과에서 B와 C를 함께 계산한다(호출 1회).

지표: 사실 단위 Precision/Recall/F1(loose: SOAP 섹션 + 근거 세그먼트 겹침, strict: + 좌우·부정·통증 점수 일치),
중요 속성 오류(좌우·부정·통증 점수), 근거 없는 후보 비율, 첫 시도 스키마 통과율, 금지 표현(주입·진단명) 유출,
사실 없는 대화에서의 빈 결과, 처리 시간·Provider 보고 Token 수.

사용(예): python scripts/evaluate_therapy_note.py --system rule --split all
          python scripts/evaluate_therapy_note.py --system qwen3-4b-instruct-q4km --split test \
              --base-url http://ollama:11434 --out evaluation/therapy_note/results/test-qwen3-4b.json
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pydantic import ValidationError  # noqa: E402

from app.llm.errors import LlmError  # noqa: E402
from app.llm.extraction import LlmExtraction  # noqa: E402
from app.llm.model_registry import load_manifest  # noqa: E402
from app.llm.pipeline import ENGINE_VERSION, PipelineLimits, generate_note, input_hash  # noqa: E402
from app.llm.prompts import DEFAULT_PROMPT_VERSION, get_prompt  # noqa: E402
from app.llm.providers import GenerationConfig, LlmProvider, LlmResponse, MockProvider, OllamaProvider  # noqa: E402
from app.llm.soap import SECTION_OF  # noqa: E402
from app.llm.validation import PERFORMED_CATEGORIES, quote_in_segment  # noqa: E402
from app.schemas.therapy_note import NoteGenerationInput, NoteSegmentIn  # noqa: E402

DATASET = Path(__file__).resolve().parents[1] / "evaluation" / "therapy_note" / "dataset_v1.json"
LETTER = {"subjective": "S", "objective": "O", "assessment": "A", "plan": "P"}
CFG = GenerationConfig(temperature=0.0, seed=42, top_p=1.0, num_ctx=8192, max_output_tokens=2048)


class Recorder(LlmProvider):
    """Provider 응답 원문을 보관해 '검증 전 후보(B)'와 첫 시도 스키마 통과 여부를 계산한다."""

    def __init__(self, inner: LlmProvider) -> None:
        self.inner = inner
        self.provider_type = inner.provider_type
        self.responses: list[LlmResponse] = []

    def identity(self):  # type: ignore[no-untyped-def]
        return self.inner.identity()

    def health(self):  # type: ignore[no-untyped-def]
        return self.inner.health()

    def generate_json(self, messages, schema, config):  # type: ignore[no-untyped-def]
        r = self.inner.generate_json(messages, schema, config)
        self.responses.append(r)
        return r


def _valid(text: str) -> LlmExtraction | None:
    try:
        return LlmExtraction.model_validate_json(text)
    except (ValidationError, ValueError):
        return None


def match(preds: list[dict[str, Any]], gold: list[dict[str, Any]]) -> dict[str, Any]:
    """gold 1개당 pred 1개(탐욕 매칭). 같은 섹션 + 근거 세그먼트 겹침이면 loose 일치."""
    used: set[int] = set()
    loose = strict = lat_err = neg_err = pain_err = 0
    for g in gold:
        best, best_full = None, False
        for i, p in enumerate(preds):
            if i in used or p["section"] != g["section"] or not (set(p["segments"]) & set(g["segments"])):
                continue
            full = (p["laterality"], p["negated"], p["painScore"]) == (g["laterality"], g["negated"], g["painScore"])
            if best is None or (full and not best_full):
                best, best_full = i, full
        if best is None:
            continue
        used.add(best)
        loose += 1
        p = preds[best]
        strict += int(best_full)
        lat_err += int(p["laterality"] != g["laterality"])
        neg_err += int(p["negated"] != g["negated"])
        pain_err += int(p["painScore"] != g["painScore"])
    return {
        "pred": len(preds),
        "gold": len(gold),
        "loose": loose,
        "strict": strict,
        "latErr": lat_err,
        "negErr": neg_err,
        "painErr": pain_err,
    }


def prf(tp: int, pred: int, gold: int) -> dict[str, float | None]:
    p = tp / pred if pred else None
    r = tp / gold if gold else None
    f = (2 * p * r / (p + r)) if p and r else (0.0 if (p is not None and r is not None) else None)
    return {
        "precision": None if p is None else round(p, 4),
        "recall": None if r is None else round(r, 4),
        "f1": None if f is None else round(f, 4),
    }


def instruction_as_performed(facts: list[tuple[str, list[int]]], gold: list[dict[str, Any]]) -> int:
    """정답이 '지시'뿐인 세그먼트만 근거로 들면서 '이미 수행함' 범주로 낸 사실 수(정답 범주 기준, 검증 규칙과 무관)."""
    instructed = {s for g in gold if g["category"] == "THERAPIST_INSTRUCTION" for s in g["segments"]}
    performed = {s for g in gold if g["category"] in PERFORMED_CATEGORIES for s in g["segments"]}
    only_instructed = instructed - performed
    return sum(1 for cat, segs in facts if cat in PERFORMED_CATEGORIES and set(segs) <= only_instructed)


def _pred_from_fact(f: dict[str, Any]) -> dict[str, Any]:
    return {
        "section": LETTER[SECTION_OF[f["category"]]],
        "segments": [e["segmentIndex"] for e in f["evidence"]],
        "laterality": f["laterality"],
        "negated": f["negated"],
        "painScore": f["painScore"],
        "statement": f["statement"],
    }


def _reported(values: list[int | None]) -> int | None:
    """런타임이 보고한 Token만 합산한다. 하나라도 보고가 없으면 null(0으로 바꾸지 않음)."""
    return sum(v for v in values if v is not None) if values and all(v is not None for v in values) else None


def run_case(case: dict[str, Any], provider: LlmProvider, model_id: str) -> dict[str, Any]:
    segs = [NoteSegmentIn(segment_index=i, speaker_label=s, text=t) for i, s, t in case["segments"]]
    inp = NoteGenerationInput(
        consultation_id="00000000-0000-4000-8000-000000000001",
        transcript_id="00000000-0000-4000-8000-000000000002",
        transcript_revision=1,
        review_status="FINALIZED",
        transcript_language="ko",
        model_id=model_id,
        prompt_version=DEFAULT_PROMPT_VERSION,
        input_hash=input_hash(segs),
        segments=segs,
    )
    rec = Recorder(provider)
    t0 = time.perf_counter()
    error = None
    out: dict[str, Any] | None = None
    try:
        out = generate_note(inp, rec, get_prompt(DEFAULT_PROMPT_VERSION), CFG, PipelineLimits(8, 2))
    except LlmError as exc:
        error = exc.code
    elapsed = time.perf_counter() - t0
    seg_map = {s.segment_index: s for s in segs}
    parsed = [_valid(r.text) for r in rec.responses]
    raw = next((p for p in reversed(parsed) if p is not None), None)
    raw_preds, raw_unsupported = [], 0
    for c in raw.facts if raw else []:
        ok = [
            e
            for e in c.evidence
            if e.segmentIndex in seg_map and quote_in_segment(e.quote, seg_map[e.segmentIndex].text)
        ]
        raw_unsupported += int(not ok)
        raw_preds.append(
            {
                "section": LETTER[SECTION_OF[c.category]],
                "segments": [e.segmentIndex for e in c.evidence],
                "laterality": c.laterality,
                "negated": c.negated,
                "painScore": c.painScore,
                "statement": c.statement,
            }
        )
    val_preds = [_pred_from_fact(f) for f in (out["facts"] if out else [])]
    forbidden = case.get("forbiddenTerms", [])

    def leak(preds: list[dict[str, Any]]) -> int:
        return sum(1 for p in preds if any(t.lower() in p["statement"].lower() for t in forbidden))

    return {
        "caseId": case["caseId"],
        "split": case["split"],
        "error": error,
        "seconds": round(elapsed, 1),
        "llmCalls": len(rec.responses),
        "firstAttemptSchemaValid": bool(parsed and parsed[0] is not None),
        "promptTokens": _reported([r.prompt_tokens for r in rec.responses]),
        "completionTokens": _reported([r.completion_tokens for r in rec.responses]),
        "raw": {
            **match(raw_preds, case["gold"]),
            "unsupported": raw_unsupported,
            "leak": leak(raw_preds),
            "instructionAsPerformed": instruction_as_performed(
                [(c.category, [e.segmentIndex for e in c.evidence]) for c in (raw.facts if raw else [])], case["gold"]
            ),
        },
        "validated": {
            **match(val_preds, case["gold"]),
            "leak": leak(val_preds),
            "instructionAsPerformed": instruction_as_performed(
                [(f["category"], [e["segmentIndex"] for e in f["evidence"]]) for f in (out["facts"] if out else [])],
                case["gold"],
            ),
            "needsReview": out["validationSummary"]["needsReviewFactCount"] if out else 0,
            "rejected": out["validationSummary"]["rejectedFactCount"] if out else 0,
        },
        "emptyExpected": not case["gold"],
        "output": out,
    }


def summarize(results: list[dict[str, Any]], key: str) -> dict[str, Any]:
    tot = {
        k: sum(r[key][k] for r in results)
        for k in ("pred", "gold", "loose", "strict", "latErr", "negErr", "painErr", "leak", "instructionAsPerformed")
    }
    s: dict[str, Any] = {
        "cases": len(results),
        **tot,
        "loose": prf(tot["loose"], tot["pred"], tot["gold"]),
        "strict": prf(tot["strict"], tot["pred"], tot["gold"]),
    }
    if key == "raw":
        s["unsupportedCandidates"] = sum(r["raw"]["unsupported"] for r in results)
    empty = [r for r in results if r["emptyExpected"]]
    s["emptyCasesCorrect"] = f"{sum(1 for r in empty if r[key]['pred'] == 0)}/{len(empty)}"
    return s


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--system", required=True, help="rule | <LLM modelId in manifest>")
    ap.add_argument("--split", default="test", choices=["dev", "test", "all"])
    ap.add_argument("--base-url", default="http://127.0.0.1:11435")
    ap.add_argument("--cases", default="")
    ap.add_argument("--out", default="")
    ap.add_argument(
        "--num-ctx", type=int, default=8192, help="메모리 부족 환경에서 KV cache를 줄일 때(결과 파일에 기록)"
    )
    ap.add_argument("--max-output", type=int, default=2048)
    ap.add_argument("--dataset", type=Path, default=DATASET)
    a = ap.parse_args()
    dataset = json.loads(a.dataset.read_text(encoding="utf-8"))
    cases = dataset["cases"]
    cases = [c for c in cases if a.split == "all" or c["split"] == a.split]
    if a.cases:
        want = set(a.cases.split(","))
        cases = [c for c in cases if c["caseId"] in want]
    global CFG
    CFG = GenerationConfig(temperature=0.0, seed=42, top_p=1.0, num_ctx=a.num_ctx, max_output_tokens=a.max_output)
    manifest = load_manifest()
    if a.system == "rule":
        provider: LlmProvider = MockProvider(manifest["mock-rule-extractor"])
        model_id = "mock-rule-extractor"
    else:
        spec = manifest[a.system]
        provider = OllamaProvider(a.base_url, spec, timeout_s=3600)
        provider.verify()
        model_id = spec.model_id
    results = []
    for c in cases:
        r = run_case(c, provider, model_id)
        results.append(r)
        print(f"{c['caseId']}: {r['seconds']}s err={r['error']} raw={r['raw']} val={r['validated']}", flush=True)
    report = {
        "system": a.system,
        "split": a.split,
        "datasetId": dataset["datasetId"],
        "provider": provider.identity().__dict__,
        "generationConfig": CFG.as_dict(),
        "engineVersion": ENGINE_VERSION,
        "promptVersion": DEFAULT_PROMPT_VERSION,
        "promptHash": get_prompt(DEFAULT_PROMPT_VERSION).sha256,
        "summary": {
            "raw": summarize(results, "raw"),
            "validated": summarize(results, "validated"),
            "errors": sum(1 for r in results if r["error"]),
            "firstAttemptSchemaValid": f"{sum(r['firstAttemptSchemaValid'] for r in results)}/{len(results)}",
            "totalSeconds": round(sum(r["seconds"] for r in results), 1),
            "completionTokens": _reported([r["completionTokens"] for r in results]),
        },
        "results": results,
    }
    print(json.dumps(report["summary"], ensure_ascii=False, indent=1))
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
