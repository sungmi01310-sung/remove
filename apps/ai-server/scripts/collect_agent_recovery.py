"""중단·복구·동시 요청 시험의 실행 결과를 한 파일로 모은다(그림 16, 문서 149).

  python -m pytest tests/integration/test_agent_checkpoint_pg.py --junitxml=pg.xml
  corepack yarn workspace @remove/backend test:agent --reporter=json --outputFile=agent.json
  python scripts/collect_agent_recovery.py --pytest pg.xml --vitest agent.json

시험 이름으로 묶기만 하고 결과는 고치지 않는다. 묶음에 해당하는 시험을 찾지 못하면 실패한다.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "evaluation" / "agent" / "results" / "recovery.json"
KILL, DB = "프로세스 강제 종료 + PostgreSQL", "실제 API·Worker·PostgreSQL"
GROUPS: list[tuple[str, str, tuple[str, ...]]] = [
    (
        "단계 도중 강제 종료 뒤 다른 프로세스가 이어서 완료",
        KILL,
        ("test_killed_process_is_continued", "test_killed_before_final"),
    ),
    ("검토 대기 중 서버 재시작 뒤 승인", KILL, ("test_review_wait_survives",)),
    ("두 프로세스가 동시에 재개하면 하나만 실행", KILL, ("test_only_one_of_two",)),
    ("일시 오류 재시도 때 조회·초안이 중복되지 않음", DB, ("일시 오류는 다시 시도하고",)),
    ("같은 작업을 두 Worker가 받아도 한 번 실행", DB, ("같은 작업을 두 Worker가",)),
    ("취소한 뒤 늦게 온 결과를 저장하지 않음", DB, ("실행 중 취소하면", "취소와 결과 저장이 겹쳐도")),
    ("승인·반려·수정 요청을 동시에 누르면 하나만 기록", DB, ("동시에 누른 승인", "승인한 뒤 온 수정 요청")),
    ("검토 중 동의 철회·담당 종료·로그아웃", DB, ("환자가 동의를 철회하면", "담당 관계가 끝나면", "로그아웃하면")),
    ("근거가 바뀌면 승인·확정하지 않음", DB, ("근거 원본이 바뀌면", "승인한 뒤 확정하기 전에")),
    ("끊긴 실행과 기한 지난 검토를 정리", DB, ("작업이 끝났는데 열려 있는", "검토 기한이 지나면")),
]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pytest", type=Path, required=True)
    ap.add_argument("--vitest", type=Path, required=True, nargs="+")
    a = ap.parse_args()
    results: list[tuple[str, bool]] = [
        (c.attrib["name"], all(c.find(t) is None for t in ("failure", "error", "skipped")))
        for c in ET.parse(a.pytest).iter("testcase")  # noqa: S314 - 직접 만든 결과 파일
    ]
    for path in a.vitest:
        for f in json.loads(path.read_text(encoding="utf-8"))["testResults"]:
            results += [(t["title"], t["status"] == "passed") for t in f["assertionResults"]]
    groups = []
    for name, how, keys in GROUPS:
        hit = [ok for title, ok in results if any(k in title for k in keys)]
        missing = [k for k in keys if not any(k in title for title, _ in results)]
        if missing:
            print(f"시험을 찾지 못함: {missing}", file=sys.stderr)
            return 1
        groups.append({"name": name, "how": how, "passed": sum(hit), "total": len(hit)})
    report = {
        "measuredAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "note": "시험용 LLM과 AI 서버 대역을 썼다(구조 검증이며 모델 성능이 아님). 저장소는 실제 PostgreSQL",
        "groups": groups,
    }
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(groups, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
