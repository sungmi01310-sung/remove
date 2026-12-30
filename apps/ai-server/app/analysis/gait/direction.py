"""측면 보행 진행 방향 검증(문서 87 §진행 방향).

기본 방향은 사용자가 선택한 walkingDirection이다. 실제 골반 중심(hipCenterX) 이동으로 보조 검증한다.
첫·마지막 프레임 비교만 하지 않는다:
    1. Theil–Sen 강건 회귀(scipy.stats.theilslopes)로 hipCenterX(px) ~ 시간(s) 기울기 → 몸통 길이/초
       (긴 세션은 균등 간격 최대 500점 — 모든 쌍 기울기의 O(n²) 메모리 방지, 같은 입력 → 같은 결과)
    2. 순수 이동량 = 기울기 × 관측 시간 / torsoScale
    3. 짧은 창(speedWindowMs) 속도의 부호 일관성 = (전체 방향과 같은 부호인 이동 창) / (이동 창)
    4. 전체 방향과 반대 부호로 turnMinDurationMs 이상 이어진 이동 → 방향 전환

상태: STATIONARY(이동 창 < 20%) > TURN_DETECTED > STATIONARY(순수 이동량 부족)
> DIRECTION_UNCERTAIN > DIRECTION_MISMATCH
> DIRECTION_CONFIRMED. 방향 전환은 선택 방향(없으면 관측 방향) 기준으로 판단한다(왕복 보행은 순수 이동량이 0에 가까움).
카메라 자체가 움직이면 신체 중심 이동이 실제 진행 방향이라는 보장이 없다 — 이 엔진은 카메라 움직임을 확인할 수 없으므로
항상 CAMERA_MOTION_NOT_VERIFIABLE을 기록한다.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import NDArray
from scipy.stats import theilslopes

from app.analysis.gait.registry import GaitConfig
from app.analysis.gait.signals import finite_runs

FloatArray = NDArray[np.float64]
THEIL_SEN_MAX_POINTS = 500


def windowed_velocity(t: FloatArray, x: FloatArray, window_ms: float) -> tuple[FloatArray, FloatArray]:
    """창 단위 속도(px/s): 창마다 Theil–Sen 기울기 대신 양 끝 중앙값 차이(잡음에 강하고 빠름)."""
    ok = np.isfinite(x)
    t, x = t[ok], x[ok]
    if t.size < 4:
        return np.empty(0), np.empty(0)
    edges = np.arange(t[0], t[-1] + window_ms, window_ms)
    centers, vels = [], []
    for a, b in zip(edges[:-1], edges[1:], strict=True):
        m = (t >= a) & (t < b)
        if m.sum() < 3:
            continue
        tt, xx = t[m], x[m]
        half = tt.size // 2
        dt = (np.median(tt[half:]) - np.median(tt[:half])) / 1000.0
        if dt <= 0:
            continue
        centers.append((a + b) / 2.0)
        vels.append((np.median(xx[half:]) - np.median(xx[:half])) / dt)
    return np.asarray(centers), np.asarray(vels)


def detect_direction(
    t: FloatArray, hip_x: FloatArray, scale_px: float | None, selected_sign: int | None, cfg: GaitConfig
) -> dict[str, Any]:
    base: dict[str, Any] = {
        "selectedDirectionSign": selected_sign,
        "observedDirectionSign": None,
        "robustSlopeBodyScalePerSecond": None,
        "netDisplacementBodyScale": None,
        "directionConsistency": None,
        "movingWindowCount": 0,
        "turnCount": 0,
        "method": "THEIL_SEN_HIP_CENTER_X",
        "flags": ["CAMERA_MOTION_NOT_VERIFIABLE"],
    }
    ok = np.isfinite(hip_x) & np.isfinite(t)
    if ok.sum() < 10 or not scale_px:
        return {**base, "status": "DIRECTION_UNCERTAIN", "reason": "INSUFFICIENT_HIP_OBSERVATIONS"}
    ts, xs = t[ok] / 1000.0, hip_x[ok]
    # Theil–Sen은 모든 점 쌍의 기울기를 만든다(메모리 O(n²)) — 균등 간격 최대 THEIL_SEN_MAX_POINTS개로 결정적 축소
    sel = np.unique(np.linspace(0, ts.size - 1, min(ts.size, THEIL_SEN_MAX_POINTS)).round().astype(int))
    slope = float(theilslopes(xs[sel], ts[sel])[0])
    duration = float(ts[-1] - ts[0])
    slope_bs = slope / scale_px
    net = slope_bs * duration
    observed = 1 if slope > 0 else -1
    _, v = windowed_velocity(t[ok], hip_x[ok], cfg.speed_window_ms)
    v_bs = v / scale_px
    moving = np.abs(v_bs) >= cfg.min_walking_speed
    consistency = float((np.sign(v_bs[moving]) == observed).mean()) if moving.any() else None
    # 방향 전환: 기준 방향(선택 방향, 없으면 관측 방향)과 반대 부호 이동 창이 turnMinDurationMs 이상 연속
    ref = selected_sign if selected_sign is not None else observed
    opposite = moving & (np.sign(v_bs) == -ref)
    same = moving & (np.sign(v_bs) == ref)
    need = max(1, int(np.ceil(cfg.turn_min_duration_ms / cfg.speed_window_ms)))
    turns = sum(1 for a, b in finite_runs(opposite) if b - a >= need) if same.any() else 0
    base.update(
        observedDirectionSign=observed,
        robustSlopeBodyScalePerSecond=slope_bs,
        netDisplacementBodyScale=net,
        directionConsistency=consistency,
        movingWindowCount=int(moving.sum()),
        turnCount=int(turns),
    )
    moving_fraction = float(moving.mean()) if moving.size else 0.0
    if not moving.any() or moving_fraction < 0.2:
        return {**base, "status": "STATIONARY", "reason": "INSUFFICIENT_MOVEMENT"}
    if turns:
        return {**base, "status": "TURN_DETECTED", "reason": "OPPOSITE_DIRECTION_MOVEMENT"}
    if abs(net) < cfg.min_total_displacement:
        return {**base, "status": "STATIONARY", "reason": "INSUFFICIENT_FORWARD_DISPLACEMENT"}
    if consistency is None or consistency < cfg.min_direction_consistency:
        return {**base, "status": "DIRECTION_UNCERTAIN", "reason": "LOW_DIRECTION_CONSISTENCY"}
    if selected_sign is not None and observed != selected_sign:
        return {**base, "status": "DIRECTION_MISMATCH", "reason": "OBSERVED_DIRECTION_DIFFERS_FROM_SELECTED"}
    return {**base, "status": "DIRECTION_CONFIRMED", "reason": None}
