"""Exercise Tempo Analyzer — 완료된 반복의 소요 시간 통계.

영상에서 관찰된 시간 일관성은 신경근 기능·운동 능력에 대한 의학적 평가가 아니다.
IQR = Q3 − Q1 (numpy linear, type 7).
"""

from __future__ import annotations

from typing import Any

import numpy as np


def _stats(values: list[float]) -> dict[str, float | None]:
    v = np.asarray([x for x in values if x is not None and np.isfinite(x)], dtype=np.float64)
    if v.size == 0:
        return {"mean": None, "median": None, "iqr": None, "min": None, "max": None}
    q1, med, q3 = np.percentile(v, [25, 50, 75], method="linear")
    return {
        "mean": float(np.mean(v)),
        "median": float(med),
        "iqr": float(q3 - q1),
        "min": float(np.min(v)),
        "max": float(np.max(v)),
    }


def tempo_summary(repetitions: list[dict[str, Any]]) -> dict[str, Any]:
    done = [r for r in repetitions if r["status"] == "COMPLETED"]
    durations = [r["durationMs"] for r in done]
    total = (done[-1]["endedAtMs"] - done[0]["startedAtMs"]) if done else None
    d = _stats(durations)
    holds = [r["peakHoldDurationMs"] for r in done if r["peakHoldDurationMs"] is not None]
    return {
        "completedRepetitionCount": len(done),
        "totalMotionDurationMs": total,
        "sumRepetitionDurationMs": float(sum(durations)) if done else None,
        "meanRepetitionDurationMs": d["mean"],
        "medianRepetitionDurationMs": d["median"],
        "repetitionDurationIqrMs": d["iqr"],
        "minRepetitionDurationMs": d["min"],
        "maxRepetitionDurationMs": d["max"],
        "ascentDurationMs": _stats([r["ascentDurationMs"] for r in done]),
        "descentDurationMs": _stats([r["descentDurationMs"] for r in done]),
        "peakHoldDurationMs": _stats(holds),
    }
