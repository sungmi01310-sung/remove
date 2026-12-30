"""STEP 10 관절 각도 TS/Python parity Fixture 검증(Python 측).

Fixture(packages/shared-types/contracts/fixtures/exercise-angle-parity.json)는 서버 compute_joint_angles의
출력이다. 프론트엔드 실시간 미리보기 모듈은 같은 Fixture로 같은 값을 내는지 Vitest로 확인한다.
"""

from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

from app.analysis.exercise.joint_angles import interior_angle_deg

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "export_angle_parity_fixture.py"
CONTRACTS = Path(__file__).resolve().parents[4] / "packages" / "shared-types" / "contracts"
FIXTURE = CONTRACTS / "fixtures" / "exercise-angle-parity.json"


def test_angle_parity_fixture_is_up_to_date() -> None:
    result = subprocess.run([sys.executable, str(SCRIPT), "--check"], capture_output=True, text=True, check=False)  # noqa: S603
    assert result.returncode == 0, result.stdout + result.stderr


def test_angle_parity_fixture_covers_all_exercises_sides_and_reasons() -> None:
    d = json.loads(FIXTURE.read_text(encoding="utf-8"))
    pairs = {(g["exerciseType"], g["side"]) for g in d["groups"]}
    assert len(pairs) == 6
    reasons = {c["expectedReason"] for g in d["groups"] for c in g["cases"]}
    assert {"OK", "NO_POSE", "LOW_VISIBILITY", "OUT_OF_FRAME", "SHORT_VECTOR"} <= reasons


def test_angle_parity_fixture_matches_scalar_definition() -> None:
    """Fixture의 기대 내부각 = 스칼라 정의(atan2(|cross|, dot), 종횡비 보정 Cartesian px)로 다시 계산한 값."""
    d = json.loads(FIXTURE.read_text(encoding="utf-8"))
    checked = 0
    for g in d["groups"]:
        for c in g["cases"]:
            if c["expectedReason"] != "OK":
                assert c["expectedInteriorAngle"] is None
                continue
            w, h = c["frameWidth"], c["frameHeight"]
            a, b, cc = ((p[0] * w, -p[1] * h) for p in c["joints"])
            ang = interior_angle_deg(a, b, cc)
            assert ang is not None
            assert math.isclose(ang, c["expectedInteriorAngle"], abs_tol=1e-9)
            checked += 1
    assert checked >= 6 * 10
