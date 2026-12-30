"""보행 Signal 전처리(문서 89).

데이터 구분(서로 섞지 않는다):
    Raw Observations     — 실제 기록 프레임의 관측값(원본 Timestamp)
    Interpolated Samples — 같은 구간 안 짧은 결측(≤ maxInterpolationGapMs)만 선형 보간한 값(관측으로 세지 않음)
    Resampled Signal     — 필터·Peak 검출용 균일 격자 값(관측 정보가 늘어나지 않는다)
    Smoothed Signal      — STEP 10 smooth_segment(기본 Savitzky-Golay, 짧으면 Median) 결과
    Invalid Samples      — 긴 결측·측정 불가 위치(NaN 유지, 연결하지 않음)

- 기록 구간 분리는 STEP 10 time_series.segment_series(골반 중심 x 기준)를 그대로 쓴다.
- 격자 지점마다 'support'(± peakSupportMs 안에 실제 관측 프레임 존재)를 기록해, 보간만으로 생긴 Peak를 확정하지 않는다.
- 필터는 유한값이 이어진 구간(run) 안에서만 적용한다(긴 결측을 넘지 않음).
- Butterworth(zero-phase filtfilt)는 필터 비교 실험용이다. padlen보다 짧은 run에는 적용하지 않는다(None).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy.signal import butter, filtfilt

from app.analysis.exercise.registry import SmoothingConfig
from app.analysis.exercise.smoothing import median_smooth, smooth_segment

FloatArray = NDArray[np.float64]
BoolArray = NDArray[np.bool_]


def interpolate_limited(
    t: FloatArray, x: FloatArray, valid: BoolArray, max_gap_ms: float
) -> tuple[FloatArray, BoolArray]:
    """구간 내부 짧은 결측만 선형 보간. 반환: (값 — 긴 결측·앞뒤 끝은 NaN, 보간 마스크)."""
    out = np.where(valid, x, np.nan).astype(np.float64)
    interp = np.zeros(x.size, dtype=bool)
    pos = np.flatnonzero(valid & np.isfinite(x))
    if pos.size < 2:
        return out, interp
    for a, b in zip(pos[:-1], pos[1:], strict=True):
        if b - a <= 1:
            continue
        span = t[b] - t[a]
        if span <= max_gap_ms and span > 0:
            frac = (t[a + 1 : b] - t[a]) / span
            out[a + 1 : b] = x[a] + frac * (x[b] - x[a])
            interp[a + 1 : b] = True
    return out, interp


@dataclass
class GridSignal:
    t: FloatArray  # 균일 격자 시각(ms)
    raw: FloatArray  # 재표본화 값(NaN = 측정 불가)
    smooth: FloatArray
    support: BoolArray  # 실제 관측 프레임이 가까이 있음
    interpolated: BoolArray  # 보간 프레임 사이에서 만든 격자 값
    methods: dict[str, int]  # 실제 적용한 필터 종류별 run 수

    @property
    def finite(self) -> BoolArray:
        return np.isfinite(self.raw)


def finite_runs(mask: BoolArray) -> list[tuple[int, int]]:
    """True가 이어진 [시작, 끝) 목록."""
    if mask.size == 0:
        return []
    d = np.diff(np.concatenate([[0], mask.astype(np.int8), [0]]))
    starts = np.flatnonzero(d == 1)
    ends = np.flatnonzero(d == -1)
    return list(zip(starts.tolist(), ends.tolist(), strict=True))


def to_grid(
    t: FloatArray,
    x: FloatArray,
    observed: BoolArray,
    interpolated: BoolArray,
    interval_ms: float,
    support_ms: float,
) -> tuple[FloatArray, FloatArray, BoolArray, BoolArray]:
    """원본 Timestamp(오름차순) 값 → 균일 격자. 양쪽 이웃 프레임이 모두 유한할 때만 값이 있다."""
    if t.size == 0:
        e = np.empty(0)
        return e, e, np.empty(0, dtype=bool), np.empty(0, dtype=bool)
    n = int(np.floor((t[-1] - t[0]) / interval_ms)) + 1
    grid = t[0] + np.arange(n, dtype=np.float64) * interval_ms
    hi = np.clip(np.searchsorted(t, grid, side="left"), 0, t.size - 1)
    lo = np.clip(hi - 1, 0, t.size - 1)
    exact = t[hi] == grid
    lo = np.where(exact, hi, lo)
    xl, xh = x[lo], x[hi]
    span = t[hi] - t[lo]
    with np.errstate(invalid="ignore", divide="ignore"):
        frac = np.where(span > 0, (grid - t[lo]) / span, 0.0)
    vals = xl + frac * (xh - xl)
    vals[~(np.isfinite(xl) & np.isfinite(xh))] = np.nan
    interp = interpolated[lo] | interpolated[hi]
    obs_t = t[observed & np.isfinite(x)]
    support = np.zeros(n, dtype=bool)
    if obs_t.size:
        k = np.clip(np.searchsorted(obs_t, grid), 0, obs_t.size - 1)
        k0 = np.clip(k - 1, 0, obs_t.size - 1)
        nearest = np.minimum(np.abs(obs_t[k] - grid), np.abs(obs_t[k0] - grid))
        support = nearest <= support_ms
    return grid, vals, support & np.isfinite(vals), interp


def smooth_runs(t: FloatArray, x: FloatArray, cfg: SmoothingConfig) -> tuple[FloatArray, dict[str, int]]:
    """유한 run마다 STEP 10 smooth_segment 적용(run 경계를 넘지 않음)."""
    out = np.full(x.size, np.nan)
    used: dict[str, int] = {}
    for a, b in finite_runs(np.isfinite(x)):
        res = smooth_segment(t[a:b], x[a:b], cfg)
        out[a:b] = res.values
        used[res.method] = used.get(res.method, 0) + 1
    return out, used


def butterworth_zero_phase(x: FloatArray, interval_ms: float, cutoff_hz: float, order: int) -> FloatArray | None:
    """균일 격자 1개 run에 zero-phase Butterworth. padlen 조건 미달·Nyquist 초과면 None."""
    fs = 1000.0 / interval_ms
    if cutoff_hz <= 0 or cutoff_hz >= fs / 2:
        return None
    b, a = butter(order, cutoff_hz / (fs / 2), btype="low")
    padlen = 3 * max(len(a), len(b))
    if x.size <= padlen or not np.all(np.isfinite(x)):
        return None
    return np.asarray(filtfilt(b, a, x, padlen=padlen), dtype=np.float64)


def filter_runs(
    t: FloatArray, x: FloatArray, method: str, cfg: SmoothingConfig, butter_cfg: tuple[float, int]
) -> FloatArray:
    """필터 비교 실험: RAW | MEDIAN | EMA | SAVITZKY_GOLAY | BUTTERWORTH — run 단위."""
    out = np.full(x.size, np.nan)
    for a, b in finite_runs(np.isfinite(x)):
        seg = x[a:b]
        if method == "RAW":
            y = seg.copy()
        elif method == "BUTTERWORTH":
            y = butterworth_zero_phase(seg, cfg.resample_interval_ms, *butter_cfg)
            if y is None:
                y = median_smooth(seg, cfg.median_window)
        else:
            y = smooth_segment(t[a:b], seg, SmoothingConfig(**{**cfg.__dict__, "method": method})).values  # type: ignore[arg-type]
        out[a:b] = y
    return out


def build_grid_signal(
    t: FloatArray,
    x: FloatArray,
    valid: BoolArray,
    *,
    max_interp_ms: float,
    interval_ms: float,
    support_ms: float,
    smoothing: SmoothingConfig,
) -> GridSignal:
    filled, interp = interpolate_limited(t, x, valid, max_interp_ms)
    observed = valid & np.isfinite(x)
    grid, raw, support, ginterp = to_grid(t, filled, observed, interp, interval_ms, support_ms)
    smooth, used = smooth_runs(grid, raw, smoothing)
    return GridSignal(t=grid, raw=raw, smooth=smooth, support=support, interpolated=ginterp, methods=used)


def relative_velocity(t: FloatArray, x: FloatArray) -> FloatArray:
    """신체 상대 속도(BODY_SCALE_RATIO/s) = (x_i − x_{i−1}) / Δt. 지면 기준 발 속도가 아니다."""
    v = np.full(x.size, np.nan)
    if x.size < 2:
        return v
    dt = np.diff(t) / 1000.0
    with np.errstate(invalid="ignore", divide="ignore"):
        d = np.diff(x) / dt
    v[1:] = np.where(dt > 0, d, np.nan)
    return v
