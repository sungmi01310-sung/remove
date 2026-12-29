"""Motion Time Series Processor — 실제 촬영 Timestamp 기반 시계열 전처리(문서 67).

처리 순서(엔진이 호출):
    1. Timestamp 검증: 비유한·중복·역전 프레임은 사용하지 않는다(원본은 보존, 사유 기록).
    2. 구간 분리: 아래 경우 서로 다른 분석 구간으로 나누고 절대 잇지 않는다.
       - FRAME_GAP: 연속 기록 프레임 간격 > maxFrameGapMs (기록 자체가 끊김)
       - CAPTURE_SEGMENT_CHANGED: STEP 08 segmentIndex 변경(카메라·모델 재시작 등 촬영 설정 변경)
       - FRAME_SIZE_CHANGED: 프레임 크기 변경
       - OBSERVATION_GAP: 측정 불가 프레임이 이어져, 앞뒤 유효 관측 사이 간격 > maxInterpolationGapMs
    3. 제한적 보간: 같은 구간 안에서 양 끝 유효 관측이 있고 그 간격 ≤ maxInterpolationGapMs 인 짧은 결측만
       선형 보간한다. 보간 값은 실제 관측과 구분해 표시하고(interpolated), 관측 비율 계산에 넣지 않는다.
       새로운 Timestamp를 만들지 않는다(기록된 추론 실패 프레임 자리만 채움).
    4. 앞뒤 끝의 측정 불가 프레임은 구간에서 잘라낸다(외삽 금지).

고정 FPS를 가정하지 않는다. 모든 시간 계산은 relativeTimeMs(실제 기록 시각)를 사용한다.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]
BoolArray = NDArray[np.bool_]


@dataclass
class TimestampReport:
    keep: BoolArray  # (N,) 시간 순서로 사용할 프레임
    non_finite_count: int
    duplicate_count: int
    reversed_count: int

    @property
    def dropped_count(self) -> int:
        return self.non_finite_count + self.duplicate_count + self.reversed_count


def validate_timestamps(t: FloatArray) -> TimestampReport:
    """배치 순서 = 기록 순서. 이전 사용 프레임 이하의 시간은 중복(같음)·역전(작음)으로 보고 제외한다."""
    n = t.size
    keep = np.isfinite(t)
    non_finite = int((~keep).sum())
    dup = rev = 0
    last = -np.inf
    for i in range(n):
        if not keep[i]:
            continue
        if t[i] == last:
            keep[i] = False
            dup += 1
        elif t[i] < last:
            keep[i] = False
            rev += 1
        else:
            last = t[i]
    return TimestampReport(keep=keep, non_finite_count=non_finite, duplicate_count=dup, reversed_count=rev)


@dataclass
class Segment:
    """분석 구간. frame_idx는 원본 프레임 인덱스(시간 오름차순, 연속 관측 또는 보간)."""

    segment_id: int
    frame_idx: NDArray[np.int64]
    t: FloatArray  # ms
    raw: FloatArray  # 관측값 + 보간값(보간 위치) — NaN 없음
    observed: BoolArray  # 실제 관측
    interpolated: BoolArray
    started_by: str  # START | FRAME_GAP | CAPTURE_SEGMENT_CHANGED | FRAME_SIZE_CHANGED | OBSERVATION_GAP
    analyzable: bool = True
    flags: list[str] = field(default_factory=list)

    @property
    def start_ms(self) -> float:
        return float(self.t[0])

    @property
    def end_ms(self) -> float:
        return float(self.t[-1])

    @property
    def duration_ms(self) -> float:
        return float(self.t[-1] - self.t[0]) if self.t.size > 1 else 0.0


@dataclass
class SegmentationReport:
    segments: list[Segment]
    break_counts: dict[str, int]
    gap_count: int  # FRAME_GAP 수
    interpolated_frames: int
    max_interval_ms: float | None
    median_interval_ms: float | None


def _structural_runs(
    order: NDArray[np.int64],
    t: FloatArray,
    capture_segment: NDArray[np.int64],
    width: FloatArray,
    height: FloatArray,
    max_gap_ms: float,
) -> list[tuple[NDArray[np.int64], str]]:
    """기록 구조 기준 분리(FRAME_GAP·촬영 설정·프레임 크기)."""
    if order.size == 0:
        return []
    runs: list[tuple[NDArray[np.int64], str]] = []
    start = 0
    reason = "START"
    for k in range(1, order.size):
        i_prev, i = order[k - 1], order[k]
        why = None
        if t[i] - t[i_prev] > max_gap_ms:
            why = "FRAME_GAP"
        elif capture_segment[i] != capture_segment[i_prev]:
            why = "CAPTURE_SEGMENT_CHANGED"
        elif width[i] != width[i_prev] or height[i] != height[i_prev]:
            why = "FRAME_SIZE_CHANGED"
        if why:
            runs.append((order[start:k], reason))
            start, reason = k, why
    runs.append((order[start:], reason))
    return runs


def segment_series(
    t: FloatArray,
    values: FloatArray,
    valid: BoolArray,
    keep: BoolArray,
    capture_segment: NDArray[np.int64],
    width: FloatArray,
    height: FloatArray,
    *,
    max_frame_gap_ms: float,
    max_interpolation_gap_ms: float,
    min_segment_duration_ms: float,
) -> SegmentationReport:
    """원본 프레임 배열 → 분석 구간 목록. values는 프레임별 각도(NaN = 측정 불가), valid는 측정 가능 마스크."""
    order = np.flatnonzero(keep).astype(np.int64)
    intervals = np.diff(t[order]) if order.size > 1 else np.empty(0)
    breaks = {"FRAME_GAP": 0, "CAPTURE_SEGMENT_CHANGED": 0, "FRAME_SIZE_CHANGED": 0, "OBSERVATION_GAP": 0}
    segments: list[Segment] = []
    interp_total = 0
    for run_idx, run_reason in _structural_runs(order, t, capture_segment, width, height, max_frame_gap_ms):
        if run_reason in breaks:
            breaks[run_reason] += 1
        ok = valid[run_idx] & np.isfinite(values[run_idx])
        pos = np.flatnonzero(ok)
        if pos.size == 0:
            continue
        # 앞뒤 끝 측정 불가 프레임은 잘라낸다(외삽 금지)
        lo, hi = int(pos[0]), int(pos[-1])
        idx = run_idx[lo : hi + 1]
        okk = ok[lo : hi + 1]
        tt = t[idx]
        vv = values[idx].astype(np.float64, copy=True)
        pieces: list[tuple[int, int]] = []  # [시작, 끝] (idx 내부 위치)
        interp = np.zeros(idx.size, dtype=bool)
        piece_start = 0
        k = 0
        while k < idx.size:
            if okk[k]:
                k += 1
                continue
            # 측정 불가 연속 구간 [k, e)
            e = k
            while e < idx.size and not okk[e]:
                e += 1
            prev_k, next_k = k - 1, e  # 양 끝 유효 관측(앞 끝은 잘랐으므로 항상 존재)
            span = tt[next_k] - tt[prev_k]
            if span <= max_interpolation_gap_ms:
                frac = (tt[k:e] - tt[prev_k]) / span
                vv[k:e] = vv[prev_k] + frac * (vv[next_k] - vv[prev_k])
                interp[k:e] = True
            else:
                pieces.append((piece_start, prev_k))
                piece_start = next_k
            k = e
        pieces.append((piece_start, idx.size - 1))
        for p_i, (a, b) in enumerate(pieces):
            if p_i > 0:
                breaks["OBSERVATION_GAP"] += 1
            seg = Segment(
                segment_id=len(segments),
                frame_idx=idx[a : b + 1],
                t=tt[a : b + 1],
                raw=vv[a : b + 1],
                observed=okk[a : b + 1].copy(),
                interpolated=interp[a : b + 1].copy(),
                started_by=run_reason if p_i == 0 else "OBSERVATION_GAP",
            )
            if seg.duration_ms < min_segment_duration_ms:
                seg.analyzable = False
                seg.flags.append("SHORT_SEGMENT")
            interp_total += int(seg.interpolated.sum())
            segments.append(seg)
    return SegmentationReport(
        segments=segments,
        break_counts=breaks,
        gap_count=breaks["FRAME_GAP"],
        interpolated_frames=interp_total,
        max_interval_ms=float(intervals.max()) if intervals.size else None,
        median_interval_ms=float(np.median(intervals)) if intervals.size else None,
    )


def resample_uniform(t: FloatArray, x: FloatArray, interval_ms: float) -> tuple[FloatArray, FloatArray]:
    """균일 간격 재표본화(선형). 구간 내부에서만 사용한다(구간을 넘어 잇지 않음)."""
    if t.size == 0:
        return t.copy(), x.copy()
    n = int(np.floor((t[-1] - t[0]) / interval_ms)) + 1
    grid = t[0] + np.arange(n, dtype=np.float64) * interval_ms
    return grid, np.interp(grid, t, x)
