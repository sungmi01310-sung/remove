"""STEP 10 관절 각도 TS/Python 일치(parity) Fixture.

  python scripts/export_angle_parity_fixture.py           # 파일 갱신
  python scripts/export_angle_parity_fixture.py --check   # 커밋된 파일과 다르면 exit 1 (테스트·CI)

출력: packages/shared-types/contracts/fixtures/exercise-angle-parity.json
- 입력은 결정적 난수(seed 고정)로 만든 합성 normalized 좌표다(실제 사람·MediaPipe 좌표 아님).
- 기대값은 서버 엔진 함수(compute_joint_angles)를 그대로 실행한 값이다.
- 프론트엔드 실시간 미리보기(features/pose-estimation/utils/joint-angle.ts)가 같은 입력에서
  같은 각도·같은 무효 사유를 내는지 프론트엔드 테스트가 확인한다.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "packages" / "shared-types" / "contracts" / "fixtures" / "exercise-angle-parity.json"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.analysis.exercise.constants import ANGLE_REASON_NAMES  # noqa: E402
from app.analysis.exercise.joint_angles import compute_joint_angles  # noqa: E402
from app.analysis.exercise.registry import DEMO_DEFINITION_SNAPSHOTS, demo_definition  # noqa: E402
from app.preprocessing.landmark_reader import parse_batches  # noqa: E402

SEED = 20270110
SIZES = [(1280, 720), (720, 1280), (640, 480), (1920, 1080)]


def _r(v: float) -> float:
    return round(float(v), 6)


def _cases(exercise: str, side: str, rng: np.random.Generator) -> list[dict[str, Any]]:
    """(설명, W, H, landmarks | None). 측정 관절 3개만 바꾸고 나머지는 화면 중앙."""
    cols = DEMO_DEFINITION_SNAPSHOTS[exercise]["requiredLandmarks"][side]
    out: list[dict[str, Any]] = []

    def base(vis: float = 0.95, pres: float | None = 0.95) -> list[list[float | None]]:
        return [[0.5, 0.5, -0.1, vis, pres] for _ in range(33)]

    def put(lm: list[list[float | None]], pts: list[tuple[float, float]], vis: list[float] | None = None) -> None:
        for k, (x, y) in enumerate(pts):
            lm[cols[k]] = [_r(x), _r(y), -0.1, _r(vis[k]) if vis else 0.95, 0.95]

    for k in range(8):  # 무작위 자세 · 여러 종횡비
        w, h = SIZES[k % len(SIZES)]
        lm = base()
        pts = [(rng.uniform(0.05, 0.95), rng.uniform(0.05, 0.95)) for _ in range(3)]
        put(lm, pts, [float(rng.uniform(0.55, 1.0)) for _ in range(3)])
        out.append({"label": f"random_{k}", "w": w, "h": h, "lm": lm})
    # 거의 일직선(내부각 ≈ 180°)·접힘(≈ 0°): atan2 안정성
    lm = base()
    put(lm, [(0.5, 0.2), (0.5, 0.5), (0.500001, 0.8)])
    out.append({"label": "near_straight", "w": 1280, "h": 720, "lm": lm})
    lm = base()
    put(lm, [(0.5, 0.2), (0.5, 0.5), (0.51, 0.21)])
    out.append({"label": "near_folded", "w": 1280, "h": 720, "lm": lm})
    # visibility·presence 값 없음(null) → 조건 적용 안 함(유효)
    lm = base(vis=0.95)
    put(lm, [(0.4, 0.3), (0.5, 0.5), (0.7, 0.55)])
    for c in cols:
        lm[c][3] = None
        lm[c][4] = None
    out.append({"label": "visibility_null", "w": 1280, "h": 720, "lm": lm})
    # 저가시성
    lm = base()
    put(lm, [(0.4, 0.3), (0.5, 0.5), (0.7, 0.55)], [0.95, 0.3, 0.95])
    out.append({"label": "low_visibility", "w": 1280, "h": 720, "lm": lm})
    # 화면 밖
    lm = base()
    put(lm, [(0.4, 0.3), (0.5, 0.5), (1.05, 0.55)])
    out.append({"label": "out_of_frame", "w": 1280, "h": 720, "lm": lm})
    # 짧은 벡터(< minVectorLengthRatio · min(W, H) = 0.02 · 720 = 14.4 px)
    lm = base()
    put(lm, [(0.4, 0.3), (0.5, 0.5), (0.505, 0.505)])
    out.append({"label": "short_vector", "w": 1280, "h": 720, "lm": lm})
    # 사람 미검출
    out.append({"label": "no_pose", "w": 1280, "h": 720, "lm": None})
    return out


def build() -> dict[str, Any]:
    rng = np.random.default_rng(SEED)
    groups = []
    for exercise in sorted(DEMO_DEFINITION_SNAPSHOTS):
        d = demo_definition(exercise)
        for side in ("LEFT", "RIGHT"):
            cases = _cases(exercise, side, rng)
            frames = [
                {
                    "frameIndex": i,
                    "relativeTimeMs": i * 33.0,
                    "sourceMediaTimeMs": None,
                    "inferenceDurationMs": 9.0,
                    "frameWidth": c["w"],
                    "frameHeight": c["h"],
                    "detectedPoseCount": 0 if c["lm"] is None else 1,
                    "normalized": c["lm"],
                    "world": None,
                    "qualityFlags": ["NO_POSE"] if c["lm"] is None else [],
                }
                for i, c in enumerate(cases)
            ]
            batch = {
                "schemaVersion": "1.0",
                "batchId": "00000000-0000-4000-8000-000000000001",
                "sequenceNumber": 1,
                "segmentIndex": 0,
                "firstTimestampMs": 0.0,
                "lastTimestampMs": frames[-1]["relativeTimeMs"],
                "frameCount": len(frames),
                "frames": frames,
            }
            fa = parse_batches([(1, json.dumps(batch).encode())], 100_000)
            series = compute_joint_angles(fa, d, side)  # type: ignore[arg-type]
            items = []
            for i, c in enumerate(cases):
                ok = int(series.reason[i]) == 0
                items.append(
                    {
                        "label": c["label"],
                        "frameWidth": c["w"],
                        "frameHeight": c["h"],
                        # 측정 관절 3개(A, B, C)의 normalized 튜플. 나머지 30개는 FILLER_LANDMARK. null = 사람 미검출
                        "joints": None if c["lm"] is None else [c["lm"][j] for j in d.required_landmarks[side]],
                        "expectedInteriorAngle": float(series.interior[i]) if ok else None,
                        "expectedPrimaryAngle": float(series.primary[i]) if ok else None,
                        "expectedReason": "OK" if ok else ANGLE_REASON_NAMES[int(series.reason[i])],
                    }
                )
            groups.append(
                {
                    "exerciseType": exercise,
                    "side": side,
                    "primaryMetric": d.primary_metric,
                    "requiredLandmarks": list(d.required_landmarks[side]),
                    "minVisibility": d.min_visibility,
                    "minPresence": d.min_presence,
                    "minVectorLengthRatio": d.min_vector_length_ratio,
                    "cases": items,
                }
            )
    return {
        "description": "STEP 10 관절 각도 TS/Python parity Fixture. 합성 좌표(seed 고정), 기대값은 서버 compute_joint_angles 결과.",
        "seed": SEED,
        "tolerance": 1e-9,
        "fillerLandmark": [0.5, 0.5, -0.1, 0.95, 0.95],
        "groups": groups,
    }


def _same(a: object, b: object, tol: float = 1e-9) -> bool:
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_same(a[k], b[k], tol) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_same(x, y, tol) for x, y in zip(a, b, strict=True))
    if isinstance(a, float) or isinstance(b, float):
        return isinstance(a, (int, float)) and isinstance(b, (int, float)) and abs(a - b) <= tol
    return a == b


def main() -> int:
    text = json.dumps(build(), ensure_ascii=False, indent=1) + "\n"
    if "--check" in sys.argv:
        # 플랫폼(NumPy SIMD 빌드)에 따라 마지막 자릿수가 다를 수 있어 구조는 정확히, 각도는 허용 오차로 비교
        if not OUT.exists() or not _same(json.loads(OUT.read_text(encoding="utf-8")), json.loads(text)):
            print(f"out of date: {OUT}")
            return 1
        print("up to date")
        return 0
    OUT.write_bytes(text.encode("utf-8"))
    print(f"wrote {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
