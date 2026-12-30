"""Train 전용 Data Augmentation — Recording(원본 좌표·타임스탬프) 단위로 적용한 뒤 Feature를 처음부터 다시 계산한다.

좌표만 바꾸고 각도·속도를 그대로 두는 불일치를 피하기 위해 Feature 공간이 아니라 좌표 공간에서 변형한다.
파생 Recording은 원본의 participantId·parentSampleId를 그대로 유지한다(그룹 보존 — 테스트로 검증).
Validation·Test에는 적용하지 않는다(build_split이 split=="train"일 때만 호출).

지원(설정 파일의 확률·강도·seed로 제어)
- coordinateNoise: 픽셀 가우시안 잡음      - timeScale: 타임스탬프 배율(속도 변화) → 속도 Feature는 재계산으로 반영
- translation: 화면 내 작은 평행 이동     - scale: 화면 중심 기준 균일 배율
- frameDropout: 짧은 연속 프레임 제거      - temporalShift: 시작 부분 잘라내기
- horizontalFlip: x → 1−x 와 함께 좌우 Landmark 인덱스 교환, bodySide·captureView 교환(라벨 의미 불변)
- rotation: 화면 중심 기준 작은 회전(±deg)
"""

from __future__ import annotations

import copy
import math

import numpy as np

# MediaPipe 33점 좌우 교환 표
FLIP_INDEX = [
    0,
    4,
    5,
    6,
    1,
    2,
    3,
    8,
    7,
    10,
    9,
    12,
    11,
    14,
    13,
    16,
    15,
    18,
    17,
    20,
    19,
    22,
    21,
    24,
    23,
    26,
    25,
    28,
    27,
    30,
    29,
    32,
    31,
]
SIDE_SWAP = {
    "LEFT": "RIGHT",
    "RIGHT": "LEFT",
    "BOTH": "BOTH",
    "LEFT_SIDE": "RIGHT_SIDE",
    "RIGHT_SIDE": "LEFT_SIDE",
    "FRONT": "FRONT",
}


def _xy_transform(frames: list[dict], fn) -> None:  # type: ignore[no-untyped-def]
    for f in frames:
        n = f.get("normalized")
        if n is None:
            continue
        w, h = float(f["frameWidth"]), float(f["frameHeight"])
        for lm in n:
            x, y = fn(lm[0] * w, lm[1] * h, w, h)
            lm[0], lm[1] = round(x / w, 6), round(y / h, 6)


def augment_recording(rec: dict, cfg: dict, rng: np.random.Generator, copy_index: int) -> dict:
    out = copy.deepcopy(rec)
    frames = out["frames"]
    applied: list[str] = []

    def on(name: str) -> bool:
        c = cfg.get(name) or {}
        return bool(c.get("enabled", False)) and rng.random() < float(c.get("probability", 0.0))

    if on("horizontalFlip"):
        for f in frames:
            if f.get("normalized") is not None:
                n = f["normalized"]
                f["normalized"] = [[round(1.0 - n[k][0], 6), n[k][1], n[k][2], n[k][3], n[k][4]] for k in FLIP_INDEX]
        out["bodySide"] = SIDE_SWAP.get(out["bodySide"], out["bodySide"])
        out["captureView"] = SIDE_SWAP.get(out["captureView"], out["captureView"])
        applied.append("horizontalFlip")
    if on("rotation"):
        deg = float(rng.uniform(-1, 1)) * float(cfg["rotation"]["maxDegrees"])
        c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
        _xy_transform(
            frames,
            lambda x, y, w, h: (w / 2 + (x - w / 2) * c - (y - h / 2) * s, h / 2 + (x - w / 2) * s + (y - h / 2) * c),
        )
        applied.append("rotation")
    if on("scale"):
        k = float(rng.uniform(1 - cfg["scale"]["maxRatio"], 1 + cfg["scale"]["maxRatio"]))
        _xy_transform(frames, lambda x, y, w, h: (w / 2 + (x - w / 2) * k, h / 2 + (y - h / 2) * k))
        applied.append("scale")
    if on("translation"):
        dx = float(rng.uniform(-1, 1)) * cfg["translation"]["maxRatio"]
        dy = float(rng.uniform(-1, 1)) * cfg["translation"]["maxRatio"]
        _xy_transform(frames, lambda x, y, w, h: (x + dx * w, y + dy * h))
        applied.append("translation")
    if on("coordinateNoise"):
        sd = float(cfg["coordinateNoise"]["stdPx"])
        _xy_transform(frames, lambda x, y, w, h: (x + rng.normal(0, sd), y + rng.normal(0, sd)))
        applied.append("coordinateNoise")
    if on("timeScale"):
        k = float(rng.uniform(1 - cfg["timeScale"]["maxRatio"], 1 + cfg["timeScale"]["maxRatio"]))
        for f in frames:
            f["relativeTimeMs"] = round(f["relativeTimeMs"] * k, 3)
        for key in ("activeStartMs", "activeEndMs"):
            if out.get(key) is not None:
                out[key] = round(out[key] * k, 3)
        applied.append("timeScale")
    if on("temporalShift"):
        cut = float(rng.uniform(0, cfg["temporalShift"]["maxMs"]))
        frames[:] = [f for f in frames if f["relativeTimeMs"] >= frames[0]["relativeTimeMs"] + cut]
        applied.append("temporalShift")
    if on("frameDropout") and len(frames) > 20:
        n_drop = int(rng.integers(1, int(cfg["frameDropout"]["maxConsecutive"]) + 1))
        st = int(rng.integers(1, len(frames) - n_drop - 1))
        del frames[st : st + n_drop]
        applied.append("frameDropout")
    for i, f in enumerate(frames):
        f["frameIndex"] = i
    out["sampleId"] = f"{rec['sampleId']}-AUG{copy_index:02d}"
    out["augmentation"] = applied
    out["frameCount"] = len(frames)
    # 그룹 키는 원본 그대로
    out["pseudonymousParticipantId"] = rec["pseudonymousParticipantId"]
    out["recordingId"] = rec["recordingId"]
    out["parentSampleId"] = rec["parentSampleId"]
    return out
