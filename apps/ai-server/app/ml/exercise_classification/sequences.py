"""Sequence 생성 — 실제 타임스탬프 기반 균일 시간 격자 + 제한적 보간 + Window(학습·추론 공용).

규칙
- 구간 분리: segmentIndex 변경(촬영 설정 변경), 프레임 간격 > maxFrameGapMs, 프레임 크기 변경. 중복·역순 시각 프레임은
  제외.
  서로 다른 구간·Recording을 잇지 않으며 Window가 구간 경계를 넘지 않는다.
- 격자: 구간마다 1000/targetFps ms 간격. 각 채널은 '앞뒤 유효 관측 간격 ≤ maxInterpolationGapMs'일 때만 선형 보간.
  격자 시점 ±Δ/2 안에 실제 유효 프레임이 있으면 observed=1(보간만으로 채운 값과 구분).
- 속도: 같은 구간 격자에서 Δ값/Δt(초). 두 시점 모두 유효할 때만 계산(첫 시점은 전진 차분).
- Window: windowSize 시점, strideSize 간격. observed 비율·정규화 기준 유효 비율이 기준 미만이면 무효(모델에 넣지 않음).
고정 길이 Window만 만들므로 Padding은 생기지 않는다(가변 길이 입력은 모델이 sequence_length로 처리 — 테스트로 검증).
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from numpy.typing import NDArray

from app.ml.exercise_classification.constants import (
    ANGLES,
    FEATURE_VERSION,
    JOINTS,
    SEQUENCE_DEFAULTS,
    canonical_json,
    sha256_text,
)
from app.ml.exercise_classification.features import FrameFeatures

F64 = NDArray[np.float64]

FEATURE_SETS: dict[str, tuple[str, ...]] = {
    # Ablation 후보(문서 77)
    "COORDS": ("coords",),
    "ANGLES": ("angles",),
    "COORDS_ANGLES": ("coords", "angles"),
    # STEP 20 Ablation: 속도와 Mask를 하나씩 뺀 조합
    "COORDS_ANGLES_MASK": ("coords", "angles", "joint_mask", "angle_mask"),
    "COORDS_ANGLES_VELOCITY": ("coords", "angles", "coord_velocity", "angular_velocity"),
    "FULL": ("coords", "angles", "coord_velocity", "angular_velocity", "joint_mask", "angle_mask"),
}


def feature_names(feature_set: str) -> list[str]:
    names: list[str] = []
    for block in FEATURE_SETS[feature_set]:
        if block == "coords":
            names += [f"{j}_{a}" for j, _ in JOINTS for a in ("X", "Y")]
        elif block == "angles":
            names += [a for a, _, _ in ANGLES]
        elif block == "coord_velocity":
            names += [f"{j}_{a}_VEL" for j, _ in JOINTS for a in ("X", "Y")]
        elif block == "angular_velocity":
            names += [f"{a}_VEL" for a, _, _ in ANGLES]
        elif block == "joint_mask":
            names += [f"{j}_VALID" for j, _ in JOINTS]
        elif block == "angle_mask":
            names += [f"{a}_VALID" for a, _, _ in ANGLES]
    return names


def feature_schema(feature_set: str, seq: dict | None = None) -> dict:
    s = {**SEQUENCE_DEFAULTS, **(seq or {})}
    names = feature_names(feature_set)
    body = {
        "featureVersion": FEATURE_VERSION,
        "featureSet": feature_set,
        "blocks": list(FEATURE_SETS[feature_set]),
        "names": names,
        "dimension": len(names),
        "coordinateSystem": "IMAGE_CARTESIAN_PX → HIP_CENTERED_TORSO_SCALED",
        "units": {
            "coords": "torso length",
            "angles": "degree",
            "coord_velocity": "torso length / s",
            "angular_velocity": "degree / s",
            "masks": "0|1",
        },
        "sequence": s,
    }
    return {**body, "schemaHash": sha256_text(canonical_json(body))}


@dataclass
class GridSegment:
    """한 구간의 균일 격자 값(정규화 전)."""

    segment_key: int
    t_ms: F64  # (L,)
    coords: F64  # (L, 12, 2)
    joint_valid: NDArray[np.bool_]  # (L, 12)
    angles: F64  # (L, 6)
    angle_valid: NDArray[np.bool_]  # (L, 6)
    observed: NDArray[np.bool_]  # (L,)
    reference_valid: NDArray[np.bool_]  # (L,)


@dataclass
class WindowBatch:
    """Window 묶음(정규화 전). blocks: 이름 → (N, T, k), mask_blocks: 같은 모양의 유효 여부."""

    blocks: dict[str, F64] = field(default_factory=dict)
    valid: dict[str, NDArray[np.bool_]] = field(default_factory=dict)
    observed: NDArray[np.bool_] | None = None  # (N, T)
    start_ms: list[float] = field(default_factory=list)
    end_ms: list[float] = field(default_factory=list)
    observed_ratio: list[float] = field(default_factory=list)
    accepted: list[bool] = field(default_factory=list)  # 품질 기준 통과 여부(모든 후보 Window 기록)
    reject_reason: list[str | None] = field(default_factory=list)

    @property
    def count(self) -> int:
        return len(self.start_ms)


def split_segments(ff: FrameFeatures, max_frame_gap_ms: float) -> list[NDArray[np.int64]]:
    """프레임 인덱스 묶음(구간). 시간이 증가하지 않는 프레임은 버린다."""
    t = ff.t_ms
    keep = np.isfinite(t)
    order = np.flatnonzero(keep)
    out: list[list[int]] = []
    last_t: float | None = None
    for i in order:
        new = False
        if last_t is not None and t[i] <= last_t:
            continue  # 중복·역순
        if not out:
            new = True
        else:
            p = out[-1][-1]
            if (
                ff.segment[i] != ff.segment[p]
                or t[i] - t[p] > max_frame_gap_ms
                or not np.array_equal(ff.frame_size[i], ff.frame_size[p])
            ):
                new = True
        if new:
            out.append([int(i)])
        else:
            out[-1].append(int(i))
        last_t = float(t[i])
    return [np.asarray(s, dtype=np.int64) for s in out]


def _interp_channel(t: F64, v: F64, ok: NDArray[np.bool_], grid: F64, max_gap: float) -> tuple[F64, NDArray[np.bool_]]:
    """v: (n,) 또는 (n, k). ok: (n,). 앞뒤 유효 관측 간격 ≤ max_gap일 때만 선형 보간."""
    tv = t[ok]
    shape = (grid.size,) + v.shape[1:]
    out = np.full(shape, np.nan)
    good = np.zeros(grid.size, dtype=bool)
    if tv.size == 0:
        return out, good
    vv = v[ok]
    idx = np.searchsorted(tv, grid, side="left")
    exact = (idx < tv.size) & (tv[np.minimum(idx, tv.size - 1)] == grid)
    left = idx - 1
    right = idx
    inner = (left >= 0) & (right < tv.size)
    li = np.clip(left, 0, tv.size - 1)
    ri = np.clip(right, 0, tv.size - 1)
    gap = tv[ri] - tv[li]
    use = inner & (gap <= max_gap) & (gap > 0)
    w = np.where(use, (grid - tv[li]) / np.where(gap > 0, gap, 1.0), 0.0)
    if v.ndim == 1:
        val = vv[li] + (vv[ri] - vv[li]) * w
    else:
        val = vv[li] + (vv[ri] - vv[li]) * w[:, None]
    out[use] = val[use]
    good |= use
    ei = np.clip(idx, 0, tv.size - 1)
    out[exact] = vv[ei][exact]
    good |= exact
    return out, good


def to_grid(ff: FrameFeatures, seq: dict | None = None) -> list[GridSegment]:
    s = {**SEQUENCE_DEFAULTS, **(seq or {})}
    step = 1000.0 / float(s["targetFps"])
    max_gap = float(s["maxInterpolationGapMs"])
    out: list[GridSegment] = []
    for key, idx in enumerate(split_segments(ff, float(s["maxFrameGapMs"]))):
        t = ff.t_ms[idx]
        if t.size < 2:
            continue
        grid = np.arange(t[0], t[-1] + 1e-9, step)
        coords = np.full((grid.size, len(JOINTS), 2), np.nan)
        jv = np.zeros((grid.size, len(JOINTS)), dtype=bool)
        for j in range(len(JOINTS)):
            coords[:, j], jv[:, j] = _interp_channel(t, ff.coords[idx, j], ff.joint_valid[idx, j], grid, max_gap)
        angles = np.full((grid.size, len(ANGLES)), np.nan)
        av = np.zeros((grid.size, len(ANGLES)), dtype=bool)
        for k in range(len(ANGLES)):
            angles[:, k], av[:, k] = _interp_channel(t, ff.angles[idx, k], ff.angle_valid[idx, k], grid, max_gap)
        # observed: 격자 시점 ±step/2 안에 정규화 기준이 유효한 실제 프레임이 있음
        tr = t[ff.reference_valid[idx]]
        if tr.size:
            pos = np.searchsorted(tr, grid)
            near = np.minimum(
                np.abs(tr[np.clip(pos, 0, tr.size - 1)] - grid), np.abs(tr[np.clip(pos - 1, 0, tr.size - 1)] - grid)
            )
            observed = near <= step / 2.0 + 1e-9
        else:
            observed = np.zeros(grid.size, dtype=bool)
        _, ref = _interp_channel(t, np.zeros(t.size), ff.reference_valid[idx], grid, max_gap)
        out.append(GridSegment(key, grid, coords, jv, angles, av, observed, ref))
    return out


def _velocity(v: F64, ok: NDArray[np.bool_], step_s: float) -> tuple[F64, NDArray[np.bool_]]:
    """v: (L, ...). 후진 차분, 첫 시점은 전진 차분. 두 시점 모두 유효할 때만."""
    vel = np.full_like(v, np.nan)
    good = np.zeros_like(ok)
    if v.shape[0] < 2:
        return vel, good
    d = (v[1:] - v[:-1]) / step_s
    both = ok[1:] & ok[:-1]
    vel[1:][both] = d[both]
    good[1:] = both
    vel[0][both[0]] = d[0][both[0]]
    good[0] = both[0]
    return vel, good


def make_windows(segments: list[GridSegment], seq: dict | None = None) -> WindowBatch:
    s = {**SEQUENCE_DEFAULTS, **(seq or {})}
    win, stride = int(s["windowSize"]), int(s["strideSize"])
    step_s = 1.0 / float(s["targetFps"])
    acc: dict[str, list[F64]] = {
        k: [] for k in ("coords", "angles", "coord_velocity", "angular_velocity", "joint_mask", "angle_mask")
    }
    vacc: dict[str, list[NDArray[np.bool_]]] = {k: [] for k in acc}
    obs: list[NDArray[np.bool_]] = []
    wb = WindowBatch()
    for g in segments:
        n = g.t_ms.size
        if n < win:
            continue
        cvel, cvel_ok = _velocity(g.coords, g.joint_valid, step_s)
        avel, avel_ok = _velocity(g.angles, g.angle_valid, step_s)
        for st in range(0, n - win + 1, stride):
            sl = slice(st, st + win)
            ratio = float(g.observed[sl].mean())
            ref_ratio = float(g.reference_valid[sl].mean())
            reason = None
            if ratio < float(s["minObservedRatio"]):
                reason = "LOW_OBSERVED_RATIO"
            elif ref_ratio < float(s["minReferenceValidRatio"]):
                reason = "REFERENCE_INVALID"
            wb.start_ms.append(float(g.t_ms[st]))
            wb.end_ms.append(float(g.t_ms[st + win - 1]))
            wb.observed_ratio.append(round(ratio, 4))
            wb.accepted.append(reason is None)
            wb.reject_reason.append(reason)
            jv = g.joint_valid[sl]
            av = g.angle_valid[sl]
            acc["coords"].append(g.coords[sl].reshape(win, -1))
            vacc["coords"].append(np.repeat(jv, 2, axis=1))
            acc["angles"].append(g.angles[sl])
            vacc["angles"].append(av)
            acc["coord_velocity"].append(cvel[sl].reshape(win, -1))
            vacc["coord_velocity"].append(np.repeat(cvel_ok[sl], 2, axis=1))
            acc["angular_velocity"].append(avel[sl])
            vacc["angular_velocity"].append(avel_ok[sl])
            acc["joint_mask"].append(jv.astype(np.float64))
            vacc["joint_mask"].append(np.ones_like(jv))
            acc["angle_mask"].append(av.astype(np.float64))
            vacc["angle_mask"].append(np.ones_like(av))
            obs.append(g.observed[sl])
    for k in acc:
        if acc[k]:
            wb.blocks[k] = np.stack(acc[k])
            wb.valid[k] = np.stack(vacc[k])
    wb.observed = np.stack(obs) if obs else np.zeros((0, win), dtype=bool)
    return wb


def assemble(
    wb: WindowBatch, feature_set: str, select: NDArray[np.bool_] | None = None
) -> tuple[F64, NDArray[np.bool_]]:
    """Feature set 순서대로 이어 붙인 (N, T, F) 값과 유효 여부. 무효 값은 NaN 그대로(정규화가 0으로 바꿈)."""
    blocks = FEATURE_SETS[feature_set]
    if wb.count == 0:
        dim = len(feature_names(feature_set))
        win = (
            int(SEQUENCE_DEFAULTS["windowSize"])
            if wb.observed is None or wb.observed.ndim < 2
            else wb.observed.shape[1]
        )
        return np.zeros((0, win, dim)), np.zeros((0, win, dim), dtype=bool)
    x = np.concatenate([wb.blocks[b] for b in blocks], axis=2)
    v = np.concatenate([wb.valid[b] for b in blocks], axis=2)
    if select is not None:
        x, v = x[select], v[select]
    x = np.where(v, x, np.nan)
    return x, v
