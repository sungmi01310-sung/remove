"""지연시간 요약·Bootstrap 신뢰구간. 값이 없으면 null(0으로 바꾸지 않는다)."""

from __future__ import annotations

import math
import threading
import time
from collections.abc import Callable, Sequence

import numpy as np


def percentile(xs: Sequence[float], p: float) -> float | None:
    """Nearest-rank. 표본이 적을 때 보간으로 없는 값을 만들지 않는다."""
    if not xs:
        return None
    s = sorted(xs)
    return float(s[max(0, math.ceil(p / 100 * len(s)) - 1)])


def latency_summary(xs: Sequence[float], errors: int = 0, timeouts: int = 0) -> dict:
    """p95는 20개 이상, p99는 100개 이상일 때만 낸다(그보다 적으면 최댓값과 같아 의미가 없다)."""
    n = len(xs)
    total = n + errors + timeouts
    r = lambda v: None if v is None else round(v, 3)  # noqa: E731
    return {
        "n": n,
        "meanMs": r(float(np.mean(xs))) if n else None,
        "medianMs": r(percentile(xs, 50)),
        "p95Ms": r(percentile(xs, 95)) if n >= 20 else None,
        "p99Ms": r(percentile(xs, 99)) if n >= 100 else None,
        "minMs": r(min(xs)) if n else None,
        "maxMs": r(max(xs)) if n else None,
        "errorRate": round(errors / total, 6) if total else None,
        "timeoutRate": round(timeouts / total, 6) if total else None,
    }


def group_bootstrap_ci(
    groups: Sequence[object], metric: Callable[[np.ndarray], float], n_boot: int = 1000, seed: int = 20, alpha=0.05
) -> dict:
    """묶음(참여자·문장) 단위 재표집 95% 구간. 같은 사람의 Window를 독립 표본처럼 세지 않는다."""
    g = np.asarray([str(x) for x in groups])
    keys = sorted(set(g.tolist()))
    index = {k: np.flatnonzero(g == k) for k in keys}
    rng = np.random.default_rng(seed)
    vals = []
    for _ in range(n_boot):
        pick = rng.choice(len(keys), len(keys))
        v = metric(np.concatenate([index[keys[i]] for i in pick]))
        if np.isfinite(v):
            vals.append(v)
    lo, hi = np.quantile(vals, [alpha / 2, 1 - alpha / 2]) if vals else (float("nan"),) * 2
    return {
        "estimate": round(float(metric(np.arange(g.size))), 6),
        "ci95": [round(float(lo), 6), round(float(hi), 6)],
        "groups": len(keys),
        "nBoot": n_boot,
        "method": "GROUP_BOOTSTRAP_PERCENTILE",
    }


class PeakRss:
    """이 프로세스의 상주 메모리 최댓값(20 ms 간격 표본). tracemalloc과 달리 모델 가중치도 포함한다."""

    def __enter__(self) -> PeakRss:
        import psutil

        self._p = psutil.Process()
        self.before = self.peak = self._p.memory_info().rss
        self._stop = threading.Event()
        self._t = threading.Thread(target=self._run, daemon=True)
        self._t.start()
        return self

    def _run(self) -> None:
        while not self._stop.is_set():
            self.peak = max(self.peak, self._p.memory_info().rss)
            time.sleep(0.02)

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._t.join()
        self.after = self._p.memory_info().rss
        self.peak = max(self.peak, self.after)

    def to_json(self) -> dict:
        mb = lambda v: round(v / 2**20, 1)  # noqa: E731
        return {"rssBeforeMiB": mb(self.before), "rssAfterMiB": mb(self.after), "peakRssMiB": mb(self.peak)}


def timed(fn: Callable[[], object], repeats: int, warmup: int = 3) -> list[float]:
    for _ in range(warmup):
        fn()
    out = []
    for _ in range(repeats):
        t = time.perf_counter()
        fn()
        out.append((time.perf_counter() - t) * 1000)
    return out
