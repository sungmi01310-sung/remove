"""Dynamic Time Warping — NumPy 직접 구현(문서 69). 외부 DTW 라이브러리를 쓰지 않는다.

    cost(i, j) = |reference[i] − observed[j]| / featureScale        (featureScale: 운동·Metric별 고정값, 버전 관리)
    D(0, 0) = 0,  D(i, 0) = D(0, j) = ∞  (i, j ≥ 1)
    D(i, j) = cost(i−1, j−1) + min(D(i−1, j), D(i, j−1), D(i−1, j−1))     (1-based 누적 행렬)

- 시퀀스별 min-max 정규화를 하지 않는다(실제 움직임 범위 차이가 지워짐).
- 탐색 제한(Sakoe-Chiba 형태, 길이 비율 보정): 셀 (i, j)는 |i/(n−1) − j/(m−1)| ≤ windowRatio 일 때만 허용.
  허용 경로가 없으면 비교 불가(None).
- 최적 경로 역추적: (n, m)에서 (1, 1)까지, 후보 우선순위 대각선 → 위(i−1) → 왼쪽(j−1), 같은 값이면 앞 순서(결정적).
- rawDistance = D(n, m) = 최적 경로의 총 비용. normalizedDistance = rawDistance / pathLength.
  (최소 누적 비용 경로를 길이로 나눈 값이며, 평균 비용 자체를 최적화한 경로가 아니다.)
- 거리값이 작을수록 설정된 Feature 기준으로 Reference와 더 비슷하다는 뜻이다. 0~100 점수로 바꾸지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]


class DtwInputError(ValueError):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class DtwResult:
    raw_distance: float
    normalized_distance: float
    path: list[tuple[int, int]]  # 0-based (referenceIndex, observedIndex)
    reference_length: int
    observed_length: int

    @property
    def path_length(self) -> int:
        return len(self.path)


def _check(seq: FloatArray, max_len: int, name: str) -> FloatArray:
    a = np.asarray(seq, dtype=np.float64)
    if a.ndim != 1 or a.size == 0:
        raise DtwInputError(f"EMPTY_{name}")
    if a.size > max_len:
        raise DtwInputError(f"{name}_TOO_LONG")
    if not np.all(np.isfinite(a)):
        raise DtwInputError(f"NON_FINITE_{name}")
    return a


def band_mask(n: int, m: int, window_ratio: float) -> NDArray[np.bool_]:
    """(n, m) 허용 셀 마스크. 길이가 1이면 그 축 위치를 0으로 본다."""
    i = np.arange(n, dtype=np.float64)[:, None] / (n - 1 if n > 1 else 1)
    j = np.arange(m, dtype=np.float64)[None, :] / (m - 1 if m > 1 else 1)
    return np.abs(i - j) <= window_ratio + 1e-12


def cost_matrix(reference: FloatArray, observed: FloatArray, feature_scale: float) -> FloatArray:
    return np.abs(reference[:, None] - observed[None, :]) / feature_scale


def accumulated_cost(cost: FloatArray, allowed: NDArray[np.bool_]) -> FloatArray:
    """반대각선(i + j = k) 단위 벡터화. 같은 대각선의 셀은 서로 의존하지 않는다."""
    n, m = cost.shape
    d = np.full((n + 1, m + 1), np.inf)
    d[0, 0] = 0.0
    c = np.where(allowed, cost, np.inf)
    for k in range(2, n + m + 1):
        i = np.arange(max(1, k - m), min(n, k - 1) + 1)
        j = k - i
        best = np.minimum(np.minimum(d[i - 1, j], d[i, j - 1]), d[i - 1, j - 1])
        d[i, j] = c[i - 1, j - 1] + best
    return d


def accumulated_cost_loop(cost: FloatArray, allowed: NDArray[np.bool_]) -> FloatArray:
    """순수 Python 이중 루프 참조 구현(결과 동일성·성능 비교용)."""
    n, m = cost.shape
    d = np.full((n + 1, m + 1), np.inf)
    d[0, 0] = 0.0
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            if not allowed[i - 1, j - 1]:
                continue
            d[i, j] = cost[i - 1, j - 1] + min(d[i - 1, j], d[i, j - 1], d[i - 1, j - 1])
    return d


def backtrack(d: FloatArray) -> list[tuple[int, int]]:
    n, m = d.shape[0] - 1, d.shape[1] - 1
    i, j = n, m
    path = [(i - 1, j - 1)]
    while (i, j) != (1, 1):
        options = ((i - 1, j - 1), (i - 1, j), (i, j - 1))
        best = None
        best_v = np.inf
        for oi, oj in options:
            if oi < 1 or oj < 1:
                continue
            v = d[oi, oj]
            if v < best_v:
                best, best_v = (oi, oj), v
        if best is None:  # 도달 불가(호출 전에 D(n,m) 유한성 확인)
            raise DtwInputError("NO_ADMISSIBLE_PATH")
        i, j = best
        path.append((i - 1, j - 1))
    path.reverse()
    return path


def dtw(
    reference: FloatArray,
    observed: FloatArray,
    *,
    feature_scale: float,
    window_ratio: float,
    max_length: int,
    vectorized: bool = True,
) -> DtwResult | None:
    """허용 경로가 없으면 None(비교 불가). 입력 오류는 DtwInputError(code)."""
    if not np.isfinite(feature_scale) or feature_scale <= 0:
        raise DtwInputError("INVALID_FEATURE_SCALE")
    r = _check(reference, max_length, "REFERENCE")
    o = _check(observed, max_length, "OBSERVED")
    allowed = band_mask(r.size, o.size, window_ratio)
    c = cost_matrix(r, o, feature_scale)
    d = accumulated_cost(c, allowed) if vectorized else accumulated_cost_loop(c, allowed)
    total = float(d[r.size, o.size])
    if not np.isfinite(total):
        return None
    path = backtrack(d)
    return DtwResult(
        raw_distance=total,
        normalized_distance=total / len(path),
        path=path,
        reference_length=int(r.size),
        observed_length=int(o.size),
    )
