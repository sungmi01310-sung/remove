import { VideoOff } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface CameraViewportProps {
  /** 카메라 영역 접근성 설명 */
  label: string;
  /** 영상이 없을 때 가운데 안내 */
  placeholder?: ReactNode;
  /** 스켈레톤 등 오버레이 */
  children?: ReactNode;
  /** 좌상단 상태 칩 */
  topLeft?: ReactNode;
  /** 우상단 칩 */
  topRight?: ReactNode;
  /** 하단 오버레이(안내 문구) */
  bottom?: ReactNode;
  /** 기준 가이드(삼분할·중심선) 표시 */
  guides?: boolean;
  dimmed?: boolean;
  className?: string;
  aspect?: string;
}

/**
 * 카메라·영상 분석 무대. STEP 04에서는 실제 카메라를 열지 않는다(STEP 08에서 getUserMedia + MediaPipe 연결).
 * 이 컴포넌트는 영상 자리, 기준선, 오버레이 레이어 구조만 제공한다.
 */
export function CameraViewport({ label, placeholder, children, topLeft, topRight, bottom, guides = true, dimmed, className, aspect = "aspect-video" }: CameraViewportProps) {
  return (
    <div role="img" aria-label={label} className={cn("relative w-full overflow-hidden rounded-lg bg-[#0B1626]", aspect, className)}>
      {guides ? (
        <svg aria-hidden className="absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100">
          {[33.33, 66.66].map((v) => (
            <g key={v}>
              <line x1={v} y1="0" x2={v} y2="100" stroke="#203553" strokeWidth="0.25" vectorEffect="non-scaling-stroke" />
              <line x1="0" y1={v} x2="100" y2={v} stroke="#203553" strokeWidth="0.25" vectorEffect="non-scaling-stroke" />
            </g>
          ))}
          <line x1="50" y1="4" x2="50" y2="96" stroke="#3A5A85" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : null}
      {children ? <div className={cn("absolute inset-0 flex justify-center", dimmed && "opacity-40")}>{children}</div> : null}
      {!children && placeholder !== null ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-[#b8c7db]">
          {placeholder ?? (
            <>
              <VideoOff aria-hidden className="size-10" />
              <p className="text-sm">카메라가 꺼져 있습니다</p>
            </>
          )}
        </div>
      ) : null}
      {topLeft ? <div className="absolute left-3 top-3 flex flex-wrap gap-2">{topLeft}</div> : null}
      {topRight ? <div className="absolute right-3 top-3 flex flex-wrap justify-end gap-2">{topRight}</div> : null}
      {bottom ? <div className="absolute inset-x-3 bottom-3">{bottom}</div> : null}
    </div>
  );
}

/** 영상 위 반투명 칩 */
export function StageChip({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "live" | "demo" | "warn" }) {
  const cls = {
    neutral: "bg-[#12243B]/85 text-[#dbe5f2]",
    live: "bg-[#12243B]/85 text-white",
    demo: "bg-[#fff7e0] text-[#5c3b00]",
    warn: "bg-[#fef5e7] text-[#78350f]",
  }[tone];
  return <span className={cn("inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[12px] font-semibold", cls)}>{children}</span>;
}
