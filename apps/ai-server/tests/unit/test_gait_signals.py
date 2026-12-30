"""STEP 12 Signal 처리 — 주기 추정·필터·Peak·상태 머신(문서 88·89)."""

from __future__ import annotations

import numpy as np
import pytest

from app.analysis.gait.event_detection import Candidate
from app.analysis.gait.periodicity import autocorr_period, fft_period
from app.analysis.gait.registry import DEFAULT_CONFIG as CFG
from app.analysis.gait.signals import (
    build_grid_signal,
    butterworth_zero_phase,
    filter_runs,
    interpolate_limited,
    relative_velocity,
)
from app.analysis.gait.state_machine import run_side_machine
from app.analysis.gait.synthetic import analytical_signal


def test_known_period_detected_by_autocorr_and_fft() -> None:  # 시나리오 01
    t, x = analytical_signal(10.0, 10.0, 0.9, noise=0.05, seed=1)
    a = autocorr_period(x, 10.0, CFG)
    f = fft_period(x, 10.0, CFG)
    assert a.stride_period_ms == pytest.approx(1000 / 0.9, rel=0.03)
    assert f.stride_frequency_hz == pytest.approx(0.9, abs=f.frequency_resolution_hz)
    assert f.nyquist_hz == pytest.approx(50.0)


def test_fft_harmonic_not_selected_as_fundamental() -> None:
    # 2차 Harmonic이 기본 성분보다 강한 Signal: 최대 Power는 2f이지만 f 성분이 충분하면 f를 선택
    t, x = analytical_signal(12.0, 10.0, 0.8, harmonic_ratio=1.3, seed=2)
    f = fft_period(x, 10.0, CFG)
    assert f.harmonic_corrected is True
    assert f.stride_frequency_hz == pytest.approx(0.8, abs=0.1)


def test_short_segment_returns_no_period() -> None:
    t, x = analytical_signal(0.5, 10.0, 1.0)
    assert autocorr_period(x, 10.0, CFG).stride_period_ms is None
    assert fft_period(x, 10.0, CFG).stride_period_ms is None


def test_interpolate_limited_keeps_long_gaps() -> None:
    t = np.arange(0, 1000.0, 20.0)
    x = np.sin(t / 200.0)
    valid = np.ones(t.size, dtype=bool)
    valid[10:13] = False  # 60~80 ms 결측 → 보간
    valid[20:30] = False  # 220 ms 결측 → NaN 유지
    y, interp = interpolate_limited(t, x, valid, 120.0)
    assert interp[10:13].all() and np.isfinite(y[10:13]).all()
    assert np.isnan(y[20:30]).all() and not interp[20:30].any()


def test_grid_support_excludes_interpolated_only_regions() -> None:
    t = np.arange(0, 2000.0, 33.0)
    x = np.sin(t / 300.0)
    valid = np.ones(t.size, dtype=bool)
    valid[30:32] = False  # 관측 간격 99 ms(≤ 120) → 보간, 가운데 격자는 관측 근거 없음
    g = build_grid_signal(
        t, x, valid, max_interp_ms=120.0, interval_ms=10.0, support_ms=20.0, smoothing=CFG.smoothing()
    )
    gap_mid = np.argmin(np.abs(g.t - (t[30] + t[31]) / 2))
    assert np.isfinite(g.raw[gap_mid]) and not g.support[gap_mid] and g.interpolated[gap_mid]


def test_filters_do_not_shift_peak_and_butterworth_checks_padlen() -> None:
    t, x = analytical_signal(6.0, 10.0, 1.0, noise=0.03, seed=3)
    true_peak = 250.0  # sin 첫 최대(0.25 s)
    for method in ("RAW", "MEDIAN", "SAVITZKY_GOLAY", "BUTTERWORTH"):
        y = filter_runs(t, x, method, CFG.smoothing(), (CFG.butterworth_cutoff_hz, CFG.butterworth_order))
        i = int(np.argmax(y[:60]))
        assert abs(t[i] - true_peak) <= 40.0, method
    # EMA(인과 필터)는 지연이 생긴다 — 오프라인 이벤트 검출 기본 필터로 쓰지 않는 이유
    y = filter_runs(t, x, "EMA", CFG.smoothing(), (6.0, 4))
    assert t[int(np.argmax(y[:60]))] > true_peak
    assert butterworth_zero_phase(x[:10], 10.0, 6.0, 4) is None  # padlen 미달
    assert butterworth_zero_phase(x, 10.0, 60.0, 4) is None  # Nyquist 초과


def test_relative_velocity_uses_real_time_steps() -> None:
    v = relative_velocity(np.array([0.0, 100.0, 300.0]), np.array([0.0, 1.0, 2.0]))
    assert np.isnan(v[0]) and v[1] == pytest.approx(10.0) and v[2] == pytest.approx(5.0)


def _c(t: float, et: str = "INITIAL_CONTACT_PROXY", prom: float = 0.5, seg: int = 0) -> Candidate:
    return Candidate(et, "LEFT", seg, 0, t, 0.0, prom, 50.0)  # type: ignore[arg-type]


def test_duplicate_peaks_keep_higher_prominence() -> None:  # 시나리오 09
    a, b = _c(1000.0, prom=0.3), _c(1100.0, prom=0.6)
    res = run_side_machine([a, b], 250.0)
    assert a.accepted is False and a.rejection_reason == "DUPLICATE_PEAK" and b.accepted is True
    assert res.duplicate_count == 1


def test_wrong_event_order_is_flagged_not_filled() -> None:  # 시나리오 10
    ic1, ic2 = _c(1000.0), _c(2000.0)
    res = run_side_machine([ic1, ic2], 250.0)
    assert ic1.accepted and ic2.accepted
    assert "MISSING_FOOT_OFF_BEFORE" in ic2.flags and res.sequence_mismatch_count == 1
    # Foot Off를 만들어 넣지 않는다
    assert all(tr.to_state != "SWING_ESTIMATED" for tr in res.transitions)


def test_segment_break_interrupts_state_machine() -> None:
    res = run_side_machine([_c(1000.0, seg=0), _c(1600.0, "FOOT_OFF_PROXY", seg=0), _c(5000.0, seg=1)], 250.0)
    states = [tr.to_state for tr in res.transitions]
    assert "INTERRUPTED" in states and res.sequence_mismatch_count == 0
