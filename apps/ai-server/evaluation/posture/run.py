"""자세 측정 정확도·반복 안정성 — 각도를 아는 합성 좌표.

  python -m evaluation.posture.run

계산식과 통계 처리의 오차를 재는 시험이다. 실제 사람의 관절 위치 오차(모델·촬영)는 포함하지 않는다.
실제 모델 출력의 기울기 오차는 evaluation.pose.run(사진 회전)에서 따로 잰다.
카메라가 기울었는지는 좌표만으로 알 수 없으므로 CAMERA_ROLL_UNVERIFIED를 그대로 둔다(roll 시험이 그 크기를 보여 준다).
"""

from __future__ import annotations

import math
import time

import numpy as np

from app.analysis.posture.analyzer import AnalysisMeta, analyze
from app.analysis.posture.config import ALGORITHM_VERSION, DEFAULT_CONFIG
from evaluation.common.result import EvalResult, canonical_hash
from evaluation.common.stats import latency_summary
from tests.posture_fixtures import static_session, to_frame_arrays

NOISE = (0.0, 1.5, 4.0, 8.0)
SUBJECTS = 60
REPEATS = 5
W, H = 1280.0, 720.0


def meta(view: str) -> AnalysisMeta:
    facing = {"FRONT": "UNKNOWN", "LEFT_SIDE": "IMAGE_LEFT", "RIGHT_SIDE": "IMAGE_RIGHT"}[view]
    return AnalysisMeta(
        "00000000-0000-4000-8000-000000000001",
        view,
        facing,
        False,
        "1.0",
        "SYNTHETIC_TEST",
        "synthetic",
        "FULL",
        "synthetic",
        "a" * 64,
        "1.0",
        "b" * 64,
    )  # type: ignore[arg-type]


def line(cx: float, cy: float, half: float, deg: float) -> tuple[tuple[float, float], tuple[float, float]]:
    """(왼쪽, 오른쪽) 점. 정면 촬영에서 해부학적 왼쪽은 영상 오른쪽. +deg = 왼쪽이 높음."""
    c, s = math.cos(math.radians(deg)) * half, math.sin(math.radians(deg)) * half
    return (cx + c, cy + s), (cx - c, cy - s)


def front(rng: np.random.Generator, roll: float = 0.0) -> tuple[dict, dict]:
    st, ht, et = (float(rng.uniform(-12, 12)) for _ in range(3))
    lean = float(rng.uniform(-12, 12))
    trunk, sw, hw = float(rng.uniform(170, 260)), float(rng.uniform(60, 95)), float(rng.uniform(40, 65))
    hip = (640.0 + float(rng.uniform(-60, 60)), -520.0)
    sh = (hip[0] + trunk * math.sin(math.radians(lean)), hip[1] + trunk * math.cos(math.radians(lean)))
    pts: dict = {}
    pts[11], pts[12] = line(*sh, sw, st)
    pts[23], pts[24] = line(*hip, hw, ht)
    pts[7], pts[8] = line(sh[0], sh[1] + 90, 35, et)
    pts[0] = (sh[0], sh[1] + 85)
    if roll:
        c, s = math.cos(math.radians(roll)), math.sin(math.radians(roll))
        pts = {
            k: (640 + (x - 640) * c - (y + 360) * s, -360 + (x - 640) * s + (y + 360) * c) for k, (x, y) in pts.items()
        }
    return pts, {"SHOULDER_TILT_DEG": st, "HIP_LINE_TILT_DEG": ht, "HEAD_TILT_2D_DEG": et, "FRONT_TRUNK_LEAN_DEG": lean}


def side(rng: np.random.Generator, view: str) -> tuple[dict, dict]:
    lean, ear = float(rng.uniform(-12, 20)), float(rng.uniform(50, 100))
    trunk, neck = float(rng.uniform(170, 260)), float(rng.uniform(70, 110))
    sg = 1.0 if view == "RIGHT_SIDE" else -1.0  # 바라보는 쪽(영상 기준)
    hip = (640.0, -520.0)
    sh = (hip[0] + sg * trunk * math.sin(math.radians(lean)), hip[1] + trunk * math.cos(math.radians(lean)))
    e = (sh[0] + sg * neck * math.cos(math.radians(ear)), sh[1] + neck * math.sin(math.radians(ear)))
    left = view == "LEFT_SIDE"
    pts = {
        (7 if left else 8): e,
        (8 if left else 7): (e[0] + 3, e[1]),
        (11 if left else 12): sh,
        (12 if left else 11): (sh[0] + 4, sh[1]),
        (23 if left else 24): hip,
        (24 if left else 23): (hip[0] + 4, hip[1]),
        0: (e[0] + sg * 30, e[1]),
    }
    return pts, {"SIDE_TRUNK_LEAN_DEG": lean, "EAR_SHOULDER_LINE_ANGLE_DEG": ear}


