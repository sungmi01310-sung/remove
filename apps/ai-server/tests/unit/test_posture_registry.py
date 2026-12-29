"""Metric Registry ↔ TS 공유 계약(packages/shared-types/src/posture.ts) 일치 — 코드·단위·촬영 방향·순서."""

from __future__ import annotations

import re
from pathlib import Path

from app.analysis.posture.registry import METRICS

TS = Path(__file__).resolve().parents[4] / "packages" / "shared-types" / "src" / "posture.ts"


def test_metric_definitions_match_typescript_contract() -> None:
    text = TS.read_text(encoding="utf-8")
    pattern = r"\{ code: '([A-Z0-9_]+)', unit: '(deg|ratio)', views: \[([^\]]*)\] \}"
    ts = [(c, u, tuple(re.findall(r"'([A-Z_]+)'", v))) for c, u, v in re.findall(pattern, text)]
    py = [(m.code, m.unit, m.allowed_views) for m in METRICS]
    assert ts == py


def test_every_metric_has_required_landmarks_for_each_allowed_view() -> None:
    for m in METRICS:
        assert set(m.required) == set(m.allowed_views), m.code
        assert all(0 <= i < 33 for idx in m.required.values() for i in idx)
