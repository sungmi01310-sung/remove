"""시계열 전처리: Timestamp 검증, 구간 분리, 제한적 보간, Smoothing, 각속도, 움직임 범위."""

from __future__ import annotations

import numpy as np
import pytest

from app.analysis.exercise.angular_velocity import segment_velocity, velocity_summary
from app.analysis.exercise.movement_range import movement_range
from app.analysis.exercise.registry import SmoothingConfig
from app.analysis.exercise.smoothing import (
    ema_smooth,
    median_smooth,
    savgol_smooth,
    savgol_window_samples,
    smooth_segment,
)
from app.analysis.exercise.time_series import resample_uniform, segment_series, validate_timestamps


def _seg(t, v, valid=None, capture=None, w=None, **kw):
    t = np.asarray(t, dtype=np.float64)
    v = np.asarray(v, dtype=np.float64)
    n = t.size
    valid = np.isfinite(v) if valid is None else np.asarray(valid)
    keep = validate_timestamps(t).keep
    params = {"max_frame_gap_ms": 500.0, "max_interpolation_gap_ms": 250.0, "min_segment_duration_ms": 300.0}
    params.update(kw)
    return segment_series(
        t,
        v,
        valid & keep,
        keep,
        np.zeros(n, dtype=np.int64) if capture is None else np.asarray(capture, dtype=np.int64),
        np.full(n, 1280.0) if w is None else np.asarray(w, dtype=np.float64),
        np.full(n, 720.0),
        **params,
    )


# ── Timestamp ──


def test_timestamps_duplicate_reversed_and_non_finite_are_excluded() -> None:
    t = np.array([0, 33, 33, 66, 50, np.nan, 100, np.inf, 133], dtype=np.float64)
    r = validate_timestamps(t)
    assert r.keep.tolist() == [True, True, False, True, False, False, True, False, True]
    assert (r.duplicate_count, r.reversed_count, r.non_finite_count) == (1, 1, 2)
    assert r.dropped_count == 4


# ── 구간 분리·보간 ──


def test_continuous_series_is_one_segment_without_interpolation() -> None:
    t = np.arange(30) * 33.0
    rep = _seg(t, np.linspace(0, 90, 30))
    assert len(rep.segments) == 1
    s = rep.segments[0]
    assert s.started_by == "START" and s.analyzable
    assert s.observed.all() and not s.interpolated.any()
    assert rep.median_interval_ms == pytest.approx(33.0)


def test_short_gap_is_linearly_interpolated_and_marked() -> None:
    t = np.arange(30) * 33.0
    v = np.linspace(0, 87, 30)
    v[10:13] = np.nan  # 3 프레임 결측 → 관측 간격 132 ms ≤ 250
    rep = _seg(t, v)
    assert len(rep.segments) == 1
    s = rep.segments[0]
    assert s.interpolated[10:13].all() and not s.observed[10:13].any()
    np.testing.assert_allclose(s.raw[10:13], np.linspace(0, 87, 30)[10:13], atol=1e-9)
    assert rep.interpolated_frames == 3


def test_long_observation_gap_splits_instead_of_interpolating() -> None:
    t = np.arange(60) * 33.0
    v = np.linspace(0, 90, 60)
    v[20:30] = np.nan  # 363 ms > 250 → 보간하지 않음
    rep = _seg(t, v)
    assert len(rep.segments) == 2
    assert rep.segments[1].started_by == "OBSERVATION_GAP"
    assert rep.interpolated_frames == 0
    assert rep.break_counts["OBSERVATION_GAP"] == 1


def test_frame_gap_capture_segment_and_size_changes_split() -> None:
    t = np.concatenate([np.arange(20) * 33.0, 2000 + np.arange(20) * 33.0])
    rep = _seg(t, np.full(40, 10.0))
    assert [s.started_by for s in rep.segments] == ["START", "FRAME_GAP"]
    cap = np.r_[np.zeros(20), np.ones(20)]
    rep2 = _seg(np.arange(40) * 33.0, np.full(40, 10.0), capture=cap)
    assert [s.started_by for s in rep2.segments] == ["START", "CAPTURE_SEGMENT_CHANGED"]
    w = np.r_[np.full(20, 1280.0), np.full(20, 640.0)]
    rep3 = _seg(np.arange(40) * 33.0, np.full(40, 10.0), w=w)
    assert [s.started_by for s in rep3.segments] == ["START", "FRAME_SIZE_CHANGED"]


def test_short_segment_is_not_analyzable_and_edges_are_trimmed() -> None:
    t = np.arange(30) * 33.0
    v = np.full(30, 20.0)
    v[:4] = np.nan
    v[-3:] = np.nan
    rep = _seg(t, v)
    s = rep.segments[0]
    assert s.start_ms == pytest.approx(4 * 33.0) and s.end_ms == pytest.approx(26 * 33.0)
    rep2 = _seg(np.arange(5) * 33.0, np.full(5, 1.0))
    assert rep2.segments[0].analyzable is False and "SHORT_SEGMENT" in rep2.segments[0].flags


