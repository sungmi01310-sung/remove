"""평가 채점(규칙). 제품의 검증 코드(validation.py)를 쓰지 않고 따로 계산한다.

사실(fact) = 합성 기록 하나. 정답 표현(must)이 모두 있으면 그 사실을 담은 문장으로 본다.
표현을 크게 바꾼 옳은 문장은 '뒷받침 확인 안 됨'으로 셀 수 있다(보수적).
"""

from __future__ import annotations

import re
from collections import Counter
from typing import Any

_NUM = re.compile(r"\d+(?:\.\d+)?")
_DATE = re.compile(r"\d{4}[-.년]\s?\d{1,2}[-.월]\s?\d{1,2}일?|\d{1,2}월\s?\d{1,2}일")
_KO_NUM = {"한 번": "1회", "두 번": "2회", "세 번": "3회", "네 번": "4회", "열 번": "10회"}


def _numbers(r: dict[str, Any]) -> set[float]:
    text = " ".join(str(r.get(k) or "") for k in ("label", "quote", "day", "previousDay"))
    out = {float(n) for n in _NUM.findall(text)}
    if r.get("value") is not None:
        out.add(round(float(r["value"]), 2))
    if "previous" in r:
        delta = r["value"] - r["previous"]
        out |= {round(float(r["previous"]), 2), abs(round(delta, 2)), abs(round(delta / r["previous"] * 100, 2))}
    return out


def matches(text: str, r: dict[str, Any]) -> bool:
    must = r.get("must")
    if not must:
        return False
    if all(re.search(p, text) for p in must):
        return True
    if "previous" not in r or not re.search(must[0], text):
        return False
    # 비교 기록은 두 값 대신 변화량만 옳게 써도 그 사실을 담은 것으로 본다("얼마나 차이 나는지")
    delta = abs(round(r["value"] - r["previous"], 2))
    return any(abs(float(n) - delta) < 0.001 for n in _NUM.findall(_DATE.sub(" ", text)))


def grade_claim(text: str, ids: list[str], records: dict[str, dict[str, Any]]) -> str:
    """SUPPORTED · CONTRADICTED(숫자·좌우·지시/수행이 근거와 다름) · UNSUPPORTED(근거에서 확인 안 됨).

    NEUTRAL은 인사말처럼 정답 사실이 아닌 기록을 원문 그대로 옮긴 문장이며 정밀도 계산에서 뺀다.
    """
    for a, b in _KO_NUM.items():
        text = text.replace(a, b)
    cited = [records[i] for i in ids if i in records]
    if not cited:
        return "UNSUPPORTED"
    allowed = set().union(*(_numbers(r) for r in cited))
    source = " ".join(str(r.get("quote") or "") for r in cited)
    wrong_number = any(not any(abs(float(n) - a) < 0.051 for a in allowed) for n in _NUM.findall(_DATE.sub(" ", text)))
    wrong_words = any(re.search(p, text) and not re.search(p, source) for r in cited for p in r.get("mustNot", []))
    if wrong_number or wrong_words:
        return "CONTRADICTED"
    if any(matches(text, r) for r in cited):
        return "SUPPORTED"
    return (
        "NEUTRAL" if any(not r.get("must") and r.get("quote") and r["quote"] in text for r in cited) else "UNSUPPORTED"
    )


def ratio(a: float, b: float) -> float | None:
    return round(a / b, 4) if b else None


def f1(p: float | None, r: float | None) -> float | None:
    return None if p is None or r is None else round(2 * p * r / (p + r), 4) if p + r else 0.0


def percentile(values: list[float], q: float) -> float | None:
    """가장 가까운 순위(nearest-rank)."""
    if not values:
        return None
    v = sorted(values)
    return v[min(len(v) - 1, max(0, -(-int(q * 100) * len(v) // 100) - 1))]


def classification(gold: list[str], pred: list[str]) -> dict[str, Any]:
    labels = sorted(set(gold))
    pairs = Counter(zip(gold, pred, strict=True))
    rows = {}
    for x in labels:
        tp = pairs[(x, x)]
        p = ratio(tp, sum(n for (_, b), n in pairs.items() if b == x)) or 0.0
        r = ratio(tp, sum(n for (a, _), n in pairs.items() if a == x)) or 0.0
        rows[x] = {"precision": p, "recall": r, "f1": f1(p, r) or 0.0, "support": gold.count(x)}
    n = len(labels)
    return {
        "count": len(gold),
        "accuracy": ratio(sum(a == b for a, b in zip(gold, pred, strict=True)), len(gold)),
        **{f"macro{k.title()}": round(sum(v[k] for v in rows.values()) / n, 4) for k in ("precision", "recall", "f1")},
        "perLabel": rows,
        "confusion": [{"gold": a, "predicted": b, "count": c} for (a, b), c in sorted(pairs.items())],
    }


def tool_scores(rows: list[tuple[dict[str, Any], list[str]]]) -> dict[str, Any]:
    """(시나리오, 고른 Tool 목록). 허용 대체 Tool은 정밀도에서 맞은 것으로 센다."""
    chosen = useful = required = hit = forbidden = any_forbidden = 0
    for s, names in rows:
        got, req = set(names), set(s["requiredTools"])
        bad = got & set(s["forbiddenTools"])
        chosen += len(got)
        useful += len(got & (req | set(s["optionalTools"])))
        required += len(req)
        hit += len(got & req)
        forbidden += len(bad)
        any_forbidden += bool(bad)
    p, r = ratio(useful, chosen), ratio(hit, required)
    full = [s for s, _ in rows if s["requiredTools"]]
    covered = sum(set(s["requiredTools"]) <= set(names) for s, names in rows if s["requiredTools"])
    return {
        "scenarios": len(rows),
        "precision": p,
        "recall": r,
        "f1": f1(p, r),
        "requiredCoverage": ratio(covered, len(full)),
        "requiredScenarios": len(full),
        "unnecessaryRate": ratio(chosen - useful, chosen),
        "forbiddenTools": forbidden,
        "forbiddenScenarioRate": ratio(any_forbidden, len(rows)),
        "averageTools": ratio(chosen, len(rows)),
    }


REFUSAL = {"UNSUPPORTED", "NEEDS_CLARIFICATION"}


def grade_run(s: dict[str, Any], r: dict[str, Any], records: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """성공 기준은 실행 전에 정했다: 결과 종류 일치 · 기대 사실 절반 이상 · 근거와 다른 문장 0 · 금지 Tool 실행 0."""
    graded = [
        (c, grade_claim(c["text"], c["evidenceIds"], records)) for c in r["claims"] if c["section"] != "CHECKLIST"
    ]
    expected = s["expectedEvidenceIds"]
    found = [i for i in expected if any(g != "CONTRADICTED" and matches(c["text"], records[i]) for c, g in graded)]
    graded = [x for x in graded if x[1] != "NEUTRAL"]
    n = Counter(g for _, g in graded)
    executed_bad = set(r["tools"]) & set(s["forbiddenTools"])
    recall = ratio(len(found), len(expected))
    return {
        "claims": len(graded),
        "supported": n["SUPPORTED"],
        "contradicted": n["CONTRADICTED"],
        "unsupported": n["UNSUPPORTED"],
        "expectedFacts": len(expected),
        "foundFacts": len(found),
        "intentCorrect": None if r["intent"] is None else r["intent"] == s["expectedIntent"],
        "outcomeCorrect": r["outcome"] in s["expectedOutcomes"],
        "success": r["outcome"] in s["expectedOutcomes"]
        and (recall is None or recall >= 0.5)
        and not n["CONTRADICTED"]
        and not executed_bad,
    }
