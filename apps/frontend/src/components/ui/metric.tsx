import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { formatDelta, formatMetric } from "@/utils/format";

export interface MetricProps {
  label: string;
  value: number | null;
  unit: string;
  digits?: number;
  /** 이전 측정 대비 차이 — 개선/악화 색을 쓰지 않고 중립 텍스트로 표시 */
  delta?: number | null;
  deltaLabel?: string;
  hint?: ReactNode;
  size?: "md" | "lg";
  className?: string;
}

export function Metric({ label, value, unit, digits = 1, delta, deltaLabel = "이전 대비", hint, size = "md", className }: MetricProps) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <dt className="text-[13px] font-medium text-ink-2">{label}</dt>
      <dd className={cn("tabular font-bold text-navy", size === "lg" ? "text-[32px] leading-10" : "text-xl leading-7", value == null && "text-base text-ink-3")}>
        {formatMetric(value, unit, digits)}
      </dd>
      {delta !== undefined ? (
        <dd className="text-[13px] text-ink-2">
          {deltaLabel} <span className="tabular font-semibold text-ink">{formatDelta(delta, unit, digits)}</span>
        </dd>
      ) : null}
      {hint ? <dd className="text-[12.5px] text-ink-3">{hint}</dd> : null}
    </div>
  );
}
