"""강건 통계(NumPy/SciPy) — 자세 측정값 세션 집계용.

계산 규칙(문서 57과 테스트가 같은 정의를 사용):
- 분위수: numpy.percentile(method="linear") (= Hyndman-Fan type 7). Q1=25%, Q3=75%, IQR=Q3-Q1.
- MAD: median(|x - median(x)|) (scale=1, scipy.stats.median_abs_deviation(scale=1.0)).
- 표준편차: 표본 표준편차(ddof=1). 표본이 1개면 None.
- 수정 z 점수: |x - median| / (1.4826 × MAD). MAD=0이거나 표본이 최소 개수 미만이면 이상치 판정을 하지 않는다.
- 입력의 NaN은 '측정 불가'로 보고 집계에서 제외한다. 출력에는 NaN/Infinity가 없다(None).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy import stats as sp_stats

MAD_TO_SIGMA = 1.4826


@dataclass(frozen=True)
class RobustSummary:
    valid_samples: int
    invalid_samples: int
    coverage_ratio: float | None
    mean: float | None
    median: float | None
    minimum: float | None
    maximum: float | None
    std: float | None
    q1: float | None
    q3: float | None
    iqr: float | None
    mad: float | None
    outlier_count: int
    outlier_check_applied: bool
    median_excluding_outliers: float | None
    mean_excluding_outliers: float | None


def _f(x: float | np.floating) -> float | None:
    v = float(x)
    return v if np.isfinite(v) else None


def outlier_mask(values: NDArray[np.float64], threshold: float, min_samples: int) -> tuple[NDArray[np.bool_], bool]:
    """유한값 배열에서 수정 z 점수 기반 이상치 표시. (mask, 적용 여부). 원본 값은 바꾸지 않는다."""
    if values.size < min_samples:
        return np.zeros(values.size, dtype=bool), False
    med = np.median(values)
    mad = float(sp_stats.median_abs_deviation(values, scale=1.0))
    if mad <= 0.0 or not np.isfinite(mad):
        return np.zeros(values.size, dtype=bool), False
    z = np.abs(values - med) / (MAD_TO_SIGMA * mad)
    return z > threshold, True


def robust_summary(
    values: NDArray[np.float64], *, outlier_threshold: float = 3.5, outlier_min_samples: int = 10
) -> RobustSummary:
    arr = np.asarray(values, dtype=np.float64)
    finite = arr[np.isfinite(arr)]
    n, total = int(finite.size), int(arr.size)
    if n == 0:
        return RobustSummary(
            0,
            total,
            (0.0 if total else None),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            0,
            False,
            None,
            None,
        )
    q1, med, q3 = np.percentile(finite, [25, 50, 75], method="linear")
    mask, applied = outlier_mask(finite, outlier_threshold, outlier_min_samples)
    kept = finite[~mask]
    return RobustSummary(
        valid_samples=n,
        invalid_samples=total - n,
        coverage_ratio=n / total if total else None,
        mean=_f(np.mean(finite)),
        median=_f(med),
        minimum=_f(np.min(finite)),
        maximum=_f(np.max(finite)),
        std=_f(np.std(finite, ddof=1)) if n > 1 else None,
        q1=_f(q1),
        q3=_f(q3),
        iqr=_f(q3 - q1),
        mad=_f(sp_stats.median_abs_deviation(finite, scale=1.0)),
        outlier_count=int(mask.sum()),
        outlier_check_applied=applied,
        median_excluding_outliers=_f(np.median(kept)) if kept.size else None,
        mean_excluding_outliers=_f(np.mean(kept)) if kept.size else None,
    )
