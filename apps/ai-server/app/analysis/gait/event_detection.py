"""보행 이벤트 후보 검출(문서 88).

참고: Zeni et al. (2008) "Two simple methods for determining gait events during treadmill and overground walking
using kinematic data", Gait & Posture 27(4):710-714, doi:10.1016/j.gaitpost.2007.07.007.
원 연구는 마커 기반 3D 운동학 측정에서 골반 기준점(천골 마커 등)에 대한 발 마커 위치를 사용했다.
RE:MOVE는 MediaPipe 2D 좌표의 hipCenter를 대체 기준점(Proxy)으로 쓰며, 원 연구와 같은 검증 수준이 아니다.

    heelSignal = directionSign × (heelX − hipCenterX) / torsoScale
    toeSignal  = directionSign × (footIndexX − hipCenterX) / torsoScale
    INITIAL_CONTACT_PROXY 후보 = heelSignal의 Local Maximum
    FOOT_OFF_PROXY 후보       = toeSignal의 Local Minimum (−toeSignal의 Peak)

비교 방식(같은 입력·같은 후보 함수, 단계만 추가):
    A RAW_PEAK                    재표본화 Raw Signal, 최소 간격만
    B SMOOTHED_PEAK               Smoothed Signal + 최소 간격 + Prominence
    C SMOOTHED_PEAK_VELOCITY      B + 신체 상대 속도 부호 변화 확인
    D FULL                        C + 실제 관측 근거·구간 경계·유효 보행 구간 Quality Gate + 상태 머신(state_machine)

- 최소 간격은 ms로 설정하고 격자 간격으로 환산한다(고정 FPS 가정 금지).
- 보간된 값만으로 만들어진 Peak(± peakSupportMs 안에 실제 관측 없음)는 확정하지 않는다(NO_OBSERVATION_SUPPORT).
- 필터 경계(run 시작·끝에서 smoothing 반창 이내)에 생긴 Peak는 인공 Peak 가능성으로 거부한다(SEGMENT_EDGE).
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from numpy.typing import NDArray
from scipy.signal import find_peaks

from app.analysis.gait.constants import EventType, Side
from app.analysis.gait.registry import GaitConfig
from app.analysis.gait.signals import GridSignal, finite_runs, relative_velocity

FloatArray = NDArray[np.float64]

METHODS = ("A_RAW_PEAK", "B_SMOOTHED_PEAK", "C_SMOOTHED_PEAK_VELOCITY", "D_FULL")
ENGINE_METHOD = "D_FULL"


@dataclass
class Candidate:
    event_type: EventType
    side: Side
    segment_id: int
    grid_index: int
    t_ms: float
    value: float
    prominence: float | None
    width_ms: float | None
    accepted: bool = True
    rejection_reason: str | None = None
    flags: list[str] = field(default_factory=list)
    supporting_frames: list[int] = field(default_factory=list)


def _peaks(
    x: FloatArray, interval_ms: float, distance_ms: float, prominence: float | None
) -> list[tuple[int, float | None, float | None]]:
    """유한 run마다 find_peaks. 반환 [(index, prominence, width_ms)]."""
    out: list[tuple[int, float | None, float | None]] = []
    dist = max(1, int(round(distance_ms / interval_ms)))
    for a, b in finite_runs(np.isfinite(x)):
        if b - a < 3:
            continue
        seg = x[a:b]
        kw: dict[str, object] = {"distance": dist}
        if prominence is not None:
            kw["prominence"] = prominence
            kw["width"] = 0
        idx, props = find_peaks(seg, **kw)  # type: ignore[arg-type]
        proms = props.get("prominences")
        widths = props.get("widths")
        for j, i in enumerate(idx.tolist()):
            p = float(proms[j]) if proms is not None else None
            w = float(widths[j]) * interval_ms if widths is not None else None
            out.append((a + i, p, w))
    return out


def _velocity_ok(v: FloatArray, i: int, w: int, before_positive: bool) -> bool:
    pre = v[max(0, i - w + 1) : i + 1]
    post = v[i + 1 : i + 1 + w]
    pre, post = pre[np.isfinite(pre)], post[np.isfinite(post)]
    if pre.size == 0 or post.size == 0:
        return False
    if before_positive:
        return bool(pre.mean() > 0 and post.mean() < 0)
    return bool(pre.mean() < 0 and post.mean() > 0)


def _edge(i: int, runs: list[tuple[int, int]], margin: int) -> bool:
    for a, b in runs:
        if a <= i < b:
            return i - a < margin or (b - 1) - i < margin
    return True


def detect_candidates(
    grid: GridSignal,
    *,
    event_type: EventType,
    side: Side,
    segment_id: int,
    method: str,
    cfg: GaitConfig,
    min_distance_ms: float,
    valid_walking: NDArray[np.bool_] | None,
    frame_t: FloatArray,
    frame_idx: NDArray[np.int64],
) -> list[Candidate]:
    """한 구간·한 발·한 이벤트 종류의 후보. method에 따라 단계를 적용하고, 거부 후보도 사유와 함께 반환한다(D)."""
    sign = 1.0 if event_type == "INITIAL_CONTACT_PROXY" else -1.0
    interval = cfg.resample_interval_ms
    use_raw = method == "A_RAW_PEAK"
    base = grid.raw if use_raw else grid.smooth
    x = sign * base
    prom = None if use_raw else cfg.min_peak_prominence
    found = _peaks(x, interval, min_distance_ms, prom)
    v = relative_velocity(grid.t, grid.smooth)
    w = max(1, int(round(cfg.velocity_window_ms / interval)))
    runs = finite_runs(np.isfinite(base))
    margin = max(1, int(round(cfg.smoothing_window_ms / 2.0 / interval)))
    out: list[Candidate] = []
    for i, p, wd in found:
        c = Candidate(event_type, side, segment_id, i, float(grid.t[i]), float(base[i]), p, wd)
        near = np.flatnonzero(np.abs(frame_t - grid.t[i]) <= cfg.peak_support_ms)
        c.supporting_frames = [int(frame_idx[k]) for k in near]
        if method in ("C_SMOOTHED_PEAK_VELOCITY", "D_FULL"):
            if not _velocity_ok(v, i, w, before_positive=event_type == "INITIAL_CONTACT_PROXY"):
                c.accepted, c.rejection_reason = False, "VELOCITY_SIGN_NOT_CONSISTENT"
        if method == "D_FULL" and c.accepted:
            if not bool(grid.support[i]):
                c.accepted, c.rejection_reason = False, "NO_OBSERVATION_SUPPORT"
            elif _edge(i, runs, margin):
                c.accepted, c.rejection_reason = False, "SEGMENT_EDGE"
            elif valid_walking is not None and not bool(valid_walking[i]):
                c.accepted, c.rejection_reason = False, "OUTSIDE_VALID_WALKING_SEGMENT"
            if grid.interpolated[i]:
                c.flags.append("NEAR_INTERPOLATED_SAMPLES")
        out.append(c)
    return out
