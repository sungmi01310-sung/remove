"""시간 품질: 순서·중복·간격(Gap)·정적 자세 분석 구간 선택.

- 실제 프레임 시간(relativeTimeMs)을 사용한다. 목표 기록 FPS와 실제 간격이 다를 수 있다.
- 시간이 역행하거나 같은 프레임은 중복으로 보고 첫 번째만 사용한다(사유 기록).
- 긴 간격을 가로질러 프레임을 보간·생성하지 않는다(FRAME_GAP 표시만).
- 정적 자세: 준비 구간(warmup) 이후 분석 구간(window)만 집계. 기록이 짧으면 준비 구간을 적용하지 않고 표시한다.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from app.analysis.posture.config import PostureConfig
from app.preprocessing.landmark_reader import FrameArrays


@dataclass
class TemporalReport:
    keep: NDArray[np.bool_]  # 중복 제거 후 사용할 프레임
    in_window: NDArray[np.bool_]  # 분석 구간 안 프레임(keep 포함)
    duplicate_count: int
    gap_count: int
    max_interval_ms: float | None
    median_interval_ms: float | None
    observed_fps: float | None
    duration_ms: float
    window_start_ms: float | None
    window_end_ms: float | None
    warmup_applied: bool
    segment_count: int
    frame_size_changed: bool
    flags: list[str]


def temporal_report(frames: FrameArrays, cfg: PostureConfig) -> TemporalReport:
    t = frames.relative_time_ms
    n = t.size
    keep = np.isfinite(t)
    last = -np.inf
    dup = 0
    for i in range(n):  # 순서 유지 검사(배치 순서 = 기록 순서)
        if not keep[i]:
            continue
        if t[i] <= last:
            keep[i] = False
            dup += 1
        else:
            last = t[i]
    tk = t[keep]
    flags: list[str] = []
    if dup:
        flags.append("DUPLICATE_OR_REVERSED_TIMESTAMP")
    intervals = np.diff(tk) if tk.size > 1 else np.empty(0)
    med = float(np.median(intervals)) if intervals.size else None
    gaps = intervals[intervals > cfg.gap_factor * med] if med and med > 0 else np.empty(0)
    if gaps.size:
        flags.append("FRAME_GAP")
    duration = float(tk[-1] - tk[0]) if tk.size > 1 else 0.0
    segments = int(np.unique(frames.segment_index[keep]).size) if keep.any() else 0
    if segments > 1:
        flags.append("CAPTURE_SEGMENT_CHANGED")
    sizes = {
        (w, h)
        for w, h in zip(frames.frame_width[keep], frames.frame_height[keep], strict=True)
        if np.isfinite(w) and np.isfinite(h)
    }
    size_changed = len(sizes) > 1
    if size_changed:
        flags.append("FRAME_SIZE_CHANGED")
    in_window = keep.copy()
    warmup_applied = False
    ws = we = None
    if tk.size:
        start = float(tk[0])
        if duration >= cfg.warmup_ms + cfg.min_window_ms:
            ws, warmup_applied = start + cfg.warmup_ms, True
        else:
            ws = start
            flags.append("WARMUP_NOT_APPLIED")
        we = ws + cfg.analysis_window_ms
        in_window &= (t >= ws) & (t <= we)
        if float(min(we, tk[-1]) - ws) < cfg.min_window_ms:
            flags.append("SHORT_ANALYSIS_WINDOW")
    return TemporalReport(
        keep=keep,
        in_window=in_window,
        duplicate_count=dup,
        gap_count=int(gaps.size),
        max_interval_ms=float(intervals.max()) if intervals.size else None,
        median_interval_ms=med,
        observed_fps=(1000.0 / med) if med and med > 0 else None,
        duration_ms=duration,
        window_start_ms=ws,
        window_end_ms=we,
        warmup_applied=warmup_applied,
        segment_count=segments,
        frame_size_changed=size_changed,
        flags=flags,
    )