def test_resample_uniform_keeps_endpoints() -> None:
    t = np.array([0.0, 10.0, 35.0, 100.0])
    x = np.array([0.0, 1.0, 3.5, 10.0])
    g, y = resample_uniform(t, x, 25.0)
    assert g[0] == 0.0 and g[-1] <= 100.0
    np.testing.assert_allclose(y, g / 10.0, atol=1e-12)


# ── Smoothing ──


def test_savgol_window_formula() -> None:
    assert savgol_window_samples(300, 33) == 9
    assert savgol_window_samples(100, 50) == 3
    assert savgol_window_samples(30, 33) == 1


def test_filters_preserve_constant_and_linear_signals() -> None:
    t = np.arange(60) * 33.0
    const = np.full(60, 42.0)
    lin = 0.05 * t
    for y in (median_smooth(const, 5), ema_smooth(t, const, 120.0), savgol_smooth(t, const, 300, 2, 33)):
        assert y is not None
        np.testing.assert_allclose(y, 42.0, atol=1e-9)
    sg = savgol_smooth(t, lin, 300, 2, 33)
    assert sg is not None
    np.testing.assert_allclose(sg, lin, atol=1e-6)  # 다항 차수 ≥ 1이면 직선 보존(지연 없음)
    np.testing.assert_allclose(median_smooth(lin, 5), lin, atol=1e-9)  # 단조 신호의 중앙값 = 원래 값
    ema = ema_smooth(t, lin, 120.0)
    assert np.all(ema[5:] < lin[5:])  # EMA는 인과 필터라 증가 신호에서 뒤처진다(문서 66 비교 근거)


def test_median_removes_single_spike_and_reduces_noise() -> None:
    rng = np.random.default_rng(0)
    t = np.arange(200) * 33.0
    clean = 45 + 40 * np.sin(t / 600.0)
    noisy = clean + rng.normal(0, 3, 200)
    noisy[100] += 60
    med = median_smooth(noisy, 5)
    assert abs(med[100] - clean[100]) < 10
    sg = savgol_smooth(t, noisy, 300, 2, 33)
    assert sg is not None
    assert np.std(sg - clean) < np.std(noisy - clean)


def test_short_segment_falls_back_with_reason() -> None:
    cfg = SmoothingConfig(
        method="SAVITZKY_GOLAY",
        window_ms=300,
        poly_order=2,
        resample_interval_ms=33,
        median_window=5,
        ema_tau_ms=120,
        fallback="MEDIAN",
    )
    t = np.arange(4) * 33.0
    out = smooth_segment(t, np.array([1.0, 2.0, 3.0, 4.0]), cfg)
    assert out.method == "MEDIAN" and out.fallback_reason == "SEGMENT_TOO_SHORT_FOR_FILTER"
    t2 = np.arange(40) * 33.0
    out2 = smooth_segment(t2, np.linspace(0, 10, 40), cfg)
    assert out2.method == "SAVITZKY_GOLAY" and out2.fallback_reason is None


# ── 각속도 ──


def test_angular_velocity_known_values_and_first_sample_nan() -> None:
    t = np.array([0.0, 100.0, 200.0, 400.0])
    th = np.array([0.0, 10.0, 30.0, 30.0])
    v = segment_velocity(t, th)
    assert np.isnan(v[0])
    np.testing.assert_allclose(v[1:], [100.0, 200.0, 0.0])


def test_raw_velocity_requires_both_frames_observed() -> None:
    t = np.arange(4) * 100.0
    th = np.array([0.0, 10.0, 20.0, 30.0])
    obs = np.array([True, False, True, True])
    v = segment_velocity(t, th, obs)
    assert np.isnan(v[1]) and np.isnan(v[2]) and v[3] == pytest.approx(100.0)


def test_velocity_summary_empty_is_null_not_zero() -> None:
    s = velocity_summary(np.array([np.nan]))
    assert s["sampleCount"] == 0 and s["peakAbsoluteAngularVelocity"] is None
    s2 = velocity_summary(np.array([np.nan, -50.0, 20.0, 30.0]))
    assert s2["peakAbsoluteAngularVelocity"] == 50.0 and s2["peakNegativeAngularVelocity"] == -50.0
    assert s2["meanSignedAngularVelocity"] == pytest.approx(0.0)


# ── 움직임 범위 ──


def test_movement_range_values_and_unavailable() -> None:
    v = np.arange(0.0, 101.0)  # 0..100
    r = movement_range(v, metric="M", basis="SMOOTHED", observed_duration_ms=1000.0)
    assert (r["minimumAngle"], r["maximumAngle"], r["observedAngleRange"]) == (0.0, 100.0, 100.0)
    assert r["percentile05"] == pytest.approx(5.0) and r["percentile95"] == pytest.approx(95.0)
    assert r["robustAngleRange"] == pytest.approx(90.0) and r["medianAngle"] == pytest.approx(50.0)
    empty = movement_range(np.array([np.nan, 3.0]), metric="M", basis="RAW_OBSERVED")
    assert empty["minimumAngle"] is None and empty["unavailableReason"] == "INSUFFICIENT_VALID_SAMPLES"
