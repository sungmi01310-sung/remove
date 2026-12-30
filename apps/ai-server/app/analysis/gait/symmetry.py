"""좌우 차이·Symmetry Index(문서 90 §좌우 비교).

    signedDifference   = left − right
    absoluteDifference = |left − right|
    SI(signed)         = 100 × (left − right) / ((left + right) / 2)
    SI(absolute)       = |SI(signed)|

- SI는 **양수이며 비율 척도인 Metric**(시간, 범위 크기)에만 적용한다.
  부호 있는 각도에는 적용하지 않는다(ratioScale=False).
- 분모 (left + right)/2 가 symmetryMinDenominator 이하이거나 한쪽이라도 없으면 None(사유 기록).
- 좌우 독립 유효 관측 수가 minPerSideForSymmetry 미만이면 비교하지 않는다(한쪽 가림이 심한 경우).
- 산술 비교일 뿐 정상·비정상 판정이 아니다.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from app.analysis.gait.registry import GaitConfig


def symmetry_index(left: float | None, right: float | None, min_denominator: float = 1e-6) -> float | None:
    if left is None or right is None:
        return None
    if not (np.isfinite(left) and np.isfinite(right)) or left < 0 or right < 0:
        return None
    denom = (left + right) / 2.0
    if denom <= min_denominator:
        return None
    return 100.0 * (left - right) / denom


def compare(
    metric: str,
    unit: str,
    left_values: list[float],
    right_values: list[float],
    cfg: GaitConfig,
    *,
    ratio_scale: bool = True,
) -> dict[str, Any]:
    nl, nr = len(left_values), len(right_values)
    left = float(np.median(left_values)) if nl else None
    right = float(np.median(right_values)) if nr else None
    base: dict[str, Any] = {
        "metric": metric,
        "unit": unit,
        "aggregation": "MEDIAN",
        "left": left,
        "right": right,
        "leftCount": nl,
        "rightCount": nr,
        "signedDifference": None,
        "absoluteDifference": None,
        "symmetryIndexPercent": None,
        "absoluteSymmetryIndexPercent": None,
        "status": "COMPARED",
        "reason": None,
    }
    if nl < cfg.min_per_side_for_symmetry or nr < cfg.min_per_side_for_symmetry:
        return {**base, "status": "NOT_COMPARED", "reason": "INSUFFICIENT_OBSERVATIONS_PER_SIDE"}
    assert left is not None and right is not None  # noqa: S101 - 위에서 개수 확인
    base["signedDifference"] = left - right
    base["absoluteDifference"] = abs(left - right)
    if ratio_scale:
        si = symmetry_index(left, right, cfg.symmetry_min_denominator)
        if si is None:
            base["reason"] = "SYMMETRY_INDEX_DENOMINATOR_NEAR_ZERO"
        else:
            base["symmetryIndexPercent"] = si
            base["absoluteSymmetryIndexPercent"] = abs(si)
    else:
        base["reason"] = "SYMMETRY_INDEX_NOT_APPLICABLE_SIGNED_METRIC"
    return base
