"""저장한 전사문을 지금 채점 규칙으로 다시 채점한다(모델은 실행하지 않는다).

  python -m evaluation.speech.rescore

부정 표현 규칙의 오류를 고친 뒤 이미 실행한 결과에 적용하는 데 쓴다. 원래 결과 파일은 고치지 않고 derived/에 따로 쓴다.
"""

from __future__ import annotations

import json

from evaluation.common.result import RESULTS, load_results
from evaluation.speech.run import critical, score

KEYS = ("negationSentences", "negationLost", "negationInserted")


def main() -> None:
    root = RESULTS / "speech"
    out = []
    for r in (r for r in load_results() if r["engine"] == "speech"):
        p = root / "transcripts" / f"{r['runId']}.jsonl"
        if not p.exists():
            continue
        rows = [json.loads(x) for x in p.read_text(encoding="utf-8").splitlines()]
        new, old = critical(rows), r["metrics"]["critical"]
        s = score(rows)
        out.append(
            {
                "runId": r["runId"],
                "utterances": len(rows),
                "cerNoSpace": s["cerNoSpace"]["microRate"],
                "cerNoSpaceWithoutLatinReference": s["withoutLatinInReference"]["cerNoSpace"]["microRate"],
                "before": {k: old.get(k, 0) for k in KEYS},
                "after": {k: new.get(k, 0) for k in KEYS},
            }
        )
    (root / "derived").mkdir(exist_ok=True)
    body = {"reason": "NEGATION_RULE_FALSE_MATCH_FIXED", "modelRerun": False, "runs": out}
    (root / "derived" / "negation-rescored.json").write_text(
        json.dumps(body, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n"
    )
    for x in out:
        print(x["runId"][23:60], x["before"], x["after"])


if __name__ == "__main__":
    main()
