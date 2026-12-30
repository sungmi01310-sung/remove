"""STEP 12 수학 Fixture A·B·C 및 시간 Metric 규칙(문서 90). 모든 숫자는 산술 검증용이며 임상 기준이 아니다."""

from __future__ import annotations

import math

import numpy as np
import pytest

from app.analysis.gait.registry import DEFAULT_CONFIG as CFG
from app.analysis.gait.symmetry import compare, symmetry_index
from app.analysis.gait.temporal_metrics import build_cycles, cadence, step_intervals, variability
from app.analysis.gait.temporal_normalization import aggregate, normalize_cycle
from tests.gait_fixtures import fo, ics

SEG = [(0, 0.0, 2000.0, "START")]


def fixture_a():
    return ics(("LEFT", 0.0), ("RIGHT", 500.0), ("LEFT", 1000.0), ("RIGHT", 1500.0), ("LEFT", 2000.0))


def test_fixture_a_alternating_contacts() -> None:
    ev = fixture_a()
    assert len(ev) == 5  # Contact Count = 5
    iv = step_intervals(ev, CFG)
    valid = [s for s in iv if s.valid]
    assert len(valid) == 4  # Step Interval 수 = 4 (이벤트 수 − 1)
    assert all(s.duration_ms == 500.0 for s in valid)
    assert [s.name for s in valid] == ["RIGHT_STEP_TIME", "LEFT_STEP_TIME", "RIGHT_STEP_TIME", "LEFT_STEP_TIME"]
    cad = cadence(iv, CFG)
    assert cad["value"] == pytest.approx(120.0)  # 60 × 4 / 2.0 s
    assert cad["meanStepTimeMs"] == pytest.approx(500.0)
    cycles = build_cycles(ev, SEG, CFG)
    strides = {
        side: [c.duration_ms for c in cycles if c.side == side and c.stride_time_valid] for side in ("LEFT", "RIGHT")
    }
    assert strides["LEFT"] == [1000.0, 1000.0]
    assert strides["RIGHT"] == [1000.0]
    # Foot Off가 없으므로 Stance/Swing은 계산하지 않는다(Stride는 유효, 상태 LIMITED)
    assert all(c.stance_percent is None for c in cycles)
    assert {c.status for c in cycles if c.stride_time_valid} == {"LIMITED"}


def test_fixture_b_stance_swing_proxy() -> None:
    ev = [*ics(("LEFT", 1000.0), ("RIGHT", 1500.0), ("LEFT", 2000.0)), fo("LEFT", 1600.0)]
    cycles = build_cycles(ev, [(0, 900.0, 2100.0, "START")], CFG)
    c = next(c for c in cycles if c.side == "LEFT" and c.duration_ms is not None)
    assert c.status == "COMPLETE"
    assert c.duration_ms == 1000.0
    assert c.stance_ms == 600.0 and c.swing_ms == 400.0
    assert c.stance_percent == pytest.approx(60.0) and c.swing_percent == pytest.approx(40.0)


def test_fixture_c_symmetry_index() -> None:
    assert symmetry_index(0.55, 0.45) == pytest.approx(20.0)
    r = compare("STEP_TIME_MS", "SECOND", [0.55, 0.55], [0.45, 0.45], CFG)
    assert r["signedDifference"] == pytest.approx(0.10)
    assert r["absoluteDifference"] == pytest.approx(0.10)
    assert r["symmetryIndexPercent"] == pytest.approx(20.0)
    assert r["absoluteSymmetryIndexPercent"] == pytest.approx(20.0)


def test_same_side_consecutive_contact_is_not_a_step_interval() -> None:  # 시나리오 04
    ev = ics(("LEFT", 0.0), ("LEFT", 600.0), ("RIGHT", 1100.0))
    iv = step_intervals(ev, CFG)
    assert iv[0].valid is False and iv[0].reason == "SAME_SIDE_CONSECUTIVE_CONTACT"
    assert iv[1].valid is True and iv[1].duration_ms == 500.0


def test_intervals_never_cross_segments_and_cadence_excludes_gaps() -> None:
    ev = ics(("LEFT", 0.0), ("RIGHT", 500.0), ("LEFT", 1000.0), segment=0) + ics(
        ("RIGHT", 9000.0), ("LEFT", 9500.0), ("RIGHT", 10000.0), segment=1
    )
    iv = step_intervals(ev, CFG)
    assert len(iv) == 4  # 구간 사이(1000→9000)는 Interval이 아니다
    cad = cadence(iv, CFG)
    assert cad["value"] == pytest.approx(120.0)  # 긴 관측 공백이 분모에 들어가지 않음


