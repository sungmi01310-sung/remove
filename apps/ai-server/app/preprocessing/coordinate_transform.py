"""좌표계 변환(문서 55).

- IMAGE_NORMALIZED: MediaPipe 정규화 좌표(0~1, 원본 영상 기준, y 아래쪽 +).
- IMAGE_PIXELS:     x_px = x_n × width, y_px = y_n × height (종횡비 보정 — 각도는 반드시 이 단계 이후 계산).
- IMAGE_CARTESIAN:  X = x_px, Y = −y_px (y 위쪽 +).
- 거울 표시(CSS·Canvas)는 화면 전용이며 STEP 08 좌표는 원본 영상 기준이므로 측정 좌표를 뒤집지 않는다.
- ESTIMATED_WORLD_3D(world 좌표)는 별도 배열로 보존하고 2D 측정과 섞지 않는다.
"""

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray


def normalized_to_pixels(
    xy: NDArray[np.float64], width: NDArray[np.float64] | float, height: NDArray[np.float64] | float
) -> NDArray[np.float64]:
    """xy: (..., 2) 정규화 좌표. width/height는 스칼라 또는 앞 차원에 브로드캐스트 가능한 배열."""
    w = np.asarray(width, dtype=np.float64)
    h = np.asarray(height, dtype=np.float64)
    out = np.empty_like(xy, dtype=np.float64)
    out[..., 0] = xy[..., 0] * (w[..., None] if w.ndim else w)
    out[..., 1] = xy[..., 1] * (h[..., None] if h.ndim else h)
    return out


def pixels_to_cartesian(px: NDArray[np.float64]) -> NDArray[np.float64]:
    out = px.astype(np.float64, copy=True)
    out[..., 1] = -out[..., 1]
    return out


def normalized_to_cartesian(
    xy: NDArray[np.float64], width: NDArray[np.float64] | float, height: NDArray[np.float64] | float
) -> NDArray[np.float64]:
    return pixels_to_cartesian(normalized_to_pixels(xy, width, height))


def mirror_normalized_x(xy: NDArray[np.float64]) -> NDArray[np.float64]:
    """화면 거울 표시 좌표(x' = 1 − x). 측정에는 사용하지 않으며 테스트·표시 변환 확인용."""
    out = xy.astype(np.float64, copy=True)
    out[..., 0] = 1.0 - out[..., 0]
    return out
