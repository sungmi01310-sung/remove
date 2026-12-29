"""노이즈 감소(Smoothing) — Median / 시간 기반 EMA / Savitzky-Golay (문서 67 §Smoothing).

- 세 필터를 연속 적용하지 않는다. 분석 정의의 smoothing.method 하나를 적용하고, 조건이 맞지 않으면 fallback을 쓴다.
- 기본값(SAVITZKY_GOLAY, fallback MEDIAN)은 scripts/compare_smoothing.py 비교 결과로 정했다(문서 67에 표·이유).
- 모든 필터는 '한 분석 구간' 안에서만 적용한다(구간을 넘어 필터링하지 않음). 입력에 NaN이 없어야 한다
  (구간 분리·제한적 보간 이후 값).
- Raw 값은 바꾸지 않는다(새 배열 반환).

Savitzky-Golay 시간 윈도우 → 샘플 수 변환(재표본화 간격 Δ ms):
    windowSamples = 2·floor(windowMs / (2·Δ)) + 1      (항상 홀수)
    조건: windowSamples > polyOrder, windowSamples ≤ 재표본화 길이. 아니면 fallback.
    예: windowMs=300, Δ=33 → 2·floor(4.545)+1 = 9 샘플(≈ 297 ms)

EMA(가변 FPS):
    α_i = 1 − exp(−Δt_i / τ)   (Δt와 τ는 모두 ms)
    y_i = α_i·x_i + (1 − α_i)·y_{i−1},  y_0 = x_0
    인과(causal) 필터이므로 지연이 생긴다 — 브라우저 실시간 미리보기 용도. 오프라인 기본 필터로 쓰지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy.ndimage import median_filter as _nd_median
from scipy.signal import savgol_filter

from app.analysis.exercise.registry import SmoothingConfig
from app.analysis.exercise.time_series import resample_uniform

FloatArray = NDArray[np.float64]


def median_smooth(x: FloatArray, window: int) -> FloatArray:
    """이동 중앙값(가장자리는 가장 가까운 값으로 확장 — 0으로 채우지 않음)."""
    if window <= 1 or x.size == 0:
        return x.astype(np.float64, copy=True)
    w = min(window, x.size if x.size % 2 == 1 else x.size - 1)
    if w <= 1:
        return x.astype(np.float64, copy=True)
    return _nd_median(x.astype(np.float64), size=w, mode="nearest")


def ema_smooth(t: FloatArray, x: FloatArray, tau_ms: float) -> FloatArray:
    out = np.empty_like(x, dtype=np.float64)
    if x.size == 0:
        return out
    out[0] = x[0]
    for i in range(1, x.size):
        dt = t[i] - t[i - 1]
        alpha = 1.0 - np.exp(-dt / tau_ms) if dt > 0 else 0.0
        out[i] = alpha * x[i] + (1.0 - alpha) * out[i - 1]
    return out


def savgol_window_samples(window_ms: float, interval_ms: float) -> int:
    return 2 * int(np.floor(window_ms / (2.0 * interval_ms))) + 1


def savgol_smooth(
    t: FloatArray, x: FloatArray, window_ms: float, poly_order: int, interval_ms: float
) -> FloatArray | None:
    """균일 재표본화 → savgol_filter → 원래 Timestamp로 선형 복원. 조건 불충족이면 None(fallback 필요)."""
    grid, xg = resample_uniform(t, x, interval_ms)
    wl = savgol_window_samples(window_ms, interval_ms)
    if wl <= poly_order or wl > xg.size or wl < 3:
        return None
    yg = savgol_filter(xg, window_length=wl, polyorder=poly_order, mode="interp")
    return np.interp(t, grid, yg)


@dataclass(frozen=True)
class SmoothingOutcome:
    values: FloatArray
    method: str  # 실제 적용한 방법
    fallback_reason: str | None


def smooth_segment(t: FloatArray, x: FloatArray, cfg: SmoothingConfig) -> SmoothingOutcome:
    def apply(method: str) -> FloatArray | None:
        if method == "SAVITZKY_GOLAY":
            return savgol_smooth(t, x, cfg.window_ms, cfg.poly_order, cfg.resample_interval_ms)
        if method == "MEDIAN":
            return median_smooth(x, cfg.median_window)
        if method == "EMA":
            return ema_smooth(t, x, cfg.ema_tau_ms)
        return x.astype(np.float64, copy=True)

    y = apply(cfg.method)
    if y is not None:
        return SmoothingOutcome(y, cfg.method, None)
    y2 = apply(cfg.fallback)
    if y2 is None:  # fallback이 SG일 수는 없음(설정 검증) — 방어
        return SmoothingOutcome(x.astype(np.float64, copy=True), "NONE", "SEGMENT_TOO_SHORT_FOR_FILTER")
    return SmoothingOutcome(y2, cfg.fallback, "SEGMENT_TOO_SHORT_FOR_FILTER")
