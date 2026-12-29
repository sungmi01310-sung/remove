/**
 * Normalized 좌표 → Canvas 픽셀 좌표 변환(순수 함수).
 * object-fit(contain/cover)에 따른 배율·Letterbox·Crop Offset, devicePixelRatio, 미러링을 반영한다.
 * 원본 좌표는 바꾸지 않고 '표시 좌표'만 계산한다. 미러링은 영상과 같은 방향으로 x만 반전한다.
 */
export type ObjectFit = "contain" | "cover";

export interface DisplayRect {
  /** 표시 영역(CSS px) 안에서 영상이 그려지는 위치·크기 */
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeDisplayRect(videoW: number, videoH: number, boxW: number, boxH: number, fit: ObjectFit): DisplayRect {
  if (videoW <= 0 || videoH <= 0 || boxW <= 0 || boxH <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  const scale = fit === "contain" ? Math.min(boxW / videoW, boxH / videoH) : Math.max(boxW / videoW, boxH / videoH);
  const width = videoW * scale;
  const height = videoH * scale;
  return { x: (boxW - width) / 2, y: (boxH - height) / 2, width, height };
}

/** 정규화 좌표 → Canvas 내부 픽셀(devicePixelRatio 반영). mirrored면 표시 영역 기준 좌우 반전 */
export function toCanvasPoint(nx: number, ny: number, rect: DisplayRect, boxW: number, mirrored: boolean, dpr: number): { x: number; y: number } {
  const cssX = rect.x + nx * rect.width;
  const cssY = rect.y + ny * rect.height;
  const x = mirrored ? boxW - cssX : cssX;
  return { x: x * dpr, y: cssY * dpr };
}

/** Canvas 버퍼 크기(실제 픽셀)와 CSS 크기를 분리해 설정 */
export function canvasBufferSize(boxW: number, boxH: number, dpr: number): { width: number; height: number } {
  return { width: Math.max(1, Math.round(boxW * dpr)), height: Math.max(1, Math.round(boxH * dpr)) };
}
