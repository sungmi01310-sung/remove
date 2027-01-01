"""Synthetic Motion Dataset Generator — 관절 연결 구조를 가진 3D 골격을 회전시켜 카메라로 투영한 2D Landmark 시계열.

실제 사람·MediaPipe 데이터가 아니다(source = SYNTHETIC). 이 데이터로만 학습한 모델은 실제 사람 운동 분류 성능이
검증되지 않았다.

생성 방식
- 참여자 프로필(seed): 키·신체 비율(어깨/엉덩이 폭, 몸통·팔·다리 길이), 동작 속도·진폭 성향, 흔들림
- 순운동학: 골반 → 몸통(기울기·옆굽힘·비틀기) → 어깨 → 팔(굴곡·외전·팔꿈치 굽힘) / 엉덩이 → 다리(굴곡·외전·무릎 굽힘)
- 동작: 반복 주기·속도 변화·시작 위상·유지 시간 무작위, 시작/끝 준비 구간(Transition)
- 카메라: 정면/측면(yaw ±15° 흔들림), 거리·초점(약한 원근), 화면 크기·위치·기울기, 픽셀 잡음, 측면 반대쪽 관절 가시성
  저하
- 기록: 가변 FPS(15/24/30 ± 지터), 짧은 미검출 구간, 드문 프레임 누락
모든 운동 클래스를 정면·측면에서 생성해 모델이 촬영 방향을 정답 단서로 학습하지 않게 한다.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

GENERATOR_VERSION = "1.0.0"

# 학습 클래스별 세부 유형
CLASS_SUBTYPES: dict[str, tuple[str, ...]] = {
    "ELBOW_FLEXION_EXTENSION": ("ELBOW_FLEXION",),
    "KNEE_FLEXION_EXTENSION": ("SEATED_KNEE_EXTENSION",),
    "LATERAL_ARM_RAISE": ("LATERAL_RAISE",),
    "IDLE": ("STAND_STILL", "SIT_STILL"),
    "OTHER_MOTION": ("MARCH", "TORSO_TWIST", "SIDE_BEND", "FORWARD_REACH", "SQUAT"),
}
# 학습에 넣지 않는 미지원 동작(Unknown 평가 전용)
UNKNOWN_SUBTYPES: tuple[str, ...] = ("ARM_CIRCLES", "JUMPING_JACKS", "HIP_ABDUCTION", "WAVE")
# STEP 20(syn-v0.2.0~): Unknown 판정 방법과 기준은 위 4종(개발용)으로만 정하고, 아래 6종은 마지막 평가에만 쓴다
UNKNOWN_TEST_SUBTYPES: tuple[str, ...] = (
    "OVERHEAD_PRESS",
    "LUNGE",
    "HEEL_RAISE",
    "SHOULDER_SHRUG",
    "ALTERNATING_PUNCH",
    "HIP_EXTENSION",
)
VIEWS = ("FRONT", "LEFT_SIDE", "RIGHT_SIDE")
SIZES = ((1280, 720), (1920, 1080), (640, 480), (720, 1280))


@dataclass(frozen=True)
class Profile:
    participant_id: str
    height: float
    shoulder_w: float
    hip_w: float
    torso: float
    upper_arm: float
    forearm: float
    thigh: float
    shank: float
    tempo: float
    amplitude: float
    sway: float


def make_profile(participant_id: str, rng: np.random.Generator) -> Profile:
    h = float(rng.uniform(1.5, 1.9))

    def r(base: float) -> float:
        return float(base * h * rng.uniform(0.92, 1.08))

    return Profile(
        participant_id,
        h,
        r(0.23),
        r(0.17),
        r(0.30),
        r(0.17),
        r(0.15),
        r(0.245),
        r(0.245),
        float(rng.uniform(0.75, 1.3)),
        float(rng.uniform(0.85, 1.1)),
        float(rng.uniform(0.5, 1.5)),
    )


def _rep_profile(u: float, hold: float) -> float:
    """한 주기 u∈[0,1): 휴식 → 코사인 상승 → 유지 → 코사인 하강. 반환 0~1."""
    rest = 0.15
    up = (1.0 - rest - hold) / 2.0
    if u < rest:
        return 0.0
    u -= rest
    if u < up:
        return (1 - math.cos(math.pi * u / up)) / 2
    u -= up
    if u < hold:
        return 1.0
    u -= hold
    return max(0.0, (1 + math.cos(math.pi * min(u / up, 1.0))) / 2)


class _Schedule:
    """반복 주기 시퀀스(반복마다 속도 ±15%, 시작 위상 무작위)."""

    def __init__(self, rng: np.random.Generator, base_period: float, active_ms: float, hold: float) -> None:
        self.edges = [0.0]
        self.holds = []
        t = -float(rng.uniform(0, 0.3)) * base_period
        self.edges = [t]
        while t < active_ms + base_period:
            t += base_period * float(rng.uniform(0.85, 1.15))
            self.edges.append(t)
            self.holds.append(float(np.clip(hold + rng.normal(0, 0.05), 0.05, 0.45)))

    def value(self, t: float) -> float:
        i = int(np.searchsorted(self.edges, t, side="right") - 1)
        i = max(0, min(i, len(self.edges) - 2))
        a, b = self.edges[i], self.edges[i + 1]
        return _rep_profile((t - a) / (b - a), self.holds[i])


def _dir(flex: float, abd: float, out: float) -> np.ndarray:
    """기본 아래 방향(0,-1,0)에서 굴곡(앞 +z)·외전(바깥 out·x)."""
    return np.array([out * math.sin(abd), -math.cos(abd) * math.cos(flex), math.cos(abd) * math.sin(flex)])


def _bend(d: np.ndarray, toward: np.ndarray, ang: float) -> np.ndarray:
    b = toward - np.dot(toward, d) * d
    nb = np.linalg.norm(b)
    b = b / nb if nb > 1e-6 else np.array([0.0, -1.0, 0.0])
    return math.cos(ang) * d + math.sin(ang) * b


def skeleton(p: Profile, pose: dict) -> np.ndarray:
    """pose(라디안) → 33×3 몸 좌표(x: 대상자 왼쪽 +, y: 위 +, z: 앞 +)."""
    seated = pose.get("seated", False)
    foot = 0.04 * p.height
    y_hip = (p.shank + foot) if seated else (p.thigh + p.shank + foot)
    y_hip -= pose.get("hip_drop", 0.0)
    P = np.array([0.0, y_hip, 0.0])
    lean, bend, twist = pose.get("lean", 0.0), pose.get("bend", 0.0), pose.get("twist", 0.0)
    up = np.array([-math.sin(bend), math.cos(bend) * math.cos(lean), math.cos(bend) * math.sin(lean)])
    S = P + p.torso * up
    right_axis = np.array([math.cos(twist), 0.0, -math.sin(twist)])  # 대상자 왼쪽 방향(+x) 회전
    fwd = np.array([math.sin(twist), 0.0, math.cos(twist)])
    J = np.zeros((33, 3))
    hips = {"L": P + right_axis * 0 + np.array([p.hip_w / 2, 0, 0]), "R": P - np.array([p.hip_w / 2, 0, 0])}
    sh = {
        "L": S + right_axis * p.shoulder_w / 2 + pose.get("shrug", 0.0) * up,
        "R": S - right_axis * p.shoulder_w / 2 + pose.get("shrug", 0.0) * up,
    }
    idx = {"L": (11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31), "R": (12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32)}
    for side, out in (("L", 1.0), ("R", -1.0)):
        s_i, e_i, w_i, pk, ix, th, h_i, k_i, a_i, he, fi = idx[side]
        d = _dir(pose.get(f"{side}_flex", 0.0), pose.get(f"{side}_abd", 0.0), out)
        # 몸통 비틀기를 팔 방향에 반영
        d = np.array(
            [d[0] * math.cos(twist) + d[2] * math.sin(twist), d[1], -d[0] * math.sin(twist) + d[2] * math.cos(twist)]
        )
        E = sh[side] + p.upper_arm * d
        fa = _bend(d, fwd + np.array([0, 0.2, 0]), pose.get(f"{side}_elbow", 0.1))
        Wr = E + p.forearm * fa
        J[s_i], J[e_i], J[w_i] = sh[side], E, Wr
        for k, off in ((pk, 0.07), (ix, 0.08), (th, 0.05)):
            J[k] = Wr + fa * off * p.height + right_axis * out * (0.01 if k == th else -0.01) * p.height
        hip_flex = pose.get(f"{side}_hip_flex", math.pi / 2 if seated else 0.0)
        dl = _dir(hip_flex, pose.get(f"{side}_hip_abd", 0.0), out)
        K = hips[side] + p.thigh * dl
        sk = _bend(dl, np.array([0.0, -0.3, -1.0]), pose.get(f"{side}_knee", math.pi / 2 if seated else 0.05))
        A = K + p.shank * sk
        J[h_i], J[k_i], J[a_i] = hips[side], K, A
        J[he] = A + np.array([0, -0.03, -0.04]) * p.height
        J[fi] = A + np.array([0, -0.04, 0.12]) * p.height
    N = S + 0.05 * p.height * up
    nose = N + 0.07 * p.height * up + 0.05 * p.height * fwd
    J[0] = nose
    for i, (dx, dy) in zip(
        range(1, 11),
        (
            (0.015, 0.02),
            (0.03, 0.02),
            (0.045, 0.02),
            (-0.015, 0.02),
            (-0.03, 0.02),
            (-0.045, 0.02),
            (0.07, 0.0),
            (-0.07, 0.0),
            (0.02, -0.03),
            (-0.02, -0.03),
        ),
        strict=True,
    ):
        J[i] = nose + right_axis * dx * p.height + up * dy * p.height - fwd * (0.03 * p.height if i in (7, 8) else 0.0)
    return J


def _pose_at(
    label: str, subtype: str, side: str, seated: bool, v: float, t: float, p: Profile, amp: dict, rng_phase: float
) -> dict:
    """v = 현재 반복 진행도(0~1, 준비 구간에서는 0). 라디안."""
    d2r = math.pi / 180
    breath = 0.01 * math.sin(2 * math.pi * t / 4000.0 + rng_phase)
    sway = p.sway * 1.5 * d2r * math.sin(2 * math.pi * t / 3100.0 + rng_phase)
    pose: dict = {
        "seated": seated,
        "lean": sway * 0.5 + breath,
        "bend": sway * 0.3,
        "L_elbow": 0.15,
        "R_elbow": 0.15,
        "L_flex": 0.05,
        "R_flex": 0.05,
    }
    if seated:
        pose.update({"L_elbow": 1.2, "R_elbow": 1.2, "L_flex": 0.4, "R_flex": 0.4})  # 손을 허벅지 위
    sides = ("L", "R") if side == "BOTH" else (("L",) if side == "LEFT" else ("R",))
    if subtype == "ELBOW_FLEXION":
        for s in sides:
            pose[f"{s}_flex"] = amp["shoulder"] * d2r
            pose[f"{s}_elbow"] = (amp["base"] + amp["range"] * v) * d2r
    elif subtype == "LATERAL_RAISE":
        for s in sides:
            pose[f"{s}_abd"] = (amp["base"] + amp["range"] * v) * d2r
            pose[f"{s}_elbow"] = amp["elbow"] * d2r
            pose[f"{s}_flex"] = 0.05
    elif subtype == "SEATED_KNEE_EXTENSION":
        for s in sides:
            pose[f"{s}_knee"] = (90 - amp["range"] * v) * d2r
    elif subtype in ("STAND_STILL", "SIT_STILL"):
        for s in ("L", "R"):
            pose[f"{s}_flex"] += 2 * d2r * math.sin(2 * math.pi * t / 5300.0 + rng_phase + (0 if s == "L" else 1))
    elif subtype == "MARCH":
        lift = v if (int(t // 1) % 2 == 0) else 0.0
        alt = math.sin(2 * math.pi * t / (amp["period"]))
        pose["L_hip_flex"] = max(0.0, alt) * 60 * d2r
        pose["L_knee"] = max(0.0, alt) * 70 * d2r + 0.05
        pose["R_hip_flex"] = max(0.0, -alt) * 60 * d2r
        pose["R_knee"] = max(0.0, -alt) * 70 * d2r + 0.05
        pose["L_flex"] = max(0.0, -alt) * 25 * d2r
        pose["R_flex"] = max(0.0, alt) * 25 * d2r
        _ = lift
    elif subtype == "TORSO_TWIST":
        pose["twist"] = (2 * v - 1) * amp["range"] * 0.5 * d2r if v > 0 else 0.0
        pose["L_elbow"] = pose["R_elbow"] = 1.4
        pose["L_flex"] = pose["R_flex"] = 0.6
    elif subtype == "SIDE_BEND":
        pose["bend"] = (1 if amp["dir"] > 0 else -1) * amp["range"] * 0.6 * v * d2r
    elif subtype == "FORWARD_REACH":
        for s in ("L", "R"):
            pose[f"{s}_flex"] = (5 + 85 * v) * d2r
            pose[f"{s}_elbow"] = 0.15
    elif subtype == "SQUAT":
        depth = 70 * v * d2r
        pose["hip_drop"] = (1 - math.cos(depth)) * p.thigh * 0.9
        for s in ("L", "R"):
            pose[f"{s}_hip_flex"] = depth
            pose[f"{s}_knee"] = 2 * depth * 0.9 + 0.05
            pose[f"{s}_flex"] = depth * 0.8
        pose["lean"] = depth * 0.45
    elif subtype == "ARM_CIRCLES":
        ph = 2 * math.pi * t / amp["period"]
        for s in ("L", "R"):
            pose[f"{s}_abd"] = (80 + 25 * math.sin(ph)) * d2r
            pose[f"{s}_flex"] = (25 * math.cos(ph)) * d2r
    elif subtype == "JUMPING_JACKS":
        for s in ("L", "R"):
            pose[f"{s}_abd"] = (10 + 150 * v) * d2r
            pose[f"{s}_hip_abd"] = 18 * v * d2r
        pose["hip_drop"] = -0.05 * p.height * math.sin(math.pi * v)
    elif subtype == "HIP_ABDUCTION":
        s = sides[0]
        pose[f"{s}_hip_abd"] = 35 * v * d2r
    elif subtype == "WAVE":
        s = sides[0]
        pose[f"{s}_abd"] = 120 * d2r * min(1.0, v * 3)
        pose[f"{s}_elbow"] = (40 + 30 * math.sin(2 * math.pi * t / 700.0)) * d2r * min(1.0, v * 3)
    elif subtype == "OVERHEAD_PRESS":
        for s in ("L", "R"):
            pose[f"{s}_abd"] = (75 + 90 * v) * d2r
            pose[f"{s}_elbow"] = (110 - 100 * v) * d2r
    elif subtype == "LUNGE":
        front, back = sides[0], "R" if sides[0] == "L" else "L"
        pose[f"{front}_hip_flex"], pose[f"{front}_knee"] = 65 * v * d2r, 85 * v * d2r + 0.05
        pose[f"{back}_hip_flex"], pose[f"{back}_knee"] = -20 * v * d2r, 70 * v * d2r + 0.05
        pose["hip_drop"] = (1 - math.cos(65 * v * d2r)) * p.thigh
    elif subtype == "HEEL_RAISE":
        pose["hip_drop"] = -0.05 * p.height * v
    elif subtype == "SHOULDER_SHRUG":
        pose["shrug"] = 0.035 * p.height * v
    elif subtype == "ALTERNATING_PUNCH":
        alt = math.sin(2 * math.pi * t / amp["period"])
        for s, e in (("L", max(0.0, alt)), ("R", max(0.0, -alt))):
            pose[f"{s}_flex"] = (35 + 50 * e) * d2r
            pose[f"{s}_elbow"] = (115 - 105 * e) * d2r
    elif subtype == "HIP_EXTENSION":
        pose[f"{sides[0]}_hip_flex"] = -30 * v * d2r
    return pose


def _project(J: np.ndarray, view: str, cam: dict) -> np.ndarray:
    yaw = cam["yaw"]
    if view == "LEFT_SIDE":
        yaw += -math.pi / 2
    elif view == "RIGHT_SIDE":
        yaw += math.pi / 2
    c, s = math.cos(yaw), math.sin(yaw)
    x = J[:, 0] * c + J[:, 2] * s
    z = -J[:, 0] * s + J[:, 2] * c
    y = J[:, 1]
    depth = cam["distance"] - z
    u = cam["f"] * x / depth
    v = cam["f"] * (y - cam["y_mid"]) / depth
    cr, sr = math.cos(cam["roll"]), math.sin(cam["roll"])
    u, v = u * cr - v * sr, u * sr + v * cr
    px = cam["cx"] + u
    py = cam["cy"] - v
    return np.stack([px / cam["W"], py / cam["H"], -z / cam["distance"]], axis=1)


def _visibility(view: str, rng: np.random.Generator, n: int) -> np.ndarray:
    vis = rng.uniform(0.85, 1.0, size=n)
    if view != "FRONT":
        far = list(range(12, 33, 2)) if view == "LEFT_SIDE" else list(range(11, 33, 2))
        far = [i for i in far if i >= 11]
        vis[far] = rng.uniform(0.25, 0.75, size=len(far))
    return vis


def generate_recording(
    rng: np.random.Generator,
    profile: Profile,
    label: str,
    subtype: str,
    recording_id: str,
    view: str | None = None,
    duration_s: float | None = None,
) -> dict:
    view = view or str(rng.choice(VIEWS))
    if subtype in ("SEATED_KNEE_EXTENSION", "SIT_STILL"):
        seated = True
    elif subtype in ("ELBOW_FLEXION", "LATERAL_RAISE", "TORSO_TWIST", "FORWARD_REACH"):
        seated = bool(rng.random() < 0.4)
    else:
        seated = False
    if subtype in ("ELBOW_FLEXION", "LATERAL_RAISE", "WAVE"):
        side = str(rng.choice(["LEFT", "RIGHT", "BOTH"])) if subtype != "WAVE" else str(rng.choice(["LEFT", "RIGHT"]))
    elif subtype in ("SEATED_KNEE_EXTENSION", "HIP_ABDUCTION", "LUNGE", "HIP_EXTENSION"):
        side = str(rng.choice(["LEFT", "RIGHT"]))
    else:
        side = "BOTH"
    duration = float(duration_s or rng.uniform(10.0, 18.0)) * 1000.0
    pre = float(rng.uniform(1000, 2500))
    post = float(rng.uniform(1000, 2000))
    active_end = duration - post
    base_period = float(rng.uniform(2200, 3800)) / profile.tempo
    sched = _Schedule(rng, base_period, active_end - pre, float(rng.uniform(0.1, 0.3)))
    a = profile.amplitude
    amp = {
        "base": float(rng.uniform(5, 15)),
        "range": float(rng.uniform(95, 135)) * a
        if subtype == "ELBOW_FLEXION"
        else float(rng.uniform(75, 100)) * a
        if subtype == "LATERAL_RAISE"
        else float(rng.uniform(60, 80)) * a
        if subtype == "SEATED_KNEE_EXTENSION"
        else float(rng.uniform(25, 40)) * a,
        "shoulder": float(rng.uniform(0, 15)),
        "elbow": float(rng.uniform(5, 15)),
        "period": float(rng.uniform(1500, 2600)) / profile.tempo,
        "dir": float(rng.choice([-1, 1])),
    }
    W, H = SIZES[int(rng.integers(len(SIZES)))]
    distance = float(rng.uniform(2.5, 4.0))
    fill = float(rng.uniform(0.55, 0.85))
    body_h = profile.height * (0.75 if seated else 1.0)
    f = fill * H * distance / body_h
    cam = {
        "yaw": float(rng.uniform(-15, 15)) * math.pi / 180,
        "roll": float(rng.uniform(-3, 3)) * math.pi / 180,
        "distance": distance,
        "f": f,
        "y_mid": body_h / 2,
        "cx": W / 2 + float(rng.uniform(-0.12, 0.12)) * W,
        "cy": H / 2 + float(rng.uniform(-0.06, 0.06)) * H,
        "W": W,
        "H": H,
    }
    fps = float(rng.choice([15.0, 24.0, 30.0]))
    noise_px = float(rng.uniform(0.5, 3.0))
    phase = float(rng.uniform(0, 2 * math.pi))
    nopose_runs = []
    if rng.random() < 0.3:
        s0 = float(rng.uniform(0, duration - 600))
        nopose_runs.append((s0, s0 + float(rng.uniform(100, 400))))
    frames = []
    t = 0.0
    i = 0
    vis_base = _visibility(view, rng, 33)
    while t <= duration:
        if rng.random() < 0.01:  # 드문 프레임 누락
            t += 1000.0 / fps * float(rng.uniform(2, 4))
            continue
        active = pre <= t <= active_end
        v = sched.value(t - pre) if active else 0.0
        pose = _pose_at(label, subtype, side, seated, v, t, profile, amp, phase)
        nopose = any(a0 <= t <= a1 for a0, a1 in nopose_runs)
        if nopose:
            norm = None
        else:
            J = skeleton(profile, pose)
            proj = _project(J, view, cam)
            proj[:, 0] += rng.normal(0, noise_px / W, 33)
            proj[:, 1] += rng.normal(0, noise_px / H, 33)
            vis = np.clip(vis_base + rng.normal(0, 0.03, 33), 0, 1)
            pres = np.clip(vis + 0.05, 0, 1)
            norm = [
                [
                    round(float(proj[k, 0]), 6),
                    round(float(proj[k, 1]), 6),
                    round(float(proj[k, 2]), 6),
                    round(float(vis[k]), 4),
                    round(float(pres[k]), 4),
                ]
                for k in range(33)
            ]
        frames.append(
            {
                "frameIndex": i,
                "relativeTimeMs": round(t, 3),
                "sourceMediaTimeMs": None,
                "inferenceDurationMs": 0.0,
                "frameWidth": W,
                "frameHeight": H,
                "detectedPoseCount": 0 if norm is None else 1,
                "normalized": norm,
                "world": None,
                "qualityFlags": ["NO_POSE"] if norm is None else [],
            }
        )
        i += 1
        t += 1000.0 / fps * float(rng.uniform(0.85, 1.15))
    return {
        "recordingId": recording_id,
        "label": label,
        "subtype": subtype,
        "bodySide": side,
        "captureView": view,
        "posture": "SEATED" if seated else "STANDING",
        "activeStartMs": round(pre, 3),
        "activeEndMs": round(active_end, 3),
        "nominalFps": fps,
        "frames": frames,
    }
