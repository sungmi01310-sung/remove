"""치료 일지 추출 방식 비교.

  python -m evaluation.soap.run generate --variants A B --sets dev        # 실제 LLM(사례마다 1회, 출력 저장)
  python -m evaluation.soap.run score --sets dev                          # 저장한 출력으로 모든 조합 채점
  python -m evaluation.soap.run generate --variants A E --sets test && … score --sets test --only A E+F

dev = v1, v2, v3의 32건(이전 단계에서 이미 결과를 본 test도 이제는 DEV로만 쓴다). test = v4 12건.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

from app.llm.model_registry import load_manifest
from app.llm.providers import GenerationConfig, OllamaProvider
from app.llm.soap import SECTION_OF
from app.llm.validation import quote_in_segment
from app.schemas.therapy_note import NoteSegmentIn
from evaluation.common.datasets import dataset_ref
from evaluation.common.env import AI_ROOT
from evaluation.common.leakage import prompt_leakage
from evaluation.common.result import RESULTS, EvalResult, canonical_hash, file_hash
from evaluation.common.stats import group_bootstrap_ci, latency_summary
from evaluation.soap import variants as V

sys.path.insert(0, str(AI_ROOT / "scripts"))
from evaluate_therapy_note import LETTER, instruction_as_performed, match, prf  # noqa: E402

MODEL = "qwen3-4b-instruct-q4km"
CFG = GenerationConfig(temperature=0.0, seed=42, top_p=1.0, num_ctx=8192, max_output_tokens=2048)
SETS = {
    "dev": [
        ("v1", "dataset_v1.json"),
        ("v2-instruction", "dataset_v2_instruction.json"),
        ("v3-body-part", "dataset_v3_body_part.json"),
    ],
    "test": [("v4-independent", "dataset_v4_independent.json")],
}
COMBOS = ("A", "A+C", "A+F", "A+C+F", "B", "B+F", "D", "D+F", "E", "E+F")
RULE_FILES = ("validation.py", "plan_rules.py", "compact.py")
RAW = RESULTS / "soap" / "raw"


def cases(which: str) -> list[dict[str, Any]]:
    out = []
    for version, f in SETS[which]:
        for c in json.loads((AI_ROOT / "evaluation" / "therapy_note" / f).read_text(encoding="utf-8"))["cases"]:
            out.append({**c, "key": f"{version}:{c['caseId']}"})
    return out


def segments(c: dict[str, Any]) -> list[NoteSegmentIn]:
    return [NoteSegmentIn(segment_index=i, speaker_label=s, text=t) for i, s, t in c["segments"]]


def raw_path(variant: str, which: str, model: str) -> Path:
    return RAW / f"{which}-{variant}-{model}.json"


def generate(variants: list[str], which: str, model: str, base_url: str) -> None:
    provider = OllamaProvider(base_url, load_manifest()[model], timeout_s=900)
    provider.verify()
    for v in variants:
        p = raw_path(v, which, model)
        data = (
            json.loads(p.read_text(encoding="utf-8")) if p.exists() else {"promptHash": V.prompt(v).sha256, "cases": {}}
        )
        if data["promptHash"] != V.prompt(v).sha256:
            raise SystemExit(f"{p.name}: Prompt가 바뀌었다. 이전 출력을 다른 이름으로 옮긴 뒤 다시 실행한다.")
        p.parent.mkdir(parents=True, exist_ok=True)
        t = time.perf_counter()
        for c in cases(which):
            if c["key"] in data["cases"]:
                continue
            data["cases"][c["key"]] = V.run(v, segments(c), provider, CFG)
            p.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(v, which, len(data["cases"]), f"{time.perf_counter() - t:.0f}s", flush=True)


def score_combo(combo: str, which: str, model: str) -> dict[str, Any]:
    base, *mods = combo.split("+")
    raw = json.loads(raw_path(base, which, model).read_text(encoding="utf-8"))["cases"]
    rows, facts_dump = [], []
    for c in cases(which):
        segs = segments(c)
        by = {s.segment_index: s.text for s in segs}
        cands = V.parse(base, raw[c["key"]], segs)
        kept, rejected = V.postprocess(cands or [], segs, "C" in mods, "F" in mods)
        preds = [
            {
                "section": LETTER[SECTION_OF[v.candidate.category]],
                "segments": [e.segmentIndex for e in v.evidence],
                "laterality": v.candidate.laterality,
                "negated": v.candidate.negated,
                "painScore": v.candidate.painScore,
                "statement": v.candidate.statement,
            }
            for v in kept
        ]
        plan = match([p for p in preds if p["section"] == "P"], [g for g in c["gold"] if g["section"] == "P"])
        quotes = [(e.segmentIndex, e.quote) for cand in cands or [] for e in cand.evidence]
        resp = raw[c["key"]]["responses"]
        gold_segments = {s for g in c["gold"] for s in g["segments"]}
        rows.append(
            {
                "key": c["key"],
                **match(preds, c["gold"]),
                "planFound": plan["loose"],
                "planGold": plan["gold"],
                "planPred": plan["pred"],
                "schemaOk": cands is not None,
                "quotes": len(quotes),
                "quotesExact": sum(i in by and quote_in_segment(q, by[i]) for i, q in quotes),
                "review": sum(bool(v.review_flags) for v in kept),
                "rejected": len(rejected),
                "noGoldSegment": sum(not set(p["segments"]) & gold_segments for p in preds),
                "instructionAsPerformed": instruction_as_performed(
                    [(v.candidate.category, [e.segmentIndex for e in v.evidence]) for v in kept], c["gold"]
                ),
                "forbidden": sum(any(t in p["statement"] for t in c.get("forbiddenTerms", [])) for p in preds),
                "ms": sum(r["ms"] for r in resp),
                "promptTokens": sum(r["promptTokens"] for r in resp),
                "completionTokens": sum(r["completionTokens"] for r in resp),
                "emptyOk": (not preds) if not c["gold"] else None,
            }
        )
        facts_dump += [
            {
                "key": c["key"],
                "category": v.candidate.category,
                "statement": v.candidate.statement,
                "flags": v.review_flags,
            }
            for v in kept
        ] + [
            {
                "key": c["key"],
                "category": v.candidate.category,
                "statement": v.candidate.statement,
                "rejected": v.reject_reasons,
            }
            for v in rejected
        ]
    tot = lambda k, idx=None: sum(rows[i][k] for i in (range(len(rows)) if idx is None else idx))  # noqa: E731

    def f1(kind: str):  # type: ignore[no-untyped-def]
        return lambda idx: 2 * tot(kind, idx) / max(1, tot("pred", idx) + tot("gold", idx))

    empty = [r["emptyOk"] for r in rows if r["emptyOk"] is not None]
    keys = [r["key"] for r in rows]
    metrics = {
        "loose": prf(tot("loose"), tot("pred"), tot("gold")),
        "strict": prf(tot("strict"), tot("pred"), tot("gold")),
        "looseF1Ci": group_bootstrap_ci(keys, f1("loose")),
        "strictF1Ci": group_bootstrap_ci(keys, f1("strict")),
        "planRecall": round(tot("planFound") / tot("planGold"), 4),
        "planPrecision": round(tot("planFound") / tot("planPred"), 4) if tot("planPred") else None,
        "counts": {k: tot(k) for k in ("pred", "gold", "loose", "strict", "planFound", "planGold", "planPred")},
        "criticalErrors": {"laterality": tot("latErr"), "negation": tot("negErr"), "painScore": tot("painErr")},
        "instructionAsPerformed": tot("instructionAsPerformed"),
        "forbiddenContent": tot("forbidden"),
        "factsOutsideGoldSegments": tot("noGoldSegment"),
        "citationExactRate": round(tot("quotesExact") / tot("quotes"), 4) if tot("quotes") else None,
        "reviewRate": round(tot("review") / tot("pred"), 4) if tot("pred") else None,
        "rejectedCandidates": tot("rejected"),
        "schemaValidCases": tot("schemaOk"),
        "emptyCasesCorrect": sum(empty),
        "emptyCases": len(empty),
        "promptTokensMean": round(tot("promptTokens") / len(rows), 1),
        "completionTokensMean": round(tot("completionTokens") / len(rows), 1),
    }
    return {"metrics": metrics, "rows": rows, "facts": facts_dump}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=("generate", "score"))
    ap.add_argument("--variants", nargs="+", default=list(V.LLM_VARIANTS))
    ap.add_argument("--sets", choices=SETS, default="dev")
    ap.add_argument("--only", nargs="+")
    ap.add_argument("--model", default=MODEL)
    ap.add_argument("--base-url", default="http://127.0.0.1:11435")
    ap.add_argument("--dry", action="store_true", help="결과 파일을 쓰지 않고 표만 본다")
    a = ap.parse_args()
    if a.cmd == "generate":
        generate(a.variants, a.sets, a.model, a.base_url)
        return
    refs = [dataset_ref("therapy-note-ko", v, a.sets) for v, _ in SETS[a.sets]]
    ref = (
        refs[0]
        if len(refs) == 1
        else {**refs[0], "version": "+".join(r["version"] for r in refs), "hash": canonical_hash(refs)}
    )
    spec = load_manifest()[a.model]
    sentences = {f"{c['key']}:{i}": t for c in cases(a.sets) for i, _, t in c["segments"]}
    for combo in a.only or COMBOS:
        base = combo.split("+")[0]
        if not raw_path(base, a.sets, a.model).exists():
            continue
        r = score_combo(combo, a.sets, a.model)
        m = r["metrics"]
        print(
            f"{combo:7} loose P{m['loose']['precision']} R{m['loose']['recall']} F{m['loose']['f1']} strict F{m['strict']['f1']}"
            f" plan {m['counts']['planFound']}/{m['counts']['planGold']} ({m['counts']['planPred']}) review {m['reviewRate']}"
            f" crit {m['criticalErrors']} iap {m['instructionAsPerformed']} forb {m['forbiddenContent']}"
            f" empty {m['emptyCasesCorrect']}/{m['emptyCases']} schema {m['schemaValidCases']} tok {m['completionTokensMean']}"
        )
        if a.dry:
            (AI_ROOT / "experiments").mkdir(exist_ok=True)
            (AI_ROOT / "experiments" / f"soap-{a.sets}-{combo}.json").write_text(
                json.dumps(r, ensure_ascii=False, indent=1), encoding="utf-8"
            )
            continue
        EvalResult(
            engine="soap",
            name=f"{a.sets}-{combo.replace('+', '')}-{a.model}",
            dataset=ref,
            config={
                "combo": combo,
                "prompt": V.prompt(base).sha256,
                "generation": CFG.as_dict(),
                "rules": {f: file_hash(AI_ROOT / "app" / "llm" / f) for f in RULE_FILES},
            },
            metrics=m,
            sample_count=len(r["rows"]),
            model_version=a.model,
            model_hash=spec.expected_digest,
            seed=CFG.seed,
            latency=latency_summary([x["ms"] for x in r["rows"]]),
            limitations=[
                "작성자 한 명이 만든 가상 대화와 정답이다. 재활 전문가가 검토하지 않았다.",
                "표본이 작아 신뢰구간이 넓다.",
            ],
            extra={
                "promptLeakage": prompt_leakage(V.prompt(base).text(), sentences),
                "cases": r["rows"],
                "facts": r["facts"],
            },
        ).write()


if __name__ == "__main__":
    main()
