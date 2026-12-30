"""STEP 10 평활 방법 비교(Median·EMA·Savitzky-Golay) — 합성 신호 + 고정 seed 잡음, MAE/RMSE.

  python scripts/evaluate_smoothing.py              # 표 출력
  python scripts/evaluate_smoothing.py --json out.json

- 참값: 코사인 반복 프로파일(10° → 120°, 5회). 실제 사람 동작이 아니라 수학적으로 만든 신호다.
- 잡음: 가우시안(σ = 2°, 5°), 스파이크(프레임 5%에 ±25°). seed 고정 → 재현 가능.
- 시간축: 30 FPS·15 FPS 균일, 30 FPS 불규칙(간격 0.5~1.5배).
- 평활 설정은 데모 정의(DEMO_ENGINEERING_CONFIG)의 값을 그대로 쓴다(임상 설정 아님).
- 원본보다 나빠지는 경우(nonImprovements)도 숨기지 않고 결과에 기록한다.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.analysis.exercise.registry import DEMO_DEFINITION_SNAPSHOTS  # noqa: E402
from app.analysis.exercise.smoothing import ema_smooth, median_smooth, savgol_smooth  # noqa: E402

SEED = 20270110
LOW, HIGH = 10.0, 120.0
PERIOD_MS = 800 + 1000 + 500 + 1000  # 휴식 · 상승 · 유지 · 하강
REPS = 5


def truth(t: np.ndarray) -> np.ndarray:
    u = np.mod(t, PERIOD_MS)
    out = np.full_like(t, LOW, dtype=np.float64)
    up = (u >= 800) & (u < 1800)
    out[up] = LOW + (HIGH - LOW) * (1 - np.cos(np.pi * (u[up] - 800) / 1000)) / 2
    hold = (u >= 1800) & (u < 2300)
    out[hold] = HIGH
    down = u >= 2300
    out[down] = HIGH - (HIGH - LOW) * (1 - np.cos(np.pi * (u[down] - 2300) / 1000)) / 2
    return out


def _metrics(y: np.ndarray, ref: np.ndarray) -> dict[str, float]:
    e = y - ref
    return {"mae": round(float(np.mean(np.abs(e))), 4), "rmse": round(float(math.sqrt(np.mean(e**2))), 4)}


def evaluate() -> dict[str, Any]:
    cfg = DEMO_DEFINITION_SNAPSHOTS["ELBOW_FLEXION_EXTENSION"]["smoothing"]
    results: list[dict[str, Any]] = []
    non_improvements: list[dict[str, Any]] = []
    for timing in ("30fps_uniform", "15fps_uniform", "30fps_irregular"):
        rng = np.random.default_rng(SEED)
        fps = 15.0 if timing.startswith("15") else 30.0
        n = int(REPS * PERIOD_MS / (1000.0 / fps))
        if timing.endswith("irregular"):
            t = np.cumsum(rng.uniform(0.5, 1.5, n) * 1000.0 / fps)
        else:
            t = np.arange(n) * 1000.0 / fps
        ref = truth(t)
        for noise in ("none", "gaussian_2deg", "gaussian_5deg", "spike_5pct_25deg"):
            if noise == "none":
                x = ref.copy()
            elif noise.startswith("gaussian"):
                x = ref + rng.normal(0.0, 2.0 if "2deg" in noise else 5.0, n)
            else:
                x = ref.copy()
                idx = rng.choice(n, n // 20, replace=False)
                x[idx] += rng.choice([-25.0, 25.0], idx.size)
            sg = savgol_smooth(t, x, cfg["windowMs"], cfg["polyOrder"], cfg["resampleIntervalMs"])
            methods = {
                "RAW": x,
                "MEDIAN": median_smooth(x, cfg["medianWindow"]),
                "EMA": ema_smooth(t, x, cfg["emaTauMs"]),
                "SAVITZKY_GOLAY": sg if sg is not None else x,
            }
            row: dict[str, Any] = {"timing": timing, "noise": noise, "frames": n, "methods": {}}
            for name, y in methods.items():
                row["methods"][name] = _metrics(y, ref)
            raw = row["methods"]["RAW"]
            for name in ("MEDIAN", "EMA", "SAVITZKY_GOLAY"):
                m = row["methods"][name]
                if noise != "none" and (m["rmse"] >= raw["rmse"] or m["mae"] >= raw["mae"]):
                    non_improvements.append(
                        {"timing": timing, "noise": noise, "method": name, "method_metrics": m, "raw_metrics": raw}
                    )
            results.append(row)
    return {
        "description": "합성 반복 신호(10°→120°, 5회) + 고정 seed 잡음. 참값 대비 MAE/RMSE(°). 실제 사람 동작 아님.",
        "seed": SEED,
        "smoothingConfig": cfg,
        "results": results,
        "nonImprovements": non_improvements,
    }


def main() -> int:
    out = evaluate()
    print(f"{'timing':<16}{'noise':<18}" + "".join(f"{m:>22}" for m in ("RAW", "MEDIAN", "EMA", "SAVITZKY_GOLAY")))
    for r in out["results"]:
        cells = "".join(
            f"{r['methods'][m]['mae']:>10.2f}/{r['methods'][m]['rmse']:<11.2f}"
            for m in ("RAW", "MEDIAN", "EMA", "SAVITZKY_GOLAY")
        )
        print(f"{r['timing']:<16}{r['noise']:<18}{cells}")
    print(f"non-improvements (MAE 또는 RMSE가 원본 이상): {len(out['nonImprovements'])}")
    for ni in out["nonImprovements"]:
        print(f"  {ni['timing']} {ni['noise']} {ni['method']}: {ni['method_metrics']} vs RAW {ni['raw_metrics']}")
    if "--json" in sys.argv:
        Path(sys.argv[sys.argv.index("--json") + 1]).write_text(
            json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
