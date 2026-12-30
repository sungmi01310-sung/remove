"""보행 주기 후보 탐색 — Autocorrelation · FFT(문서 89 §주기 분석).

목적은 **보조**다: Peak 검출 최소 간격 결정, 반복 움직임 여부 관찰, 잡음 많은 Signal 품질 검토.
FFT 주파수만으로 걸음 수를 확정하지 않는다.

한 발 Signal(예: 왼발 뒤꿈치 상대 위치)은 같은 발이 한 번 앞뒤로 오가는 주기 = **Stride 주기**를 갖는다.
좌우 발 차이 Signal(left − right)도 Stride 주기를 갖는다. Step 주기는 교대 보행을 가정할 때 Stride/2 이며
결과에는 'stepPeriodAssumingAlternation'으로 이름을 분리해 표시한다.

A. Autocorrelation(유효 run 하나, 균일 격자):
    x' = x − mean(x);  r[k] = Σ x'_i x'_{i+k} / Σ x'_i²   (k = 0..N−1, 편향 정규화)
    탐색 lag 범위 = [1/maxStrideFreq, 1/minStrideFreq] 초. 그 범위의 첫 번째 Local Maximum 중 r ≥ minAutocorr인 최대값.
B. FFT:
    DC 제거 → Hann window → rfft. 주파수 해상도 Δf = fs / N, Nyquist = fs / 2.
    [minStrideFreq, maxStrideFreq] 범위의 최대 Power 주파수 f*. f*/2 성분이 범위 안이고
    Power(f*/2) ≥ harmonicPowerRatio × Power(f*) 이면 f*는 2차 Harmonic로 보고 f*/2를 기본 주파수로 선택한다.
    Segment가 짧아 범위 안에 주파수 bin이 2개 미만이면 결과 없음(null).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.analysis.gait.registry import GaitConfig
from app.analysis.gait.signals import finite_runs

FloatArray = NDArray[np.float64]


@dataclass(frozen=True)
class PeriodEstimate:
    method: str  # AUTOCORRELATION | FFT
    stride_period_ms: float | None
    stride_frequency_hz: float | None
    strength: float | None  # autocorr 값 또는 정규화 Power
    harmonic_corrected: bool
    frequency_resolution_hz: float | None
    nyquist_hz: float | None
    sample_count: int
    reason: str | None


def _longest_run(x: FloatArray) -> FloatArray:
    runs = finite_runs(np.isfinite(x))
    if not runs:
        return np.empty(0)
    a, b = max(runs, key=lambda r: r[1] - r[0])
    return x[a:b]


def autocorrelation(x: FloatArray) -> FloatArray:
    x = np.asarray(x, dtype=np.float64)
    xc = x - x.mean()
    denom = float(np.dot(xc, xc))
    if denom <= 0:
        return np.zeros(x.size)
    full = np.correlate(xc, xc, mode="full")[x.size - 1 :]
    return full / denom


def autocorr_period(x: FloatArray, interval_ms: float, cfg: GaitConfig) -> PeriodEstimate:
    seg = _longest_run(x)
    lag_min = int(np.ceil(1000.0 / cfg.max_stride_frequency_hz / interval_ms))
    lag_max = int(np.floor(1000.0 / cfg.min_stride_frequency_hz / interval_ms))
    if seg.size < 2 * lag_min + 3:
        return PeriodEstimate(
            "AUTOCORRELATION", None, None, None, False, None, None, int(seg.size), "SEGMENT_TOO_SHORT"
        )
    r = autocorrelation(seg)
    hi = min(lag_max, r.size - 2)
    best_k, best_r = None, -np.inf
    for k in range(max(lag_min, 1), hi + 1):
        if r[k] >= r[k - 1] and r[k] >= r[k + 1] and r[k] > best_r:
            best_k, best_r = k, float(r[k])
    if best_k is None or best_r < cfg.min_periodicity_autocorr:
        return PeriodEstimate(
            "AUTOCORRELATION",
            None,
            None,
            None if best_k is None else best_r,
            False,
            None,
            None,
            int(seg.size),
            "NO_PERIODIC_PEAK",
        )
    period = best_k * interval_ms
    return PeriodEstimate("AUTOCORRELATION", period, 1000.0 / period, best_r, False, None, None, int(seg.size), None)


def fft_period(x: FloatArray, interval_ms: float, cfg: GaitConfig) -> PeriodEstimate:
    seg = _longest_run(x)
    fs = 1000.0 / interval_ms
    n = int(seg.size)
    if n < 8:
        return PeriodEstimate("FFT", None, None, None, False, None, fs / 2, n, "SEGMENT_TOO_SHORT")
    xc = (seg - seg.mean()) * np.hanning(n)
    spec = np.abs(np.fft.rfft(xc)) ** 2
    freqs = np.fft.rfftfreq(n, d=interval_ms / 1000.0)
    res = fs / n
    band = (freqs >= cfg.min_stride_frequency_hz) & (freqs <= cfg.max_stride_frequency_hz)
    if band.sum() < 2 or spec[1:].sum() <= 0:
        return PeriodEstimate("FFT", None, None, None, False, res, fs / 2, n, "INSUFFICIENT_FREQUENCY_RESOLUTION")
    idx = np.flatnonzero(band)
    k = int(idx[np.argmax(spec[idx])])
    f = float(freqs[k])
    corrected = False
    half = f / 2.0
    if half >= cfg.min_stride_frequency_hz:
        kh = int(np.argmin(np.abs(freqs - half)))
        # 이웃 bin 포함 최대값(해상도 한계 보정)
        lo, hi = max(kh - 1, 1), min(kh + 2, spec.size)
        kh = lo + int(np.argmax(spec[lo:hi]))
        if spec[kh] >= cfg.harmonic_power_ratio * spec[k] and freqs[kh] >= cfg.min_stride_frequency_hz:
            k, f, corrected = kh, float(freqs[kh]), True
    strength = float(spec[k] / spec[1:].sum())
    return PeriodEstimate("FFT", 1000.0 / f, f, strength, corrected, res, fs / 2, n, None)


def combined_period(estimates: list[PeriodEstimate]) -> float | None:
    """Autocorrelation 우선(시간 영역에서 직접 확인), 없으면 FFT. 둘 다 없으면 None."""
    for method in ("AUTOCORRELATION", "FFT"):
        for e in estimates:
            if e.method == method and e.stride_period_ms is not None:
                return e.stride_period_ms
    return None
