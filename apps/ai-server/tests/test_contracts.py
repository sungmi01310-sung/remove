"""AI 데이터 계약 테스트: 공유 fixture(정상/오류)와 JSON Schema drift 검사."""

import json
import math
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.contracts import PoseFrame
from app.schemas.registry import ALL_CONTRACT_MODELS as CONTRACT_MODELS

ROOT = Path(__file__).resolve().parents[3]
FIXTURES = ROOT / "packages" / "shared-types" / "contracts" / "fixtures"
VALID = sorted((FIXTURES / "valid").glob("*.json"))
INVALID = sorted((FIXTURES / "invalid").glob("*.json"))


def _load(path: Path) -> dict:
    # Python json은 NaN 리터럴을 파싱한다 → 계약 모델이 거부해야 한다
    return json.loads(path.read_text(encoding="utf-8"))


def test_fixture_sets_exist() -> None:
    assert len(VALID) >= 8
    assert len(INVALID) >= 10
    assert {_load(p)["model"] for p in VALID} == set(CONTRACT_MODELS)


@pytest.mark.parametrize("path", VALID, ids=lambda p: p.stem)
def test_valid_fixtures_pass(path: Path) -> None:
    fixture = _load(path)
    model = CONTRACT_MODELS[fixture["model"]]
    parsed = model.model_validate(fixture["payload"])
    # 직렬화 결과가 camelCase 원본과 왕복 일치(누락·이름 변환 오류 없음)
    assert parsed.model_dump(mode="json", exclude_unset=True) == fixture["payload"]


@pytest.mark.parametrize("path", INVALID, ids=lambda p: p.stem)
def test_invalid_fixtures_rejected(path: Path) -> None:
    fixture = _load(path)
    model = CONTRACT_MODELS[fixture["model"]]
    with pytest.raises(ValidationError):
        model.model_validate(fixture["payload"])


@pytest.mark.parametrize("bad", [math.inf, -math.inf, math.nan])
def test_non_finite_numbers_rejected(bad: float) -> None:
    payload = _load(FIXTURES / "valid" / "pose-frame.json")["payload"]
    payload["landmarks"][0]["x"] = bad
    with pytest.raises(ValidationError):
        PoseFrame.model_validate(payload)


def test_unavailable_metric_keeps_null_not_zero() -> None:
    from app.schemas.contracts import MetricResult

    m = MetricResult.model_validate(
        {"metricCode": "LEFT_KNEE_ANGLE", "value": None, "unit": "deg", "status": "UNAVAILABLE"}
    )
    assert m.value is None
    with pytest.raises(ValidationError):
        MetricResult.model_validate(
            {"metricCode": "LEFT_KNEE_ANGLE", "value": 0, "unit": "deg", "status": "UNAVAILABLE"}
        )


def test_committed_json_schema_is_up_to_date() -> None:
    script = Path(__file__).resolve().parents[1] / "scripts" / "export_contract_schema.py"
    result = subprocess.run([sys.executable, str(script), "--check"], capture_output=True, text=True, check=False)  # noqa: S603
    assert result.returncode == 0, result.stdout + result.stderr
