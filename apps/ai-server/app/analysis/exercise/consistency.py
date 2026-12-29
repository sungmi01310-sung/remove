"""Motion Stability Observation — 반복 간 측정값의 일관성을 수치로만 보여준다.

- STEP 09 강건 통계 모듈(app.utils.statistics.robust_summary)을 재사용한다: median, IQR, MAD(scale=1), 표본 표준편차.
- 안정성 점수·정상 여부·위험도를 만들지 않는다.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import NDArray

from app.utils.statistics import robust_summary


def _summary(values: list[float | None]) -> dict[str, Any]:
    arr = np.asarray([v for v in values if v is not None], dtype=np.float64)
    s = robust_summary(arr, outlier_min_samples=10)
    return {
        "sampleCount": s.valid_samples,
        "median": s.median,
        "iqr": s.iqr,
        "mad": s.mad,
        "std": s.std,
        "min": s.minimum,
        "max": s.maximum,
    }


def consistency_summary(repetitions: list[dict[str, Any]], rest_angles: NDArray[np.float64]) -> dict[str, Any]:
    done = [r for r in repetitions if r["status"] == "COMPLETED"]
    return {
        "basis": "COMPLETED_REPETITIONS",
        "maximumAngle": _summary([r["maximumAngle"] for r in done]),
        "minimumAngle": _summary([r["minimumAngle"] for r in done]),
        "observedAngleRange": _summary([r["observedAngleRange"] for r in done]),
        "durationMs": _summary([r["durationMs"] for r in done]),
        "observationCoverage": _summary([r["observationCoverage"] for r in repetitions]),
        # 시작 구간(정지 자세)에서 관찰된 각도 변동 — 실제 관측 프레임만
        "restPhaseAngle": _summary([float(v) for v in rest_angles[np.isfinite(rest_angles)]]),
    }
