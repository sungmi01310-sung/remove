"""AI 데이터 계약(Pydantic)을 JSON Schema로 내보낸다.

  python scripts/export_contract_schema.py          # 파일 갱신
  python scripts/export_contract_schema.py --check  # 커밋된 파일과 다르면 exit 1 (CI·테스트)

출력: packages/shared-types/contracts/ai-contract.schema.json (TS 계약 테스트가 사용)
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from pydantic.json_schema import models_json_schema

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / "packages" / "shared-types" / "contracts" / "ai-contract.schema.json"

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.schemas.contracts import CONTRACT_VERSION  # noqa: E402
from app.schemas.internal import ANALYSIS_SCHEMA_VERSION  # noqa: E402
from app.schemas.registry import ALL_CONTRACT_MODELS  # noqa: E402


def build_schema() -> dict:
    _, top = models_json_schema(
        [(model, "validation") for model in ALL_CONTRACT_MODELS.values()],
        ref_template="#/$defs/{model}",
    )
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": "https://remove.local/schemas/ai-contract.schema.json",
        "title": "RE:MOVE AI data contract",
        "description": "Generated from apps/ai-server/app/schemas/{contracts,internal}.py — do not edit by hand.",
        "x-contract-version": CONTRACT_VERSION,
        "x-analysis-schema-version": ANALYSIS_SCHEMA_VERSION,
        "x-models": sorted(ALL_CONTRACT_MODELS),
        "$defs": top["$defs"],
    }


def render() -> str:
    return json.dumps(build_schema(), indent=2, ensure_ascii=False, sort_keys=True) + "\n"


def main() -> int:
    content = render()
    if "--check" in sys.argv:
        current = OUTPUT.read_text(encoding="utf-8") if OUTPUT.exists() else ""
        if current != content:
            print(f"[contract] {OUTPUT.relative_to(ROOT)} is out of date. Run scripts/export_contract_schema.py")
            return 1
        print("[contract] schema up to date")
        return 0
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(content, encoding="utf-8", newline="\n")
    print(f"[contract] wrote {OUTPUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
