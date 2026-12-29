"""Movement Range Analyzer — 관찰된 각도 범위(세션 전체·반복 단위).

    observedAngleRange = maximumAngle − minimumAngle
    robustAngleRange   = percentile95 − percentile05      (numpy linear, type 7)

- 정상 가동범위와 비교하거나 운동 수행 여부를 의학적으로 판정하지 않는다. 화면 용어: '관찰된 최소/최대 각도',
  '측정된 움직임 범위', '영상 기반 관절 각도 추정값'.
- 계산 불가(유효 표본 0)면 모든 값 None + 사유. 0으로 채우지 않는다.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]


def _f(x: float) -> float | None:
    v = float(x)
    return v if np.isfinite(v) else None


def movement_range(
    values: FloatArray, *, metric: str, basis: str, observed_duration_ms: float | None = None, min_samples: int = 2
) -> dict[str, Any]:
    v = values[np.isfinite(values)]
    base: dict[str, Any] = {
        "metricCode": metric,
        "basis": basis,
        "validSampleCount": int(v.size),
        "observedDurationMs": observed_duration_ms,
    }
    if v.size < min_samples:
        return {
            **base,
            "minimumAngle": None,
            "maximumAngle": None,
            "observedAngleRange": None,
            "medianAngle": None,
            "percentile05": None,
            "percentile95": None,
            "robustAngleRange": None,
            "unavailableReason": "INSUFFICIENT_VALID_SAMPLES",
        }
    p05, med, p95 = np.percentile(v, [5, 50, 95], method="linear")
    lo, hi = float(np.min(v)), float(np.max(v))
    return {
        **base,
        "minimumAngle": _f(lo),
        "maximumAngle": _f(hi),
        "observedAngleRange": _f(hi - lo),
        "medianAngle": _f(med),
        "percentile05": _f(p05),
        "percentile95": _f(p95),
        "robustAngleRange": _f(p95 - p05),
        "unavailableReason": None,
    }
