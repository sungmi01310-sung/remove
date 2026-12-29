"""자세 분석 오케스트레이터: 좌표 배열 → 구조화된 결과(dict, PostureAnalysisOutput 필드).

흐름: 관절 사용 가능 여부 → 시간 품질·분석 구간 → 촬영 프로토콜 확인 → 프레임별 Metric(벡터화)
→ 강건 통계 집계 → Metric·세션 품질 → 대표 프레임·시계열 → 결과.
품질 판정은 '계산에 사용할 만한 데이터인가'에 대한 기술 기준이며 의료적 정상·비정상 판정이 아니다.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from typing import Literal

import numpy as np

from app.analysis.posture.config import (
    ALGORITHM_VERSION,
    METRIC_DEFINITION_VERSION,
    POSTURE_RESULT_SCHEMA_VERSION,
    PostureConfig,
)
from app.analysis.posture.frame_analyzer import FrameMetricSeries, cartesian_points, compute_frame_metrics
from app.analysis.posture.registry import (
    LEFT_EAR,
    LEFT_HIP,
    LEFT_SHOULDER,
    NOSE,
    RIGHT_EAR,
    RIGHT_HIP,
    RIGHT_SHOULDER,
    CaptureView,
)
from app.preprocessing.frame_validation import LandmarkUsability, landmark_usability
from app.preprocessing.landmark_reader import FrameArrays
from app.preprocessing.temporal_quality import TemporalReport, temporal_report
from app.utils.statistics import robust_summary

FacingDirection = Literal["IMAGE_LEFT", "IMAGE_RIGHT", "UNKNOWN"]


@dataclass(frozen=True)
class AnalysisMeta:
    motion_session_id: str
    capture_view: CaptureView
    facing_direction: FacingDirection
    camera_mirrored: bool | None
    capture_protocol_version: str
    landmark_source: str
    pose_model_name: str
    pose_model_variant: str
    pose_model_version: str
    pose_model_checksum: str
    coordinate_schema_version: str
    input_manifest_hash: str


def _f(x: float | None) -> float | None:
    if x is None:
        return None
    v = float(x)
    return v if np.isfinite(v) else None


def facing_sign(view: CaptureView, facing: FacingDirection) -> int | None:
    if view not in ("LEFT_SIDE", "RIGHT_SIDE"):
        return None
    return {"IMAGE_RIGHT": 1, "IMAGE_LEFT": -1}.get(facing)


def _protocol_flags(
    frames: FrameArrays,
    usab: LandmarkUsability,
    keep: np.ndarray,
    view: CaptureView,
    sign: int | None,
    cfg: PostureConfig,
) -> list[str]:
    flags: list[str] = []
    c = cartesian_points(frames)
    if view == "FRONT":
        ok = keep & usab.usable[:, [LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP]].all(axis=1)
        if ok.sum() >= 3:
            sw = np.abs(c[ok, LEFT_SHOULDER, 0] - c[ok, RIGHT_SHOULDER, 0])
            trunk = np.linalg.norm(
                (c[ok, LEFT_SHOULDER] + c[ok, RIGHT_SHOULDER]) / 2 - (c[ok, LEFT_HIP] + c[ok, RIGHT_HIP]) / 2, axis=1
            )
            with np.errstate(divide="ignore", invalid="ignore"):
                ratio = np.median(sw / trunk)
            if np.isfinite(ratio) and ratio < cfg.front_min_shoulder_trunk_ratio:
                flags.append("CAPTURE_PROTOCOL_MISMATCH")
    elif view in ("LEFT_SIDE", "RIGHT_SIDE") and sign is not None:
        ear = LEFT_EAR if view == "LEFT_SIDE" else RIGHT_EAR
        ok = keep & usab.usable[:, [NOSE, ear]].all(axis=1)
        if ok.sum() >= 3:
            # 코 Landmark는 귀보다 얼굴이 향한 쪽에 있다 — 선택한 바라보는 방향과 대부분 반대면 프로토콜 불일치 표시
            agree = np.mean(np.sign(c[ok, NOSE, 0] - c[ok, ear, 0]) == sign)
            if agree < 0.4:
                flags.append("CAPTURE_PROTOCOL_MISMATCH")
    return flags


def _metric_result(s: FrameMetricSeries, window: np.ndarray, cfg: PostureConfig) -> dict[str, object]:
    vals = s.values[window]
    summary = robust_summary(vals, outlier_threshold=cfg.outlier_threshold, outlier_min_samples=cfg.outlier_min_samples)
    reasons = Counter(r for r, w in zip(s.reasons, window, strict=True) if w and r is not None)
    flags = sorted(reasons)
    n = summary.valid_samples
    cov = summary.coverage_ratio or 0.0
    if n == 0 or n < cfg.min_limited_samples:
        status = "UNAVAILABLE"
        if 0 < n < cfg.min_limited_samples or (n == 0 and not reasons):
            flags.append("INSUFFICIENT_SAMPLES")
        value = None
    else:
        unstable_limit = cfg.unstable_iqr_deg if s.definition.unit == "deg" else cfg.unstable_iqr_ratio
        unstable = summary.iqr is not None and summary.iqr > unstable_limit
        if unstable:
            flags.append("UNSTABLE_MEASUREMENT")
        if n < cfg.min_valid_samples:
            flags.append("INSUFFICIENT_SAMPLES")
        status = (
            "AVAILABLE"
            if (n >= cfg.min_valid_samples and cov >= cfg.min_coverage_ratio and not unstable)
            else "LIMITED"
        )
        value = summary.median
    mean_minus_median = None if summary.mean is None or summary.median is None else summary.mean - summary.median
    return {
        "code": s.definition.code,
        "display_name": s.definition.display_name,
        "unit": s.definition.unit,
        "value": _f(value),
        "quality_status": status,
        "quality_flags": sorted(set(flags)),
        "invalid_reasons": dict(sorted(reasons.items())),
        "valid_samples": n,
        "invalid_samples": summary.invalid_samples,
        "coverage_ratio": _f(summary.coverage_ratio),
        "mean": summary.mean,
        "median": summary.median,
        "min": summary.minimum,
        "max": summary.maximum,
        "std": summary.std,
        "q1": summary.q1,
        "q3": summary.q3,
        "iqr": summary.iqr,
        "mad": summary.mad,
        "mean_minus_median": _f(mean_minus_median),
        "outlier_count": summary.outlier_count,
        "outlier_check_applied": summary.outlier_check_applied,
        "median_excluding_outliers": summary.median_excluding_outliers,
        "sign_definition": s.definition.sign_definition,
        "metric_version": s.definition.version,
    }


def _series(
    frames: FrameArrays, series: list[FrameMetricSeries], keep: np.ndarray, window: np.ndarray, cfg: PostureConfig
) -> dict[str, object]:
    idx = np.flatnonzero(keep)
    downsampled = idx.size > cfg.max_series_points
    if downsampled:
        idx = idx[np.linspace(0, idx.size - 1, cfg.max_series_points).round().astype(int)]
    return {
        "relative_time_ms": [float(frames.relative_time_ms[i]) for i in idx],
        "in_analysis_window": [bool(window[i]) for i in idx],
        "values": {s.definition.code: [_f(s.values[i]) for i in idx] for s in series},
        "downsampled": bool(downsampled),
    }


def _representative(
    frames: FrameArrays, series: list[FrameMetricSeries], window: np.ndarray, metrics: list[dict[str, object]]
) -> dict[str, object] | None:
    """분석 구간에서 유효 Metric이 가장 많고, 각 Metric 값이 세션 중앙값에 가장 가까운 실제 프레임(근거 시각화용)."""
    cand = np.flatnonzero(window)
    if not series or cand.size == 0:
        return None
    stats = {str(m["code"]): m for m in metrics}
    valid_count = np.zeros(cand.size)
    deviation = np.zeros(cand.size)
    for s in series:
        m = stats[s.definition.code]
        med, mad = m["median"], m["mad"]
        v = s.values[cand]
        ok = np.isfinite(v)
        valid_count += ok
        if isinstance(med, float):
            scale = mad if isinstance(mad, float) and mad > 0 else 1.0
            deviation += np.where(ok, np.abs(v - med) / scale, 0.0)
    best_n = valid_count.max()
    if best_n == 0:
        return None
    pick = cand[np.flatnonzero(valid_count == best_n)[np.argmin(deviation[valid_count == best_n])]]
    lm = frames.normalized[pick]
    return {
        "frame_index": int(frames.frame_index[pick]),
        "relative_time_ms": float(frames.relative_time_ms[pick]),
        "frame_width": float(frames.frame_width[pick]),
        "frame_height": float(frames.frame_height[pick]),
        "landmarks": [[_f(lm[i, 0]), _f(lm[i, 1]), _f(lm[i, 3])] for i in range(lm.shape[0])],
        "metric_values": {s.definition.code: _f(s.values[pick]) for s in series},
    }


def analyze(frames: FrameArrays, meta: AnalysisMeta, cfg: PostureConfig) -> dict[str, object]:
    usab = landmark_usability(frames, cfg)
    temp: TemporalReport = temporal_report(frames, cfg)
    view = meta.capture_view
    sign = facing_sign(view, meta.facing_direction)
    session_flags: list[str] = ["CAMERA_ROLL_UNVERIFIED", *temp.flags]
    if view == "UNKNOWN":
        session_flags.append("CAPTURE_VIEW_UNKNOWN")
    if view in ("LEFT_SIDE", "RIGHT_SIDE") and sign is None:
        session_flags.append("CAPTURE_DIRECTION_UNKNOWN")
    session_flags += _protocol_flags(frames, usab, temp.keep, view, sign, cfg)

    series = compute_frame_metrics(frames, usab, view, sign, cfg)
    window = temp.in_window
    metrics = [_metric_result(s, window, cfg) for s in series]

    statuses = [m["quality_status"] for m in metrics]
    if metrics and all(s == "AVAILABLE" for s in statuses):
        status = "SUFFICIENT_DATA"
    elif any(s in ("AVAILABLE", "LIMITED") for s in statuses):
        status = "PARTIAL_DATA"
    else:
        status = "INSUFFICIENT_DATA"

    win_idx = np.flatnonzero(window)
    any_valid = np.zeros(frames.count, dtype=bool)
    for s in series:
        any_valid |= np.isfinite(s.values)
    return {
        "schema_version": POSTURE_RESULT_SCHEMA_VERSION,
        "motion_session_id": meta.motion_session_id,
        "algorithm_version": ALGORITHM_VERSION,
        "metric_definition_version": METRIC_DEFINITION_VERSION,
        "quality_config_version": cfg.quality_config_version,
        "configuration_hash": cfg.configuration_hash(),
        "input_manifest_hash": meta.input_manifest_hash,
        "capture_protocol_version": meta.capture_protocol_version,
        "capture_view": view,
        "facing_direction": meta.facing_direction,
        "camera_mirrored": meta.camera_mirrored,
        "coordinate_space": "IMAGE_CARTESIAN",
        "provenance": {
            "landmark_source": meta.landmark_source,
            "analysis_source": "SERVER_GEOMETRY",
            "pose_model_name": meta.pose_model_name,
            "pose_model_variant": meta.pose_model_variant,
            "pose_model_version": meta.pose_model_version,
            "pose_model_checksum": meta.pose_model_checksum,
            "coordinate_schema_version": meta.coordinate_schema_version,
        },
        "quality": {
            "status": status,
            "total_frames": frames.count,
            "usable_timestamp_frames": int(temp.keep.sum()),
            "analysis_window_frames": int(win_idx.size),
            "detected_frames_in_window": int(frames.detected[window].sum()),
            "frames_with_any_valid_metric": int((any_valid & window).sum()),
            "duplicate_timestamp_frames": temp.duplicate_count,
            "gap_count": temp.gap_count,
            "max_interval_ms": _f(temp.max_interval_ms),
            "median_interval_ms": _f(temp.median_interval_ms),
            "observed_fps": _f(temp.observed_fps),
            "recording_duration_ms": _f(temp.duration_ms),
            "analysis_window_start_ms": _f(temp.window_start_ms),
            "analysis_window_end_ms": _f(temp.window_end_ms),
            "warmup_applied": temp.warmup_applied,
            "segment_count": temp.segment_count,
            "visibility_provided": frames.visibility_provided,
            "quality_flags": sorted(set(session_flags)),
        },
        "metrics": metrics,
        "frame_series": _series(frames, series, temp.keep, window, cfg),
        "representative_frame": _representative(frames, series, window, metrics),
    }
