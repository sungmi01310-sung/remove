"use client";

import { POSE_CONNECTIONS, type PostureRepresentativeFrame } from "@remove/shared-types";
import { cn } from "@/lib/cn";
import { formatMetric } from "../constants/posture-labels";

/** Metric별 근거 관절(강조 표시) */
const EVIDENCE: Record<string, number[]> = {
  SHOULDER_TILT_DEG: [11, 12],
  SHOULDER_HEIGHT_OFFSET_RATIO: [11, 12, 23, 24],
  HIP_LINE_TILT_DEG: [23, 24],
  HIP_HEIGHT_OFFSET_RATIO: [11, 12, 23, 24],
  FRONT_TRUNK_LEAN_DEG: [11, 12, 23, 24],
  TRUNK_LATERAL_OFFSET_RATIO: [11, 12, 23, 24],
  HEAD_TILT_2D_DEG: [7, 8],
  SIDE_HEAD_SHOULDER_OFFSET_RATIO: [7, 8, 11, 12, 23, 24],
  SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO: [7, 8, 11, 12, 23, 24],
  EAR_SHOULDER_LINE_ANGLE_DEG: [7, 8, 11, 12],
  SIDE_TRUNK_LEAN_DEG: [11, 12, 23, 24],
};

/**
 * 측정 근거 시각화: 분석에 실제 사용된 대표 프레임의 좌표만 그린다(원본 영상은 저장하지 않으므로 영상·인물 이미지 없음).
 * 원본 영상 방향(거울 표시 아님)으로 그리며, 영상 수평·수직 기준선과 어깨·엉덩이 중심, 몸통 중심축을 함께 표시한다.
 * 이 프레임 자체의 측정값과 세션 대표값(중앙값)을 구분해 표시한다.
 */
export function PostureEvidence({
  frame,
  metric,
  sessionValue,
  unit,
}: {
  frame: PostureRepresentativeFrame;
  metric: string;
  sessionValue: number | null;
  unit: "deg" | "ratio";
}) {
  const w = frame.frameWidth;
  const h = frame.frameHeight;
  const vb = 400;
  const scale = vb / Math.max(w, h);
  const W = w * scale;
  const H = h * scale;
  const pt = (i: number) => {
    const l = frame.landmarks[i];
    if (!l || l[0] === null || l[1] === null) return null;
    return { x: l[0] * W, y: l[1] * H, v: l[2] };
  };
  const mid = (a: number, b: number) => {
    const p = pt(a);
    const q = pt(b);
    return p && q ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : null;
  };
  const sc = mid(11, 12);
  const hc = mid(23, 24);
  const hl = new Set(EVIDENCE[metric] ?? []);
  const frameValue = frame.metricValues[metric] ?? null;
  return (
    <figure className="flex flex-col gap-2" data-testid="posture-evidence">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[420px] rounded-md border border-line bg-[#0f1b2d]" role="img" aria-label="대표 프레임 관절 좌표와 측정 기준선">
        {sc ? <line x1={0} x2={W} y1={sc.y} y2={sc.y} stroke="#9FB0C6" strokeDasharray="4 4" strokeWidth={1} /> : null}
        {hc ? <line x1={hc.x} x2={hc.x} y1={0} y2={H} stroke="#9FB0C6" strokeDasharray="4 4" strokeWidth={1} /> : null}
        {POSE_CONNECTIONS.map(([a, b]) => {
          const p = pt(a);
          const q = pt(b);
          if (!p || !q) return null;
          const on = hl.has(a) && hl.has(b);
          return <line key={`${a}-${b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={on ? "#4C8DFF" : "#5B6B80"} strokeWidth={on ? 2.5 : 1.2} />;
        })}
        {sc && hc ? <line x1={hc.x} y1={hc.y} x2={sc.x} y2={sc.y} stroke="#F2B544" strokeWidth={2} /> : null}
        {frame.landmarks.map((_, i) => {
          const p = pt(i);
          if (!p) return null;
          return <circle key={i} cx={p.x} cy={p.y} r={hl.has(i) ? 4 : 2} fill={hl.has(i) ? "#4C8DFF" : "#9FB0C6"} opacity={p.v !== null && p.v < 0.5 ? 0.4 : 1} />;
        })}
        {sc ? <circle cx={sc.x} cy={sc.y} r={4} fill="#F2B544" /> : null}
        {hc ? <circle cx={hc.x} cy={hc.y} r={4} fill="#F2B544" /> : null}
      </svg>
      <figcaption className="text-[12.5px] text-ink-2">
        <span className={cn("font-semibold text-ink")}>대표 프레임 #{frame.frameIndex}</span> ({(frame.relativeTimeMs / 1000).toFixed(1)}초) 이 프레임의 값 {formatMetric(frameValue, unit)} · 세션 대표값(중앙값){" "}
        {formatMetric(sessionValue, unit)}
        <br />
        점선: 영상 수평(어깨 중심 높이)·수직(엉덩이 중심) 기준선 · 노란 선: 몸통 중심축(엉덩이 중심→어깨 중심) · 파란색: 이 항목의 근거 관절. 원본 영상 방향으로 표시합니다.
      </figcaption>
    </figure>
  );
}
