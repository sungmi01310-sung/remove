"""Synthetic 보행 생성기(문서 92 §Synthetic) — 알고리즘 검증용. 실제 사람 보행 데이터가 아니다.

A. Analytical Signal Fixture: analytical_signal() — 주기가 알려진 수학 시계열(합성 Harmonic 포함 가능).
B. Synthetic Landmark Sequence: generate() — 측면에서 본 2D 하체 운동학 모델로 STEP 08 형식 33점 좌표를 만든다.

모델(픽셀, y 아래쪽 +, 몸통 길이 L):
    골반 중심 x = x0 + directionSign·v·t (정지 구간 v=0), 높이는 보행 주기에 따라 작게 오르내림.
    한 발 주기(Stride 주기 T, 반대 발은 위상 +0.5 — 좌우 Step 시간 비율 조절 가능):
      Stance [0, s·T): 발이 지면에 고정 → 신체 상대 뒤꿈치 위치가 v로 뒤로 이동.
                       말기(heel-off)에는 뒤꿈치가 들리고 발끝은 고정.
      Swing  [s·T, T): 발이 Min-jerk 궤적으로 다음 접지 위치까지 이동, 높이 h·sin(πτ).
    실제 이벤트(Synthetic 정답): INITIAL_CONTACT = 발이 지면에 닿는 시각(φ=0), FOOT_OFF = 발끝이 떨어지는 시각(φ=s).
    Zeni 방식 Proxy는 정의상 이 시각과 정확히 같지 않다(최대 전방 위치는 접지 직전) — 평가에서 시간 오차로 측정한다.
    무릎·골반·발목은 2-link 역기구학(대퇴·하퇴 길이 L)으로 계산한다.

조건: 일정/불규칙 주기, 좌우 Step 시간 차이, 저 FPS·지터·프레임 누락, 좌표 노이즈, 순간 Spike, 짧은/긴 미검출,
한쪽 발 가림, 방향 전환, 정지, 시작·끝이 잘린 주기, 좌우 반전(영상 x 반전), 종횡비 변화.
seed와 설정을 결과에 기록한다.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray

from app.analysis.gait.constants import SIDE_LANDMARKS
from app.preprocessing.landmark_reader import LANDMARK_COUNT, FrameArrays

FloatArray = NDArray[np.float64]


def analytical_signal(
    duration_s: float,
    interval_ms: float,
    freq_hz: float,
    harmonic_ratio: float = 0.0,
    noise: float = 0.0,
    seed: int = 0,
) -> tuple[FloatArray, FloatArray]:
    """x(t) = sin(2πft) + harmonicRatio·sin(4πft) + 잡음. 반환 (t ms, x)."""
    rng = np.random.default_rng(seed)
    t = np.arange(0.0, duration_s * 1000.0, interval_ms)
    ts = t / 1000.0
    x = np.sin(2 * np.pi * freq_hz * ts) + harmonic_ratio * np.sin(4 * np.pi * freq_hz * ts)
    if noise:
        x = x + rng.normal(0, noise, t.size)
    return t, x


@dataclass(frozen=True)
class SyntheticGaitConfig:
    seed: int = 20270112
    duration_s: float = 8.0
    fps: float = 30.0
    fps_jitter: float = 0.05
    frame_drop_rate: float = 0.0
    width: int = 1280
    height: int = 720
    direction: str = "IMAGE_LEFT_TO_RIGHT"
    capture_view: str = "LEFT_SIDE"
    torso_px: float = 70.0
    stride_period_s: float = 1.1
    stride_jitter: float = 0.0  # 주기별 ±비율(불규칙 주기)
    left_step_fraction: float = 0.5  # 왼발 Contact → 오른발 Contact 시간 / Stride (0.5 = 대칭)
    stance_fraction: float = 0.6
    stride_length_ratio: float = 2.0  # Stride 길이 / torso
    start_phase: float = 0.37  # 시작이 주기 중간(잘린 첫 주기)
    noise_px: float = 1.0
    spike_rate: float = 0.0
    spike_px: float = 40.0
    missing_spans_ms: tuple[tuple[float, float], ...] = ()  # 미검출(좌표 null) 구간
    occlude_side: str | None = None  # 이 발의 뒤꿈치·발끝·발목 visibility를 낮춤
    occlude_spans_ms: tuple[tuple[float, float], ...] = ()
    stationary_spans_ms: tuple[tuple[float, float], ...] = ()  # 이 구간은 서 있음(골반 정지, 다리 고정)
    turn_at_s: float | None = None  # 이 시각 이후 반대 방향으로 걷기
    mirror_x: bool = False  # 영상 좌우 반전(해부학적 Landmark 인덱스는 유지)
    far_side_visibility: float = 0.8
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class SyntheticGait:
    frames: FrameArrays
    truth: list[dict[str, Any]]  # [{eventType, side, tMs}]
    config: dict[str, Any]


def _min_jerk(tau: FloatArray) -> FloatArray:
    return 10 * tau**3 - 15 * tau**4 + 6 * tau**5


def _ik_knee(hip: FloatArray, ankle: FloatArray, lt: float, ls: float, fwd: float) -> FloatArray:
    """2-link IK. 무릎은 진행 방향(fwd 부호) 앞쪽으로 굽는다. y 아래 +."""
    d = ankle - hip
    dist = np.clip(np.hypot(d[:, 0], d[:, 1]), 1e-6, lt + ls - 1e-6)
    a = (lt**2 - ls**2 + dist**2) / (2 * dist)
    h = np.sqrt(np.clip(lt**2 - a**2, 0, None))
    u = d / dist[:, None]
    base = hip + u * a[:, None]
    perp = np.stack([-u[:, 1], u[:, 0]], axis=1)
    k1 = base + perp * h[:, None]
    k2 = base - perp * h[:, None]
    return np.where(((k1[:, 0] - base[:, 0]) * fwd >= 0)[:, None], k1, k2)


def generate(cfg: SyntheticGaitConfig) -> SyntheticGait:
    rng = np.random.default_rng(cfg.seed)
    L = cfg.torso_px
    # ── 프레임 시각(가변 FPS·누락) ──
    dt0 = 1000.0 / cfg.fps
    times: list[float] = []
    t = 0.0
    while t <= cfg.duration_s * 1000.0:
        if rng.random() >= cfg.frame_drop_rate:
            times.append(round(t, 3))
        t += dt0 * (1.0 + rng.uniform(-cfg.fps_jitter, cfg.fps_jitter))
    tm = np.asarray(times)
    ts = tm / 1000.0
    n = tm.size
    # ── 이동 속도(정지·방향 전환) ──
    stride_len = cfg.stride_length_ratio * L
    sign0 = 1.0 if cfg.direction == "IMAGE_LEFT_TO_RIGHT" else -1.0

    def moving(time_ms: float) -> bool:
        return not any(a <= time_ms < b for a, b in cfg.stationary_spans_ms)

    # 주기 위상: 움직일 때만 진행. 불규칙 주기는 주기마다 길이 변화.
    periods = [cfg.stride_period_s * (1 + rng.uniform(-cfg.stride_jitter, cfg.stride_jitter)) for _ in range(500)]
    phase = np.zeros(n)
    hip_x = np.zeros(n)
    dirs = np.zeros(n)
    ph = cfg.start_phase
    cyc = 0
    x = cfg.width * (0.08 if sign0 > 0 else 0.92)
    for i in range(n):
        if i:
            step = ts[i] - ts[i - 1]
            if moving(tm[i]):
                per = periods[cyc % len(periods)]
                ph += step / per
                while ph >= 1.0:
                    ph -= 1.0
                    cyc += 1
                d = sign0 if cfg.turn_at_s is None or ts[i] < cfg.turn_at_s else -sign0
                x += d * stride_len / per * step
        phase[i] = ph
        hip_x[i] = x
        dirs[i] = sign0 if cfg.turn_at_s is None or ts[i] < cfg.turn_at_s else -sign0
    ground = cfg.height * 0.9
    hip_h = 2.05 * L  # 대퇴+하퇴 2L, 발목 높이 0.1L → 중간 입각기 무릎이 거의 펴짐
    lt = ls = 1.0 * L
    foot = 0.28 * L
    s = cfg.stance_fraction
    pts = np.full((n, LANDMARK_COUNT, 2), np.nan)
    vis = np.full((n, LANDMARK_COUNT), 0.95)
    truth: list[dict[str, Any]] = []
    hip_y = ground - hip_h + 0.03 * L * np.cos(4 * np.pi * phase)
    for side in ("LEFT", "RIGHT"):
        lm = SIDE_LANDMARKS[side]
        off = 0.0 if side == "LEFT" else cfg.left_step_fraction
        phi = (phase - off) % 1.0
        rel_heel = np.zeros(n)
        heel_h = np.zeros(n)
        toe_h = np.zeros(n)
        a_ic = 0.55 * stride_len / 2.0
        for i in range(n):
            p = phi[i]
            if not moving(tm[i]):
                rel_heel[i] = 0.05 * L if side == "LEFT" else -0.05 * L
                continue
            if p < s:
                rel_heel[i] = a_ic - stride_len * p
                hr = max(0.0, (p - (s - 0.15)) / 0.15)
                heel_h[i] = 0.12 * L * hr
            else:
                tau = (p - s) / (1 - s)
                world = stride_len * _min_jerk(np.asarray([tau]))[0]
                rel_heel[i] = (a_ic - stride_len * s) + world - stride_len * (p - s)
                heel_h[i] = 0.25 * L * np.sin(np.pi * tau)
                toe_h[i] = 0.2 * L * np.sin(np.pi * tau)
        fwd = dirs
        heel = np.stack([hip_x + fwd * rel_heel, ground - heel_h], axis=1)
        # 발끝: Stance 말기 heel-off 동안 발끝은 고정(앞쪽 foot 길이), Swing에서는 뒤꿈치와 함께 이동
        toe_x = heel[:, 0] + fwd * np.sqrt(np.clip(foot**2 - (heel_h - toe_h) ** 2, 0, None))
        toe = np.stack([toe_x, ground - toe_h], axis=1)
        ankle = np.stack([heel[:, 0] + fwd * 0.05 * L, heel[:, 1] - 0.1 * L], axis=1)
        hip_side = np.stack([hip_x + fwd * (0.02 * L if side == "LEFT" else -0.02 * L), hip_y], axis=1)
        knee = _ik_knee(hip_side, ankle, lt, ls, 1.0)
        knee = np.where(fwd[:, None] > 0, knee, _ik_knee(hip_side, ankle, lt, ls, -1.0))
        sh = np.stack([hip_side[:, 0] + fwd * 0.08 * L, hip_y - L], axis=1)
        pts[:, lm["heel"]], pts[:, lm["toe"]], pts[:, lm["ankle"]] = heel, toe, ankle
        pts[:, lm["knee"]], pts[:, lm["hip"]], pts[:, lm["shoulder"]] = knee, hip_side, sh
        # 정답 이벤트(움직이는 구간의 위상 경계 통과 시각 — 프레임 사이 선형 보간)
        for i in range(1, n):
            if not (moving(tm[i]) and moving(tm[i - 1])):
                continue
            p0, p1 = phi[i - 1], phi[i]
            span = (p1 - p0) % 1.0
            for target, et in ((0.0, "INITIAL_CONTACT"), (s, "FOOT_OFF")):
                dist = (target - p0) % 1.0
                if 0 < dist <= span and span > 0:
                    frac = dist / span
                    truth.append({"eventType": et, "side": side, "tMs": float(tm[i - 1] + frac * (tm[i] - tm[i - 1]))})
    # 나머지 33점(얼굴·팔): 어깨·골반 근처의 그럴듯한 위치(분석에 쓰지 않음)
    sc = (pts[:, 11] + pts[:, 12]) / 2
    hc = (pts[:, 23] + pts[:, 24]) / 2
    for k in range(0, 11):
        pts[:, k] = sc + np.array([0.0, -0.35 * L]) + np.array([0.02 * L * (k - 5), 0.0])
    for k, frac in (
        (13, 0.5),
        (14, 0.5),
        (15, 0.95),
        (16, 0.95),
        (17, 1.0),
        (18, 1.0),
        (19, 1.0),
        (20, 1.0),
        (21, 1.0),
        (22, 1.0),
    ):
        pts[:, k] = sc + (hc - sc) * frac
    # 노이즈·Spike
    pts = pts + rng.normal(0, cfg.noise_px, pts.shape)
    if cfg.spike_rate:
        mask = rng.random((n, LANDMARK_COUNT)) < cfg.spike_rate
        pts[mask] += rng.normal(0, cfg.spike_px, (int(mask.sum()), 2))
    # 측면 촬영: 먼 쪽 다리 visibility 낮음
    far = "RIGHT" if cfg.capture_view == "LEFT_SIDE" else "LEFT"
    for key in ("hip", "knee", "ankle", "heel", "toe", "shoulder"):
        vis[:, SIDE_LANDMARKS[far][key]] = cfg.far_side_visibility
    if cfg.occlude_side:
        for a, b in cfg.occlude_spans_ms:
            m = (tm >= a) & (tm < b)
            for key in ("ankle", "heel", "toe"):
                vis[m, SIDE_LANDMARKS[cfg.occlude_side][key]] = 0.2
    if cfg.mirror_x:
        pts[..., 0] = cfg.width - pts[..., 0]
    detected = np.ones(n, dtype=bool)
    for a, b in cfg.missing_spans_ms:
        detected[(tm >= a) & (tm < b)] = False
    norm = np.full((n, LANDMARK_COUNT, 5), np.nan)
    norm[..., 0] = pts[..., 0] / cfg.width
    norm[..., 1] = pts[..., 1] / cfg.height
    norm[..., 2] = 0.0
    norm[..., 3] = vis
    norm[..., 4] = vis
    norm[~detected] = np.nan
    frames = FrameArrays(
        relative_time_ms=tm.astype(np.float64),
        frame_index=np.arange(n, dtype=np.int64),
        segment_index=np.zeros(n, dtype=np.int64),
        sequence_number=np.ones(n, dtype=np.int64),
        frame_width=np.full(n, float(cfg.width)),
        frame_height=np.full(n, float(cfg.height)),
        detected=detected,
        normalized=norm,
        world=np.full((n, LANDMARK_COUNT, 5), np.nan),
        visibility_provided=True,
    )
    conf = asdict(cfg)
    truth.sort(key=lambda e: (e["tMs"], e["side"]))
    return SyntheticGait(frames=frames, truth=truth, config=conf)


def to_landmark_batches(g: SyntheticGait, frames_per_batch: int = 60) -> list[bytes]:
    """STEP 08 LandmarkBatch(schema 1.0) JSON 바이트 목록 — 파이프라인 E2E·Fixture용."""
    f = g.frames
    out: list[bytes] = []
    for start in range(0, f.count, frames_per_batch):
        frames = []
        for i in range(start, min(start + frames_per_batch, f.count)):
            det = bool(f.detected[i])
            norm = None
            if det:
                norm = [[round(float(v), 6) for v in row] for row in f.normalized[i]]
            frames.append(
                {
                    "frameIndex": int(f.frame_index[i]),
                    "relativeTimeMs": float(f.relative_time_ms[i]),
                    "frameWidth": int(f.frame_width[i]),
                    "frameHeight": int(f.frame_height[i]),
                    "detectedPoseCount": 1 if det else 0,
                    "normalized": norm,
                    "world": None,
                }
            )
        out.append(json.dumps({"schemaVersion": "1.0", "segmentIndex": 0, "frames": frames}).encode())
    return out
