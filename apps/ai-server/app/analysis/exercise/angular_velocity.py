"""Angular Velocity Analyzer — 초당 각도 변화량(DEGREE_PER_SECOND).

    ω_i = (θ_i − θ_{i−1}) / ((t_i − t_{i−1}) / 1000)

- 한 분석 구간 안의 연속 프레임 사이에서만 계산한다(긴 공백·구간 경계를 넘지 않음). 각 구간의 첫 프레임은 NaN.
- Δt ≤ 0(동일 Timestamp)은 계산하지 않는다(시간 검증 단계에서 제거되지만 방어).
- Raw 각속도는 두 프레임 모두 실제 관측일 때만 계산한다(보간 값이 섞이면 NaN).
  Smoothed 각속도는 Smoothing 결과(구간 내 연속)로 계산한다. 둘은 구분해서 저장한다.
- 영상 투영 각도의 시간 변화율일 뿐, 관절 토크·근력 같은 물리량으로 해석하지 않는다.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]


def segment_velocity(t: FloatArray, theta: FloatArray, observed: NDArray[np.bool_] | None = None) -> FloatArray:
    out = np.full(theta.shape, np.nan)
    if theta.size < 2:
        return out
    dt = np.diff(t) / 1000.0
    dtheta = np.diff(theta)
    ok = dt > 0
    if observed is not None:
        ok &= observed[1:] & observed[:-1]
    with np.errstate(divide="ignore", invalid="ignore"):
        v = np.where(ok, dtheta / np.where(ok, dt, 1.0), np.nan)
    out[1:] = v
    return out


def _f(x: float) -> float | None:
    return float(x) if np.isfinite(x) else None


def velocity_summary(values: FloatArray) -> dict[str, Any]:
    """유한값만 집계. 표본이 없으면 None(0으로 대체하지 않음)."""
    v = values[np.isfinite(values)]
    if v.size == 0:
        return {
            "sampleCount": 0,
            "meanSignedAngularVelocity": None,
            "meanAbsoluteAngularVelocity": None,
            "medianAbsoluteAngularVelocity": None,
            "peakAbsoluteAngularVelocity": None,
            "peakPositiveAngularVelocity": None,
            "peakNegativeAngularVelocity": None,
        }
    a = np.abs(v)
    return {
        "sampleCount": int(v.size),
        "meanSignedAngularVelocity": _f(np.mean(v)),
        "meanAbsoluteAngularVelocity": _f(np.mean(a)),
        "medianAbsoluteAngularVelocity": _f(np.median(a)),
        "peakAbsoluteAngularVelocity": _f(np.max(a)),
        "peakPositiveAngularVelocity": _f(np.max(v)),
        "peakNegativeAngularVelocity": _f(np.min(v)),
    }