def test_cadence_null_when_too_few_intervals() -> None:  # 시나리오 20
    iv = step_intervals(ics(("LEFT", 0.0), ("RIGHT", 500.0)), CFG)
    cad = cadence(iv, CFG)
    assert cad["value"] is None and cad["unavailableReason"] == "INSUFFICIENT_VALID_STEP_INTERVALS"


def test_missing_foot_off_prevents_stance_swing() -> None:  # 시나리오 06
    ev = ics(("LEFT", 0.0), ("RIGHT", 500.0), ("LEFT", 1000.0))
    cycles = build_cycles(ev, [(0, 0.0, 1000.0, "START")], CFG)
    c = next(c for c in cycles if c.side == "LEFT" and c.duration_ms)
    assert "FOOT_OFF_NOT_DETECTED" in c.flags and c.stance_ms is None and c.swing_ms is None


def test_partial_first_and_last_cycles() -> None:  # 시나리오 07·08
    ev = ics(("LEFT", 300.0), ("RIGHT", 800.0), ("LEFT", 1300.0))
    cycles = build_cycles(ev, [(0, 0.0, 1800.0, "START")], CFG)
    left = [c for c in cycles if c.side == "LEFT"]
    assert left[0].status == "PARTIAL" and "START_TRUNCATED" in left[0].flags and left[0].duration_ms is None
    assert left[-1].status == "PARTIAL" and "END_TRUNCATED" in left[-1].flags and left[-1].duration_ms is None
    assert sum(1 for c in left if c.stride_time_valid) == 1
    # 구간이 프레임 공백 뒤에 시작하면 앞부분은 INTERRUPTED
    cycles2 = build_cycles(ev, [(0, 0.0, 1800.0, "FRAME_GAP")], CFG)
    assert cycles2[0].status == "INTERRUPTED"


def test_long_stride_flagged_possible_missed_event() -> None:
    ev = ics(("LEFT", 0.0), ("RIGHT", 500.0), ("LEFT", 1000.0), ("RIGHT", 1500.0), ("LEFT", 2000.0), ("LEFT", 4200.0))
    cycles = build_cycles(ev, [(0, 0.0, 4200.0, "START")], CFG, stride_period_hint_ms=1000.0)
    long = next(c for c in cycles if c.start_ms == 2000.0)
    assert "POSSIBLE_MISSED_EVENT" in long.flags and long.stride_time_valid is False


def test_symmetry_zero_denominator_and_signed_metric() -> None:  # 시나리오 14
    assert symmetry_index(0.0, 0.0) is None
    assert symmetry_index(-1.0, 1.0) is None
    r = compare("X", "MILLISECOND", [0.0, 0.0], [0.0, 0.0], CFG)
    assert r["symmetryIndexPercent"] is None and r["reason"] == "SYMMETRY_INDEX_DENOMINATOR_NEAR_ZERO"
    r2 = compare("TRUNK_LEAN", "DEGREE", [-3.0, -3.0], [2.0, 2.0], CFG, ratio_scale=False)
    assert r2["symmetryIndexPercent"] is None and r2["signedDifference"] == pytest.approx(-5.0)
    r3 = compare("X", "MILLISECOND", [500.0], [500.0, 510.0], CFG)
    assert r3["status"] == "NOT_COMPARED"


def test_variability_cv_requires_samples() -> None:
    v = variability([1000.0, 1100.0, 900.0], CFG, "MILLISECOND")
    assert v["coefficientOfVariationPercent"] is None
    v2 = variability([1000.0, 1100.0, 900.0, 1000.0], CFG, "MILLISECOND")
    assert v2["coefficientOfVariationPercent"] == pytest.approx(
        100.0 * np.std([1000, 1100, 900, 1000], ddof=1) / 1000.0
    )
    assert variability([], CFG, "MILLISECOND")["median"] is None


def test_temporal_normalization_101_points_and_gap_preserved() -> None:  # 시나리오 17·18
    t = np.arange(0.0, 1001.0, 20.0)
    x = np.sin(t / 1000.0 * 2 * math.pi)
    w, m = normalize_cycle(t, x, 0.0, 1000.0, 101, 120.0)
    assert w.size == 101 and m.all()
    assert w[25] == pytest.approx(1.0, abs=5e-3)  # 관측 프레임(20 ms) 사이 선형 보간
    gap = (t < 400) | (t > 700)  # 300 ms 결측 → 선으로 잇지 않음
    w2, m2 = normalize_cycle(t[gap], x[gap], 0.0, 1000.0, 101, 120.0)
    assert not m2[45:65].any() and m2[:35].all() and m2[75:].all()
    agg = aggregate([w, w2])
    assert agg["validCycleCount"][50] == 1 and agg["validCycleCount"][0] == 2
