"""사람이 표시한 사건(반복 시작·끝, 발 접촉·들림, 동작 구간)의 형식 검사, 판정자 간 일치도, 모델 결과 채점.

  python -m evaluation.annotation.agreement check a.csv
  python -m evaluation.annotation.agreement compare a.csv b.csv --tolerance-ms 100

CSV는 index.html이 내보낸다: recordingId,annotatorId,eventType,timeMs,endMs,label,confidence,note
source 열은 항상 HUMAN이다. 모델이 만든 표시는 정답으로 받지 않는다.
"""

from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

FIELDS = ["recordingId", "annotatorId", "source", "eventType", "timeMs", "endMs", "label", "confidence", "note"]
POINT = {"REP_START", "REP_END", "INITIAL_CONTACT_LEFT", "INITIAL_CONTACT_RIGHT", "FOOT_OFF_LEFT", "FOOT_OFF_RIGHT"}
SPAN = {"ACTIVITY", "UNKNOWN_ACTIVITY"}


@dataclass(frozen=True)
class Event:
    recording: str
    annotator: str
    kind: str
    ms: float
    end: float | None
    label: str


def load(path: Path) -> list[Event]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        rd = csv.DictReader(f)
        if rd.fieldnames != FIELDS:
            raise ValueError(f"columns must be {FIELDS}")
        out = []
        for i, r in enumerate(rd, 2):
            if r["source"] != "HUMAN":
                raise ValueError(f"line {i}: source must be HUMAN")
            if r["eventType"] not in POINT | SPAN:
                raise ValueError(f"line {i}: unknown eventType {r['eventType']}")
            t, end = float(r["timeMs"]), float(r["endMs"]) if r["endMs"] else None
            if t < 0 or (r["eventType"] in SPAN and (end is None or end <= t)):
                raise ValueError(f"line {i}: invalid time")
            if not r["recordingId"] or not r["annotatorId"]:
                raise ValueError(f"line {i}: missing id")
            out.append(Event(r["recordingId"], r["annotatorId"], r["eventType"], t, end, r["label"]))
    return out


def match_points(a: list[float], b: list[float], tol: float) -> list[tuple[float, float]]:
    """시간 순서를 지키는 일대일 짝짓기(짝 수를 가장 크게, 그다음 시간 차이 합을 작게)."""
    a, b = sorted(a), sorted(b)
    best: list[list[tuple[int, float]]] = [[(0, 0.0)] * (len(b) + 1) for _ in range(len(a) + 1)]
    for i in range(1, len(a) + 1):
        for j in range(1, len(b) + 1):
            c = max(best[i - 1][j], best[i][j - 1])
            d = abs(a[i - 1] - b[j - 1])
            if d <= tol:
                n, s = best[i - 1][j - 1]
                c = max(c, (n + 1, s - d))
            best[i][j] = c
    i, j, pairs = len(a), len(b), []
    while i and j:
        if best[i][j] == best[i - 1][j]:
            i -= 1
        elif best[i][j] == best[i][j - 1]:
            j -= 1
        else:
            i, j = i - 1, j - 1
            pairs.append((a[i], b[j]))
    return pairs[::-1]


def kappa(pairs: list[tuple[str, str]]) -> float | None:
    """Cohen's kappa. 두 사람이 한 가지 이름만 썼으면 정의되지 않는다(None)."""
    n = len(pairs)
    if not n:
        return None
    labels = {x for p in pairs for x in p}
    po = sum(x == y for x, y in pairs) / n
    pe = sum(sum(x == k for x, _ in pairs) * sum(y == k for _, y in pairs) for k in labels) / n**2
    return None if pe == 1 else round((po - pe) / (1 - pe), 4)


def compare(x: list[Event], y: list[Event], tol: float, step_ms: float = 100) -> dict:
    recs = {e.recording for e in x} & {e.recording for e in y}
    out: dict = {"recordings": len(recs), "toleranceMs": tol, "events": {}, "activity": None}
    by = defaultdict(lambda: ([], []))
    for side, ev in enumerate((x, y)):
        for e in ev:
            if e.recording in recs and e.kind in POINT:
                by[e.kind, e.recording][side].append(e.ms)
    for kind in sorted({k for k, _ in by}):
        na = nb = 0
        diffs: list[float] = []
        for (k, _), (a, b) in by.items():
            if k == kind:
                na, nb = na + len(a), nb + len(b)
                diffs += [q - p for p, q in match_points(a, b, tol)]
        m = len(diffs)
        out["events"][kind] = {
            "first": na,
            "second": nb,
            "matched": m,
            "agreementF1": round(2 * m / (na + nb), 4) if na + nb else None,
            "meanAbsDiffMs": round(sum(map(abs, diffs)) / m, 2) if m else None,
            "meanDiffMs": round(sum(diffs) / m, 2) if m else None,
        }
    labels = []
    for r in recs:
        sides = [[e for e in ev if e.recording == r and e.kind in SPAN] for ev in (x, y)]
        if not all(sides):
            continue
        end = max(e.end or 0 for s in sides for e in s)
        at = lambda s, t: next(  # noqa: E731
            (e.label or e.kind for e in s if e.ms <= t < (e.end or 0)), "NONE"
        )
        labels += [(at(sides[0], k * step_ms), at(sides[1], k * step_ms)) for k in range(int(end / step_ms))]
    if labels:
        out["activity"] = {
            "slices": len(labels),
            "sliceMs": step_ms,
            "agreement": round(sum(a == b for a, b in labels) / len(labels), 4),
            "cohenKappa": kappa(labels),
        }
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=("check", "compare"))
    ap.add_argument("files", type=Path, nargs="+")
    ap.add_argument("--tolerance-ms", type=float, default=100)
    a = ap.parse_args()
    ev = [load(f) for f in a.files]
    if a.cmd == "check":
        print(
            json.dumps(
                [{"file": f.name, "events": len(e)} for f, e in zip(a.files, ev, strict=True)], ensure_ascii=False
            )
        )
    else:
        print(json.dumps(compare(ev[0], ev[1], a.tolerance_ms), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
