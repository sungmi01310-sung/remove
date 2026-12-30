"""보행 구간 검출(문서 87 §Walking Segment).

녹화 전체가 보행은 아니다. 관측 구간(signals 단계에서 분리) 안의 균일 격자마다 상태를 붙인다:
    LOST_TRACKING      골반 중심 측정 불가
    STOPPED            진행축 속도 |v| < minWalkingSpeed (몸통 길이/초)
    TURNING            선택 진행 방향과 반대로 이동(방향 전환·되돌아가기)
    WALKING_CANDIDATE  선택 방향으로 이동
연속 WALKING_CANDIDATE 구간이 다음을 모두 만족해야 VALID_WALKING_SEGMENT:
    - 길이 ≥ minSegmentDurationMs
    - 발 교대 움직임 근거: 좌우 뒤꿈치 상대 위치 차이(left − right)의 부호 변화 ≥ 2회
      (차이 Signal이 구간의 50% 미만에서만 측정되면, 한 발 뒤꿈치 Signal의 Peak ≥ 2개로 대체 — SINGLE_FOOT_OSCILLATION)
    한 번의 다리 움직임·제자리 다리 흔들기(골반 정지)는 보행으로 확정하지 않는다.
첫 보행 이전의 STOPPED는 PREPARATION으로 표시한다. 조건 미달 이동 구간은 INSUFFICIENT_DATA(사유 포함).
설정값은 기술 검증용이며 의료 기준이 아니다.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray
from scipy.signal import find_peaks

from app.analysis.gait.registry import GaitConfig
from app.analysis.gait.signals import finite_runs

FloatArray = NDArray[np.float64]
BoolArray = NDArray[np.bool_]


@dataclass
class Span:
    segment_id: int
    label: str
    start_index: int
    end_index: int  # exclusive (격자)
    start_ms: float
    end_ms: float
    reason: str | None = None
    evidence: str | None = None

    @property
    def duration_ms(self) -> float:
        return self.end_ms - self.start_ms

    def to_dict(self) -> dict[str, Any]:
        return {
            "segmentId": self.segment_id,
            "label": self.label,
            "startMs": self.start_ms,
            "endMs": self.end_ms,
            "durationMs": self.duration_ms,
            "reason": self.reason,
            "evidence": self.evidence,
        }


def _labels(t: FloatArray, hip_x: FloatArray, scale: float, sign: int, cfg: GaitConfig) -> list[str]:
    n = t.size
    out = ["LOST_TRACKING"] * n
    ok = np.isfinite(hip_x)
    if ok.sum() < 3:
        return out
    # 진행축 속도: 창 길이(speedWindowMs) 중심 차분 — 격자 단위 미분보다 잡음에 강하다
    half = max(1, int(round(cfg.speed_window_ms / 2.0 / cfg.resample_interval_ms)))
    v = np.full(n, np.nan)
    for a, b in finite_runs(ok):
        for i in range(a, b):
            lo, hi = max(a, i - half), min(b - 1, i + half)
            if hi - lo >= half and t[hi] > t[lo]:
                v[i] = (hip_x[hi] - hip_x[lo]) / ((t[hi] - t[lo]) / 1000.0) * sign / scale
    for i in range(n):
        if not np.isfinite(v[i]):
            continue
        if abs(v[i]) < cfg.min_walking_speed:
            out[i] = "STOPPED"
        elif v[i] < 0:
            out[i] = "TURNING"
        else:
            out[i] = "WALKING_CANDIDATE"
    return out


def _alternation(left: FloatArray, right: FloatArray, cfg: GaitConfig) -> tuple[bool, str]:
    diff = left - right
    fin = np.isfinite(diff)
    if diff.size and fin.mean() >= 0.5:
        s = np.sign(diff[fin])
        s = s[s != 0]
        crossings = int((np.diff(s) != 0).sum()) if s.size > 1 else 0
        return crossings >= 2, f"LEFT_RIGHT_ALTERNATION_CROSSINGS_{crossings}"
    best = 0
    for sig in (left, right):
        for a, b in finite_runs(np.isfinite(sig)):
            if b - a >= 5:
                pk, _ = find_peaks(sig[a:b], prominence=cfg.min_peak_prominence)
                best = max(best, int(pk.size))
    return best >= 2, f"SINGLE_FOOT_OSCILLATION_PEAKS_{best}"


def detect_walking_segments(
    segment_id: int,
    t: FloatArray,
    hip_x: FloatArray,
    left_heel: FloatArray,
    right_heel: FloatArray,
    scale: float,
    sign: int,
    cfg: GaitConfig,
) -> tuple[list[Span], BoolArray]:
    """반환: (구간 목록, 격자별 VALID_WALKING_SEGMENT 마스크)."""
    labels = _labels(t, hip_x, scale, sign, cfg)
    valid = np.zeros(t.size, dtype=bool)
    spans: list[Span] = []
    i = 0
    while i < len(labels):
        j = i
        while j < len(labels) and labels[j] == labels[i]:
            j += 1
        spans.append(Span(segment_id, labels[i], i, j, float(t[i]), float(t[j - 1])))
        i = j
    seen_walking = False
    for s in spans:
        if s.label == "WALKING_CANDIDATE":
            if s.duration_ms < cfg.min_segment_duration_ms:
                s.label, s.reason = "INSUFFICIENT_DATA", "SHORT_WALKING_SEGMENT"
            else:
                ok, ev = _alternation(
                    left_heel[s.start_index : s.end_index], right_heel[s.start_index : s.end_index], cfg
                )
                s.evidence = ev
                if ok:
                    s.label = "VALID_WALKING_SEGMENT"
                    valid[s.start_index : s.end_index] = True
                    seen_walking = True
                else:
                    s.label, s.reason = "INSUFFICIENT_DATA", "NO_ALTERNATING_FOOT_MOTION"
        elif s.label == "STOPPED" and not seen_walking:
            s.label = "PREPARATION"
        elif s.label == "TURNING":
            s.reason = "OPPOSITE_TO_SELECTED_DIRECTION"
    return spans, valid
