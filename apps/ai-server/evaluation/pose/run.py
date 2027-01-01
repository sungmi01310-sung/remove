"""MediaPipe LITE·FULL 비교 — 실제 모델, 공식 시험 사진 1장과 그 변형.

  python -m evaluation.pose.run

사람 1명의 사진 1장이므로 사람 전체에 대한 정확도가 아니다. 재는 것은
1) 공식 기대 좌표와의 차이, 2) 회전·크기·밝기·흐림·잡음·가림을 줬을 때 좌표가 얼마나 일관되게 따라오는지(변형을 되돌려 비교),
3) 회전 각도를 정답으로 한 자세 기울기 오차, 4) 모델 로드·추론 시간과 메모리다.
변형별 시간은 재지 않고, 같은 사진 반복 추론으로만 잰다. 메모리는 모델마다 새 프로세스에서 잰다.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import time

import numpy as np

from app.core.config import Settings
from app.engines.pose_estimation import PoseEstimationEngine
from app.engines.pose_landmarks import POSE_MODEL_FILES, POSE_MODEL_NAME
from evaluation.common.datasets import dataset_ref
from evaluation.common.env import AI_ROOT
from evaluation.common.result import EvalResult
from evaluation.common.stats import PeakRss, latency_summary

PHOTO = AI_ROOT / "tests" / "fixtures" / "pose" / "pose.jpg"
EXPECTED = AI_ROOT / "tests" / "fixtures" / "pose" / "pose_landmarks.pbtxt"
BODY = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]
ROTATIONS = (-20, -15, -10, -5, -3, 3, 5, 10, 15, 20)


def expected() -> np.ndarray:
    xs = re.findall(r"landmark \{\s*x: (\S+)\s*y: (\S+)", EXPECTED.read_text(encoding="utf-8"))
    return np.array(xs[:33], dtype=float)


def variants(img: np.ndarray) -> list[tuple[str, str, np.ndarray, np.ndarray]]:
    """(묶음, 이름, 변형 사진, 원본 px → 변형 px 2×3 행렬)"""
    import cv2

    h, w = img.shape[:2]
    eye = np.array([[1.0, 0, 0], [0, 1, 0]])
    rng = np.random.default_rng(20)
    out = [("original", "original", img, eye)]
    for d in ROTATIONS:
        m = cv2.getRotationMatrix2D((w / 2, h / 2), d, 1.0)
        out.append(("rotation", str(d), cv2.warpAffine(img, m, (w, h), borderMode=cv2.BORDER_REPLICATE), m))
    for s in (0.75, 0.5, 0.35):
        m = np.array([[s, 0, 0], [0, s, 0]])
        out.append(("scale", str(s), cv2.resize(img, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA), m))
    for g in (0.25, 0.5, 1.5):
        out.append(("brightness", str(g), np.clip(img * g, 0, 255).astype(np.uint8), eye))
    for s in (10, 25, 50):
        out.append(("noise", str(s), np.clip(img + rng.normal(0, s, img.shape), 0, 255).astype(np.uint8), eye))
    for k in (5, 11, 21):
        out.append(("blur", str(k), cv2.GaussianBlur(img, (k, k), 0), eye))
    return out


def tilt(px: np.ndarray, a: int, b: int) -> float:
    """영상 수평 기준 기울기(자세 엔진의 어깨·엉덩이 기울기와 같은 정의, 왼쪽이 높으면 +)."""
    return float(np.degrees(np.arctan2(-(px[a, 1] - px[b, 1]), abs(px[a, 0] - px[b, 0]))))


def worker(variant: str) -> dict:
    import cv2

    img = cv2.cvtColor(cv2.imread(str(PHOTO)), cv2.COLOR_BGR2RGB)
    with PeakRss() as mem:
        t0 = time.perf_counter()
        eng = PoseEstimationEngine(
            Settings.model_validate({"AI_POSE_MODEL_VARIANT": variant, "AI_POSE_ENGINE_ENABLED": True})
        )  # type: ignore[call-arg]
        eng._ensure_landmarker()
        load_ms = (time.perf_counter() - t0) * 1000
        t0 = time.perf_counter()
        eng.execute(np.ascontiguousarray(img))
        first_ms = (time.perf_counter() - t0) * 1000
        ms = [eng.execute(np.ascontiguousarray(img)).inference_ms for _ in range(100)]
    rows, base = [], None
    for group, name, im, m in variants(img):
        r = eng.execute(np.ascontiguousarray(im))
        if r.landmarks is None:
            rows.append({"group": group, "name": name, "detected": False})
            continue
        px = np.array([[p.x * r.width, p.y * r.height] for p in r.landmarks])
        inv = cv2.invertAffineTransform(m.astype(np.float64))
        back = px @ inv[:, :2].T + inv[:, 2]
        row = {"group": group, "name": name, "detected": True, "shoulder": tilt(px, 11, 12), "hip": tilt(px, 23, 24)}
        if base is None:
            base = back
            exp = expected() * [img.shape[1], img.shape[0]]
            row["officialMeanPx"] = float(np.linalg.norm(back - exp, axis=1).mean())
            trunk = float(np.linalg.norm((base[11] + base[12]) / 2 - (base[23] + base[24]) / 2))
            row["trunkPx"] = trunk
        d = np.linalg.norm(back - base, axis=1)[BODY]
        row.update(meanErrTrunk=float(d.mean() / trunk), maxErrTrunk=float(d.max() / trunk))
        rows.append(row)
    eng.close()
    return {"loadMs": load_ms, "firstMs": first_ms, "ms": ms, "rows": rows, "memory": mem.to_json()}


def summarize(d: dict) -> dict:
    rows = d["rows"]
    o = rows[0]
    out: dict = {"officialExpectedMeanErrorPx": o["officialMeanPx"], "trunkLengthPx": o["trunkPx"], "consistency": {}}
    for g in dict.fromkeys(r["group"] for r in rows[1:]):
        sub = [r for r in rows if r["group"] == g]
        ok = [r for r in sub if r["detected"]]
        out["consistency"][g] = {
            "images": len(sub),
            "detected": len(ok),
            "meanErrorOfTrunk": float(np.mean([r["meanErrTrunk"] for r in ok])) if ok else None,
            "maxErrorOfTrunk": float(np.max([r["maxErrTrunk"] for r in ok])) if ok else None,
        }
    # 반시계 회전 +d → 해부학적 왼쪽(영상 오른쪽)이 d도 올라간다
    for k in ("shoulder", "hip"):
        e = np.array([r[k] - o[k] - float(r["name"]) for r in rows if r["group"] == "rotation" and r["detected"]])
        out[f"{k}TiltVsKnownRotationDeg"] = {
            "n": int(e.size),
            "mae": float(np.abs(e).mean()),
            "rmse": float(np.sqrt((e**2).mean())),
            "bias": float(e.mean()),
            "maxAbs": float(np.abs(e).max()),
        }
    return out


def main() -> None:
    if len(sys.argv) > 1:
        print("RESULT" + json.dumps(worker(sys.argv[1])))
        return
    for v in ("LITE", "FULL"):
        p = subprocess.run(  # noqa: S603 - 고정 인자
            [sys.executable, "-m", "evaluation.pose.run", v],
            capture_output=True,
            text=True,
            encoding="utf-8",
            cwd=AI_ROOT,
        )  # noqa: S603
        line = [x for x in p.stdout.splitlines() if x.startswith("RESULT")]
        if not line:
            raise SystemExit(p.stderr[-2000:])
        d = json.loads(line[0][6:])
        m = summarize(d)
        m["loadMs"], m["firstInferenceMs"] = d["loadMs"], d["firstMs"]
        lat = latency_summary(d["ms"])
        res = EvalResult(
            "pose",
            f"photo-variants-{v.lower()}",
            dataset_ref("pose-static-images", "v1", "ALL"),
            {"variant": v, "runningMode": "IMAGE", "delegate": "CPU", "repeats": 100, "rotations": ROTATIONS},
            m,
            len(d["rows"]),
            model_version=f"{POSE_MODEL_NAME}/{v.lower()}/float16-1",
            model_hash=POSE_MODEL_FILES[v][1],
            latency=lat,
            memory=d["memory"],
            limitations=[
                "사람 1명의 정지 사진 1장과 그 변형이다. 체형·복장·조명·동작 다양성은 재지 못했다",
                "관절 위치의 사람 정답이 없다. 공식 기대 좌표도 모델 출력이다",
                "서버 CPU(IMAGE 모드) 시간이며 브라우저 실시간 추론 시간이 아니다",
            ],
            extra={"rows": d["rows"]},
        )
        print(res.write().name, json.dumps({**m, "latency": lat, "memory": d["memory"]}, indent=1))


if __name__ == "__main__":
    main()
