"""보행 주기 시간 정규화(문서 90 §Temporal Normalization).

    progress(%) = 100 × (timestamp − cycleStart) / (cycleEnd − cycleStart),  0% ~ 100% 101개 지점

- 그래프·주기 형태 비교용 재표본화다. 실제 관측 분해능이 늘어난 것이 아니다.
- 각 지점 값은 **실제 관측 프레임** 사이 선형 보간으로 구한다. 지점을 감싸는 두 관측의 시간 간격이
  maxWaveformGapMs보다 길면 그 지점은 NaN(유효성 Mask False) — 긴 결측을 선으로 잇지 않는다.
- 여러 주기 집계: 지점별 유효 Cycle 수, 중앙값, Q1·Q3(유효 Cycle이 1개면 그 값, 0개면 NaN).
- 원래 주기 시간(durationMs)은 그대로 보존한다.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]


def normalize_cycle(
    t: FloatArray, x: FloatArray, start_ms: float, end_ms: float, points: int, max_gap_ms: float
) -> tuple[FloatArray, NDArray[np.bool_]]:
    """t·x: 실제 관측(유한값)만. 반환: (값 points개 — 무효 NaN, 유효 Mask)."""
    out = np.full(points, np.nan)
    if end_ms <= start_ms:
        return out, np.zeros(points, dtype=bool)
    ok = np.isfinite(x) & np.isfinite(t)
    t, x = t[ok], x[ok]
    target = start_ms + (end_ms - start_ms) * np.linspace(0.0, 1.0, points)
    if t.size == 0:
        return out, np.zeros(points, dtype=bool)
    # 벡터화: 각 지점을 감싸는 두 실제 관측(lo, hi)을 찾고, 간격이 max_gap_ms 이하일 때만 선형 보간
    hi = np.searchsorted(t, target, side="left")
    exact = (hi < t.size) & (t[np.minimum(hi, t.size - 1)] == target)
    lo = hi - 1
    inside = (lo >= 0) & (hi < t.size)
    lo_c = np.clip(lo, 0, t.size - 1)
    hi_c = np.clip(hi, 0, t.size - 1)
    span = t[hi_c] - t[lo_c]
    ok = inside & (span <= max_gap_ms) & (span > 0)
    with np.errstate(invalid="ignore", divide="ignore"):
        interp = x[lo_c] + (target - t[lo_c]) / np.where(span > 0, span, 1.0) * (x[hi_c] - x[lo_c])
    out[ok] = interp[ok]
    out[exact] = x[hi_c[exact]]
    return out, np.isfinite(out)


def aggregate(waves: list[FloatArray]) -> dict[str, Any]:
    if not waves:
        return {"cycleCount": 0, "median": [], "q1": [], "q3": [], "validCycleCount": []}
    m = np.vstack(waves)
    valid = np.isfinite(m).sum(axis=0)
    med = np.full(m.shape[1], np.nan)
    q1 = np.full(m.shape[1], np.nan)
    q3 = np.full(m.shape[1], np.nan)
    for j in range(m.shape[1]):
        col = m[:, j][np.isfinite(m[:, j])]
        if col.size:
            med[j] = np.median(col)
            q1[j], q3[j] = np.percentile(col, [25, 75])
    return {
        "cycleCount": int(m.shape[0]),
        "median": [None if not np.isfinite(v) else float(v) for v in med],
        "q1": [None if not np.isfinite(v) else float(v) for v in q1],
        "q3": [None if not np.isfinite(v) else float(v) for v in q3],
        "validCycleCount": [int(v) for v in valid],
    }
