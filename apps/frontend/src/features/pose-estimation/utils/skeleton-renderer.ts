/**
 * Canvas Skeleton 렌더러. 색은 '모델 추적 품질'만 뜻한다(신체 정상/비정상 판정 아님).
 * - 연결선: Primary Blue, 추적 관절: 파란 테두리 + 흰 점, 가시성 낮은 관절: 흐리게, 미검출: 그리지 않음
 * - 사람이 없으면 이전 Skeleton을 남기지 않고 지운다.
 */
import { POSE_CONNECTIONS, type PoseLandmarkTuple } from "@remove/shared-types";
import { POSE_QUALITY_CONFIG } from "../constants/pose-config";
import { computeDisplayRect, toCanvasPoint, type ObjectFit } from "./coordinate-transform";

const PRIMARY = "#1664e8";
const HIGHLIGHT = "#e8710a";

export interface RenderOptions {
  videoWidth: number;
  videoHeight: number;
  boxWidth: number;
  boxHeight: number;
  fit: ObjectFit;
  mirrored: boolean;
  dpr: number;
  showSkeleton: boolean;
  showPoints: boolean;
  /** STEP 10: 측정에 쓰는 관절(예: 어깨·팔꿈치·손목) — 측정 부위 표시일 뿐 판정 아님 */
  highlight?: readonly number[];
}

export function renderSkeleton(ctx: CanvasRenderingContext2D, landmarks: PoseLandmarkTuple[] | null, o: RenderOptions): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (!landmarks || (!o.showSkeleton && !o.showPoints)) return;
  const rect = computeDisplayRect(o.videoWidth, o.videoHeight, o.boxWidth, o.boxHeight, o.fit);
  const pts = landmarks.map((t) => toCanvasPoint(t[0], t[1], rect, o.boxWidth, o.mirrored, o.dpr));
  const thr = POSE_QUALITY_CONFIG.visibilityThreshold;
  const vis = (i: number) => {
    const v = landmarks[i]![3];
    return v === null || v >= thr;
  };
  if (o.showSkeleton) {
    ctx.lineWidth = 3 * o.dpr;
    ctx.lineCap = "round";
    for (const [a, b] of POSE_CONNECTIONS) {
      const good = vis(a) && vis(b);
      ctx.strokeStyle = good ? PRIMARY : "rgba(22,100,232,0.25)";
      ctx.beginPath();
      ctx.moveTo(pts[a]!.x, pts[a]!.y);
      ctx.lineTo(pts[b]!.x, pts[b]!.y);
      ctx.stroke();
    }
  }
  if (o.showPoints) {
    for (let i = 0; i < pts.length; i++) {
      const good = vis(i);
      ctx.beginPath();
      ctx.arc(pts[i]!.x, pts[i]!.y, (good ? 4.5 : 3.5) * o.dpr, 0, Math.PI * 2);
      ctx.fillStyle = good ? "#ffffff" : "rgba(255,255,255,0.35)";
      ctx.fill();
      ctx.lineWidth = 2 * o.dpr;
      ctx.strokeStyle = good ? PRIMARY : "rgba(22,100,232,0.35)";
      ctx.stroke();
    }
  }
  // 측정 관절 강조: 세 관절(A-B-C)을 잇는 두 선분 + 큰 점(주황). 가시성이 낮으면 강조하지 않는다
  const hl = o.highlight;
  if (hl && hl.length === 3 && hl.every((i) => i < pts.length && vis(i))) {
    ctx.lineWidth = 5 * o.dpr;
    ctx.lineCap = "round";
    ctx.strokeStyle = HIGHLIGHT;
    ctx.beginPath();
    ctx.moveTo(pts[hl[0]!]!.x, pts[hl[0]!]!.y);
    ctx.lineTo(pts[hl[1]!]!.x, pts[hl[1]!]!.y);
    ctx.lineTo(pts[hl[2]!]!.x, pts[hl[2]!]!.y);
    ctx.stroke();
    for (const i of hl) {
      ctx.beginPath();
      ctx.arc(pts[i]!.x, pts[i]!.y, 7 * o.dpr, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.lineWidth = 3 * o.dpr;
      ctx.strokeStyle = HIGHLIGHT;
      ctx.stroke();
    }
  }
}
