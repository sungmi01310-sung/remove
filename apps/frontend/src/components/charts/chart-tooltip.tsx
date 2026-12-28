"use client";

import type { ReactNode } from "react";

interface TooltipPayloadItem {
  name?: string | number;
  value?: number | string | null | Array<number | string>;
  color?: string;
  stroke?: string;
  fill?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
  strokeDasharray?: string | number;
}

export interface ChartTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<TooltipPayloadItem>;
  label?: ReactNode;
  unit?: string;
  labelFormatter?: (label: unknown) => ReactNode;
  valueFormatter?: (value: number) => string;
}

/** 공통 툴팁: 텍스트는 텍스트 색, 시리즈 색은 표식에만 사용 */
export function ChartTooltip({ active, payload, label, unit = "", labelFormatter, valueFormatter }: ChartTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-36 rounded-md border border-line bg-surface px-3 py-2 text-[12.5px] shadow-md">
      <p className="mb-1 font-semibold text-ink">{labelFormatter ? labelFormatter(label) : label}</p>
      <ul className="flex flex-col gap-0.5">
        {payload.map((p) => {
          const raw = Array.isArray(p.value) ? p.value[0] : p.value;
          const num = typeof raw === "number" ? raw : null;
          return (
            <li key={String(p.dataKey)} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-ink-2">
                <span aria-hidden className="inline-block h-0.5 w-3" style={{ background: p.stroke ?? p.color ?? p.fill }} />
                {p.name}
              </span>
              <span className="tabular font-semibold text-ink">{num == null ? "인식 안 됨" : `${valueFormatter ? valueFormatter(num) : num}${unit}`}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