def err(e: np.ndarray) -> dict:
    return {
        "n": int(e.size),
        "mae": float(np.abs(e).mean()),
        "rmse": float(np.sqrt((e**2).mean())),
        "bias": float(e.mean()),
        "maxAbs": float(np.abs(e).max()),
    }


def measure(pts: dict, view: str, noise: float, seed: int) -> tuple[dict, str, list[str], float]:
    fa = to_frame_arrays(static_session(pts, n=80, fps=10.0, jitter=noise, seed=seed))
    t0 = time.perf_counter()
    out = analyze(fa, meta(view), DEFAULT_CONFIG)
    ms = (time.perf_counter() - t0) * 1000
    return (
        {m["code"]: m["value"] for m in out["metrics"]},
        out["quality"]["status"],
        out["quality"]["quality_flags"],
        ms,
    )  # type: ignore[index,union-attr]


def main() -> None:
    metrics: dict = {"accuracy": {}, "repeatStability": {}, "cameraRoll": {}}
    ms: list[float] = []
    roll_flagged = 0
    for view in ("FRONT", "LEFT_SIDE", "RIGHT_SIDE"):
        for noise in NOISE:
            e: dict[str, list[float]] = {}
            sd: dict[str, list[float]] = {}
            missing = 0
            for s in range(SUBJECTS):
                rng = np.random.default_rng(8000 + s)
                pts, truth = front(rng) if view == "FRONT" else side(rng, view)
                reps = []
                for r in range(REPEATS if noise else 1):
                    val, _, flags, t = measure(pts, view, noise, 100 * s + r)
                    ms.append(t)
                    roll_flagged += "CAMERA_ROLL_UNVERIFIED" in flags
                    reps.append(val)
                for code, v in truth.items():
                    got = [x.get(code) for x in reps]
                    missing += sum(g is None for g in got)
                    vals = [g for g in got if g is not None]
                    e.setdefault(code, []).extend(g - v for g in vals)
                    if len(vals) > 1:
                        sd.setdefault(code, []).append(float(np.std(vals, ddof=1)))
            key = f"{view}:noise{noise}px"
            metrics["accuracy"][key] = {**{c: err(np.array(x)) for c, x in e.items()}, "missing": missing}
            if sd:
                metrics["repeatStability"][key] = {
                    c: {"withinSubjectSdDeg": float(np.sqrt(np.mean(np.square(x)))), "subjects": len(x)}
                    for c, x in sd.items()
                }
    for roll in (1, 3, 5):  # 카메라만 기울었을 때 생기는 거짓 기울기
        e = {}
        for s in range(SUBJECTS):
            pts, truth = front(np.random.default_rng(8000 + s), float(roll))
            val = measure(pts, "FRONT", 0.0, s)[0]
            for c, v in truth.items():
                if val.get(c) is not None:
                    e.setdefault(c, []).append(val[c] - v)
        metrics["cameraRoll"][f"roll{roll}deg"] = {c: err(np.array(x)) for c, x in e.items()}
    metrics["cameraRollUnverifiedFlagRate"] = roll_flagged / len(ms)
    res = EvalResult(
        "posture",
        "known-angle-synthetic",
        {
            "datasetId": "synthetic-static-posture",
            "version": "step20-v1",
            "hash": canonical_hash({"seeds": [8000, 8000 + SUBJECTS], "noise": NOISE}),
            "split": "TEST",
            "dataType": "SYNTHETIC",
        },
        {"noisePx": NOISE, "subjects": SUBJECTS, "repeats": REPEATS, "configHash": DEFAULT_CONFIG.configuration_hash()},
        metrics,
        len(ms),
        algorithm_version=ALGORITHM_VERSION,
        seed=8000,
        latency=latency_summary(ms),
        limitations=[
            "각도를 아는 합성 좌표라 계산·통계 처리의 오차만 잰다",
            "실제 사람을 잰 각도계·영상 정답과 비교하지 않았다",
        ],
    )
    print(res.write().name)
    for k, v in metrics["accuracy"].items():
        print(k, {c: (round(x["mae"], 3), round(x["bias"], 3)) if isinstance(x, dict) else x for c, x in v.items()})
    print(
        {k: {c: round(x["withinSubjectSdDeg"], 3) for c, x in v.items()} for k, v in metrics["repeatStability"].items()}
    )
    print({k: {c: round(x["bias"], 2) for c, x in v.items()} for k, v in metrics["cameraRoll"].items()}, res.latency)


if __name__ == "__main__":
    main()
