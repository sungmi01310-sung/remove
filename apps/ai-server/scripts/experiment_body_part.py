"""STEP 15 후속 실험: 근거 발화에 없는 신체 부위를 어떻게 처리할지 비교한다(docs/138).

A(현재): 부위가 근거에 없으면 사실 전체를 버린다.
B(제안): 문장에는 그 부위가 없고 부위 칸에만 있으면, 칸만 비우고 검토 표시를 붙인다. 문장에 들어 있으면 그대로 버린다.

  python scripts/experiment_body_part.py run   --dataset … --split dev --raw raw.json     # 실제 LLM, 사례마다 1회
  python scripts/experiment_body_part.py score --dataset … --raw raw.json --out result.json # 같은 출력으로 A·B 채점

LLM 출력 하나를 두 방식에 똑같이 넣으므로 차이는 검증 규칙에서만 나온다. 서비스 코드는 바꾸지 않는다.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import evaluate_therapy_note as ev  # noqa: E402

import app.llm.pipeline as pipeline  # noqa: E402
from app.llm.model_registry import load_manifest  # noqa: E402
from app.llm.providers import MockProvider, OllamaProvider  # noqa: E402
from app.llm.validation import FactVerdict, normalize_for_match, validate_fact  # noqa: E402

FLAG = "BODY_PART_REMOVED"
MODEL = "qwen3-4b-instruct-q4km"


def validate_b(cand: Any, seg_map: Any, injected: Any) -> FactVerdict:
    v = validate_fact(cand, seg_map, injected)
    if v.reject_reasons != ["BODY_PART_NOT_IN_EVIDENCE"]:
        return v
    if normalize_for_match(cand.bodyPart)[:2] in normalize_for_match(cand.statement):
        return v
    fixed = validate_fact(cand.model_copy(update={"bodyPart": None}), seg_map, injected)
    if not fixed.rejected:
        fixed.review_flags.append(FLAG)
    return fixed


def plan(cases: list[dict[str, Any]], rows: list[dict[str, Any]]) -> dict[str, int]:
    """P 섹션(지시·일정) 사실만 따로 센다."""
    got = gold = pred = 0
    for c, r in zip(cases, rows, strict=True):
        preds = [ev._pred_from_fact(f) for f in (r["output"] or {})["facts"]]
        m = ev.match([x for x in preds if x["section"] == "P"], [g for g in c["gold"] if g["section"] == "P"])
        got, gold, pred = got + m["loose"], gold + m["gold"], pred + m["pred"]
    return {"found": got, "gold": gold, "pred": pred}


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["run", "score"])
    p.add_argument("--dataset", type=Path, default=ev.DATASET)
    p.add_argument("--split", default="test")
    p.add_argument("--raw", type=Path, required=True)
    p.add_argument("--out", type=Path)
    p.add_argument("--base-url", default="http://127.0.0.1:11435")
    a = p.parse_args()
    dataset = json.loads(a.dataset.read_text(encoding="utf-8"))
    cases = [c for c in dataset["cases"] if c["split"] == a.split]
    raw = json.loads(a.raw.read_text(encoding="utf-8")) if a.raw.exists() else {}
    if a.cmd == "run":
        inner = OllamaProvider(a.base_url, load_manifest()[MODEL], timeout_s=900)
        inner.verify()
        for c in cases:
            if c["caseId"] in raw:
                continue
            rec = ev.Recorder(inner)
            r = ev.run_case(c, rec, MODEL)
            raw[c["caseId"]] = {"seconds": r["seconds"], "error": r["error"], "texts": [x.text for x in rec.responses]}
            a.raw.write_text(json.dumps(raw, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
            print(c["caseId"], r["seconds"], r["error"], flush=True)
        return
    mock = next(s for s in load_manifest().values() if s.is_mock)
    out: dict[str, Any] = {"datasetId": dataset["datasetId"], "split": a.split, "model": MODEL, "cases": len(cases)}
    for name, fn in (("A", validate_fact), ("B", validate_b)):
        pipeline.validate_fact = fn
        rows = [ev.run_case(c, MockProvider(mock, raw[c["caseId"]]["texts"]), mock.model_id) for c in cases]
        facts = [(c["caseId"], f) for c, r in zip(cases, rows, strict=True) for f in (r["output"] or {})["facts"]]
        out[name] = {
            **ev.summarize(rows, "validated"),
            "planFacts": plan(cases, rows),
            "errors": sum(1 for r in rows if r["error"]),
            "removedBodyPart": [
                {"caseId": i, "statement": f["statement"], "category": f["category"]}
                for i, f in facts
                if FLAG in json.dumps(f)
            ],
        }
    print(json.dumps(out, ensure_ascii=False, indent=1))
    if a.out:
        a.out.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
