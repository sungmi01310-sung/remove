"""프레임별 자세 측정값 계산.

- compute_frame_metrics(): NumPy 벡터화 구현(서비스 경로).
- compute_frame_metrics_loop(): 같은 정의를 스칼라 geometry 함수로 프레임마다 계산하는 참조 구현
  (정확성 교차 검증·벤치마크 비교용).
두 구현은 같은 Metric 정의·같은 품질 정책을 사용하며 테스트로 결과 일치를 확인한다.

측정 불가 프레임은 값 NaN(→ 결과 JSON null) + 사유 코드. 0으로 채우거나 이전 프레임 값을 복제하지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.analysis.posture.config import PostureConfig
from app.analysis.posture.registry import (
    LEFT_EAR,
    LEFT_HIP,
    LEFT_SHOULDER,
    RIGHT_EAR,
    RIGHT_HIP,
    RIGHT_SHOULDER,
    CaptureView,
    MetricDefinition,
    metrics_for_view,
)
from app.preprocessing.coordinate_transform import normalized_to_cartesian
from app.preprocessing.frame_validation import REASON_NAMES, LandmarkUsability
from app.preprocessing.landmark_reader import FrameArrays
from app.utils import geometry as g

# Metric 단위 추가 사유
REASON_ZERO_REFERENCE = "ZERO_REFERENCE_LENGTH"
REASON_NARROW_BASELINE = "NARROW_BASELINE"
REASON_DIRECTION_UNKNOWN = "CAPTURE_DIRECTION_UNKNOWN"
REASON_EXCLUDED_TIME = "OUTSIDE_ANALYSIS_WINDOW"


@dataclass
class FrameMetricSeries:
    definition: MetricDefinition
    values: NDArray[np.float64]  # (N,) NaN = 측정 불가
    reasons: list[str | None]  # (N,) None = 유효


def cartesian_points(frames: FrameArrays) -> NDArray[np.float64]:
    """(N, 33, 2) Cartesian 픽셀 좌표(종횡비 보정)."""
    return normalized_to_cartesian(frames.normalized[..., :2], frames.frame_width, frames.frame_height)


def _side_indices(view: CaptureView) -> tuple[int, int, int]:
    return (LEFT_EAR, LEFT_SHOULDER, LEFT_HIP) if view == "LEFT_SIDE" else (RIGHT_EAR, RIGHT_SHOULDER, RIGHT_HIP)


def _landmark_reason(usab: LandmarkUsability, required: tuple[int, ...]) -> list[str | None]:
    r = usab.reason[:, list(required)].astype(np.int16)
    r = np.where(r == 0, 99, r)
    worst = r.min(axis=1)
    return [None if w == 99 else REASON_NAMES[int(w)] for w in worst]


def compute_frame_metrics(
    frames: FrameArrays, usab: LandmarkUsability, view: CaptureView, facing_sign: int | None, cfg: PostureConfig
) -> list[FrameMetricSeries]:
    if view == "UNKNOWN":
        return []
    c = cartesian_points(frames)
    short_side = np.minimum(frames.frame_width, frames.frame_height)
    min_ref = cfg.min_reference_length_ratio * short_side
    min_base = cfg.min_baseline_width_ratio * frames.frame_width
    out: list[FrameMetricSeries] = []
    with np.errstate(invalid="ignore", divide="ignore"):
        ls, rs, lh, rh, le, re_ = (
            c[:, i] for i in (LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP, LEFT_EAR, RIGHT_EAR)
        )
        sc, hc = (ls + rs) / 2.0, (lh + rh) / 2.0
        ref_front = g.v_norm(sc - hc)
        if view in ("LEFT_SIDE", "RIGHT_SIDE"):
            ei, si, hi = _side_indices(view)
            e, s, h = c[:, ei], c[:, si], c[:, hi]
            ref_side = g.v_norm(s - h)
        for d in metrics_for_view(view):
            required = d.required[view]
            reasons = _landmark_reason(usab, required)
            extra = np.zeros(frames.count, dtype=object)
            if d.requires_facing_direction and facing_sign is None:
                out.append(
                    FrameMetricSeries(d, np.full(frames.count, np.nan), [REASON_DIRECTION_UNKNOWN] * frames.count)
                )
                continue
            sign = float(facing_sign or 1)
            code = d.code
            if code == "SHOULDER_TILT_DEG":
                vals = g.v_horizontal_inclination(ls, rs)
                extra[np.abs(ls[:, 0] - rs[:, 0]) < min_base] = REASON_NARROW_BASELINE
            elif code == "SHOULDER_HEIGHT_OFFSET_RATIO":
                vals = (ls[:, 1] - rs[:, 1]) / ref_front
                extra[ref_front < min_ref] = REASON_ZERO_REFERENCE
            elif code == "HIP_LINE_TILT_DEG":
                vals = g.v_horizontal_inclination(lh, rh)
                extra[np.abs(lh[:, 0] - rh[:, 0]) < min_base] = REASON_NARROW_BASELINE
            elif code == "HIP_HEIGHT_OFFSET_RATIO":
                vals = (lh[:, 1] - rh[:, 1]) / ref_front
                extra[ref_front < min_ref] = REASON_ZERO_REFERENCE
            elif code == "FRONT_TRUNK_LEAN_DEG":
                vals = g.v_vertical_inclination(hc, sc)
                extra[ref_front < min_ref] = REASON_ZERO_REFERENCE
            elif code == "TRUNK_LATERAL_OFFSET_RATIO":
                vals = (sc[:, 0] - hc[:, 0]) / ref_front
                extra[ref_front < min_ref] = REASON_ZERO_REFERENCE
            elif code == "HEAD_TILT_2D_DEG":
                vals = g.v_horizontal_inclination(le, re_)
                extra[np.abs(le[:, 0] - re_[:, 0]) < min_base] = REASON_NARROW_BASELINE
            elif code == "SIDE_HEAD_SHOULDER_OFFSET_RATIO":
                vals = sign * (e[:, 0] - s[:, 0]) / ref_side
                extra[ref_side < min_ref] = REASON_ZERO_REFERENCE
            elif code == "SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO":
                vals = (e[:, 0] - s[:, 0]) / ref_side
                extra[ref_side < min_ref] = REASON_ZERO_REFERENCE
            elif code == "EAR_SHOULDER_LINE_ANGLE_DEG":
                v = e - s
                vals = np.degrees(np.arctan2(v[:, 1], sign * v[:, 0]))
                vals[g.v_norm(v) < g.EPSILON] = np.nan
                extra[ref_side < min_ref] = REASON_ZERO_REFERENCE
            elif code == "SIDE_TRUNK_LEAN_DEG":
                vals = g.v_vertical_inclination(h, s, sign)
                extra[ref_side < min_ref] = REASON_ZERO_REFERENCE
            else:  # pragma: no cover - registry와 구현 불일치 방지
                raise NotImplementedError(code)
            vals = vals.astype(np.float64, copy=True)
            final: list[str | None] = []
            for i in range(frames.count):
                r = reasons[i] or (extra[i] if extra[i] else None)
                if r is None and not np.isfinite(vals[i]):
                    r = "INVALID_COORDINATE"
                if r is not None:
                    vals[i] = np.nan
                final.append(r)
            out.append(FrameMetricSeries(d, vals, final))
    return out


def compute_frame_metrics_loop(
    frames: FrameArrays, usab: LandmarkUsability, view: CaptureView, facing_sign: int | None, cfg: PostureConfig
) -> list[FrameMetricSeries]:
    """참조 구현: 프레임마다 스칼라 geometry 함수로 계산(벡터화 구현과 같은 정의)."""
    if view == "UNKNOWN":
        return []
    defs = metrics_for_view(view)
    vals = {d.code: np.full(frames.count, np.nan) for d in defs}
    reasons: dict[str, list[str | None]] = {d.code: [] for d in defs}
    sign = float(facing_sign or 1)
    for i in range(frames.count):
        w, h_ = float(frames.frame_width[i]), float(frames.frame_height[i])
        min_ref = cfg.min_reference_length_ratio * min(w, h_)
        min_base = cfg.min_baseline_width_ratio * w

        def p(idx: int, i: int = i, w: float = w, h_: float = h_) -> tuple[float, float]:
            x, y = frames.normalized[i, idx, 0], frames.normalized[i, idx, 1]
            return (x * w, -(y * h_))

        for d in defs:
            req = d.required[view]
            lm_reasons = [int(usab.reason[i, k]) for k in req if usab.reason[i, k] != 0]
            if d.requires_facing_direction and facing_sign is None:
                reasons[d.code].append(REASON_DIRECTION_UNKNOWN)
                continue
            if lm_reasons:
                reasons[d.code].append(REASON_NAMES[min(lm_reasons)])
                continue
            r: str | None = None
            v: float = float("nan")
            try:
                if d.code in ("SHOULDER_TILT_DEG", "HIP_LINE_TILT_DEG", "HEAD_TILT_2D_DEG"):
                    a, b = {
                        "SHOULDER_TILT_DEG": (LEFT_SHOULDER, RIGHT_SHOULDER),
                        "HIP_LINE_TILT_DEG": (LEFT_HIP, RIGHT_HIP),
                        "HEAD_TILT_2D_DEG": (LEFT_EAR, RIGHT_EAR),
                    }[d.code]
                    pa, pb = p(a), p(b)
                    if abs(pa[0] - pb[0]) < min_base:
                        r = REASON_NARROW_BASELINE
                    else:
                        v = g.horizontal_inclination(pa, pb)
                elif view == "FRONT":
                    sc = g.midpoint(p(LEFT_SHOULDER), p(RIGHT_SHOULDER))
                    hc = g.midpoint(p(LEFT_HIP), p(RIGHT_HIP))
                    ref = g.euclidean_distance(sc, hc)
                    if ref < min_ref:
                        r = REASON_ZERO_REFERENCE
                    elif d.code == "SHOULDER_HEIGHT_OFFSET_RATIO":
                        v = g.normalize_distance(p(LEFT_SHOULDER)[1] - p(RIGHT_SHOULDER)[1], ref)
                    elif d.code == "HIP_HEIGHT_OFFSET_RATIO":
                        v = g.normalize_distance(p(LEFT_HIP)[1] - p(RIGHT_HIP)[1], ref)
                    elif d.code == "FRONT_TRUNK_LEAN_DEG":
                        v = g.vertical_inclination(hc, sc)
                    elif d.code == "TRUNK_LATERAL_OFFSET_RATIO":
                        v = g.normalize_distance(float(sc[0] - hc[0]), ref)
                else:
                    ei, si, hi = _side_indices(view)
                    e, s, hh = p(ei), p(si), p(hi)
                    ref = g.euclidean_distance(s, hh)
                    if ref < min_ref:
                        r = REASON_ZERO_REFERENCE
                    elif d.code == "SIDE_HEAD_SHOULDER_OFFSET_RATIO":
                        v = g.normalize_distance(sign * (e[0] - s[0]), ref)
                    elif d.code == "SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO":
                        v = g.normalize_distance(e[0] - s[0], ref)
                    elif d.code == "EAR_SHOULDER_LINE_ANGLE_DEG":
                        vv = g.vector_between(s, e)
                        v = float(np.degrees(np.arctan2(vv[1], sign * vv[0])))
                    elif d.code == "SIDE_TRUNK_LEAN_DEG":
                        vv = g.vector_between(hh, s)
                        v = float(np.degrees(np.arctan2(sign * vv[0], vv[1])))
            except g.GeometryError:
                r = "INVALID_COORDINATE"
            if r is None and not np.isfinite(v):
                r = "INVALID_COORDINATE"
            if r is None:
                vals[d.code][i] = v
            reasons[d.code].append(r)
    return [FrameMetricSeries(d, vals[d.code], reasons[d.code]) for d in defs]
