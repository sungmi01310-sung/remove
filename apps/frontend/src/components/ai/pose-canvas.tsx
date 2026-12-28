import type { Landmark } from "@remove/shared-types";
import { cn } from "@/lib/cn";
import { LandmarkOverlay, type AngleLabel } from "./landmark-overlay";

export interface PoseCanvasProps {
  landmarks: Landmark[];
  highlight?: number[];
  angles?: AngleLabel[];
  /** 정면 측정 기준선(어깨·골반 수평선, 중심선) */
  referenceLines?: boolean;
  /** 데모 스켈레톤 표식 (필수: 실제 인식 결과처럼 보이지 않게) */
  demoLabel?: string;
  minVisibility?: number;
  className?: string;
}

/**
 * 포즈 렌더링 표면. 정사각 영역(이미지 정규화 좌표 0~1)을 영상 높이에 맞춰 가운데 배치한다.
 * STEP 04: SVG 렌더링(SSR·접근성·테스트 용이). STEP 08에서 실시간 30fps가 필요하면 <canvas> 구현으로 교체할 수 있도록
 * props를 렌더링 방식과 무관하게 정의했다.
 */
export function PoseCanvas({ landmarks, highlight, angles, referenceLines, demoLabel, minVisibility, className }: PoseCanvasProps) {
  const L = (i: number) => landmarks.find((l) => l.index === i);
  const ls = L(11);
  const rs = L(12);
  const lh = L(23);
  const rh = L(24);
  return (
    <svg aria-hidden viewBox="0 0 100 100" className={cn("h-full w-auto max-w-full", className)} preserveAspectRatio="xMidYMid meet">
      {referenceLines && ls && rs && lh && rh ? (
        <g stroke="#F59E0B" strokeWidth="0.35" strokeDasharray="1.5 1.2" opacity="0.9">
          <line x1={rs.x * 100 - 8} y1={((ls.y + rs.y) / 2) * 100} x2={ls.x * 100 + 8} y2={((ls.y + rs.y) / 2) * 100} />
          <line x1={rs.x * 100} y1={rs.y * 100} x2={ls.x * 100} y2={ls.y * 100} stroke="#FBBF24" strokeDasharray="none" strokeWidth="0.5" />
          <line x1={rh.x * 100 - 8} y1={((lh.y + rh.y) / 2) * 100} x2={lh.x * 100 + 8} y2={((lh.y + rh.y) / 2) * 100} />
          <line x1={rh.x * 100} y1={rh.y * 100} x2={lh.x * 100} y2={lh.y * 100} stroke="#FBBF24" strokeDasharray="none" strokeWidth="0.5" />
        </g>
      ) : null}
      <LandmarkOverlay landmarks={landmarks} highlight={highlight} angles={angles} minVisibility={minVisibility} />
      {demoLabel ? (
        <text x="50" y="4" textAnchor="middle" fontSize="2.8" fill="#FDE68A" fontWeight="600">
          {demoLabel}
        </text>
      ) : null}
    </svg>
  );
}
