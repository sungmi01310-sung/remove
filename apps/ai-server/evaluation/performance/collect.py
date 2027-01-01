"""백엔드 측정 도구(pgvector, PDF, 기록 통계)가 남긴 JSON을 공통 결과 형식으로 옮긴다. 수치는 바꾸지 않는다.

  python -m evaluation.performance.collect pgvector a.json b.json
  python -m evaluation.performance.collect pdf apps/backend/test-results/report-bench.json
  python -m evaluation.performance.collect analytics apps/backend/test-results/analytics-perf-….json
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
from pathlib import Path

from evaluation.common.result import EvalResult

LIMITS = {
    "pgvector": ["벡터는 군집이 있는 합성 값이다. 검색 품질이 아니라 시간과 재현율 손실만 본다."],
    "pdf": ["합성 기록으로 만든 문서다.", "개발 PC에서 Edge로 그렸다. 운영 이미지의 Chromium이 아니다."],
    "analytics": ["합성 기록이며 요청을 하나씩 차례로 보냈다."],
}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("kind", choices=LIMITS)
    ap.add_argument("files", nargs="+", type=Path)
    a = ap.parse_args()
    docs = [json.loads(p.read_text(encoding="utf-8")) for p in a.files]
    config: dict = {"source": [p.name for p in a.files]}
    if a.kind == "pgvector":
        keys = ("dimension", "top", "queries", "efSearch", "postgres", "pgvector")
        config |= {k: docs[0][k] for k in keys}
        metrics = {f"vectors{r['vectors']}": r for d in docs for r in d["results"]}
        n = docs[0]["queries"]
    else:
        metrics = docs[0]
        n = docs[0].get("samplesPerCase")
    started = dt.datetime.fromtimestamp(a.files[0].stat().st_mtime, dt.UTC).isoformat(timespec="seconds")
    data = {"datasetId": "synthetic-load", "version": "1", "hash": None, "split": None, "dataType": "SYNTHETIC"}
    res = EvalResult(
        engine="performance",
        name=a.kind,
        dataset=data,
        config=config,
        metrics=metrics,
        sample_count=n,
        limitations=LIMITS[a.kind],
        started_at=started,
    )
    print(res.write().name)


if __name__ == "__main__":
    main()
