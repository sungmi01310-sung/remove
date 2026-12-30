"""보행 주기별 관절 각도 통계(문서 90 §Joint Angle).

각도 계산은 STEP 10 joint_angles.v_interior_angle(atan2 기반 내부각, IMAGE_CARTESIAN_PX)을 재사용한다(landmarks.py).
    KNEE_FLEXION_PROXY_DEG          = 180° − 내부각(Hip−Knee−Ankle)
    ANKLE_INCLUDED_ANGLE_DEG        = 내부각(Knee−Ankle−FootIndex)  ≠ 실제 Dorsiflexion
    TRUNK_THIGH_INCLUDED_ANGLE_DEG  = 내부각(Shoulder−Hip−Knee)     ≠ 해부학적 Hip Flexion
    SIDE_TRUNK_LEAN_DEG             = 골반중심→어깨중심 벡터와 수직축 부호 각도(진행 방향 +)

주기별 통계는 **실제 관측 프레임**(보간 제외)만 사용: Minimum, Maximum, Observed Range, Median, IQR, MAD,
Valid Observation Coverage(주기 안 기록 프레임 중 각도 측정 가능 비율).
"""

from __future__ import annotations

from typing import Any

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]


def cycle_angle_stats(t: FloatArray, angle: FloatArray, start_ms: float, end_ms: float) -> dict[str, Any]:
    inside = (t >= start_ms) & (t <= end_ms)
    total = int(inside.sum())
    vals = angle[inside]
    vals = vals[np.isfinite(vals)]
    n = int(vals.size)
    if n == 0:
        return {
            "validSamples": 0,
            "recordedFrames": total,
            "coverage": 0.0 if total else None,
            "minimum": None,
            "maximum": None,
            "observedRange": None,
            "median": None,
            "iqr": None,
            "mad": None,
        }
    q1, med, q3 = np.percentile(vals, [25, 50, 75])
    return {
        "validSamples": n,
        "recordedFrames": total,
        "coverage": n / total if total else None,
        "minimum": float(vals.min()),
        "maximum": float(vals.max()),
        "observedRange": float(vals.max() - vals.min()),
        "median": float(med),
        "iqr": float(q3 - q1),
        # MAD = median(|x − median(x)|) (scale=1, scipy median_abs_deviation과 같은 정의 — 주기별 호출 오버헤드 제거)
        "mad": float(np.median(np.abs(vals - med))),
    }
