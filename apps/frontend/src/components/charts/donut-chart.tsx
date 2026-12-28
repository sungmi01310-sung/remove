"use client";

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { ChartTooltip } from "./chart-tooltip";

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

/** 비율 표시(예: 계획 대비 완료). 가운데에 핵심 수치를 텍스트로 함께 보여 준다. */
export function DonutChart({ segments, centerValue, centerLabel, unit = "" }: { segments: DonutSegment[]; centerValue: string; centerLabel: string; unit?: string }) {
  return (
    <div className="relative h-full w-full">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <PieChart>
          <Tooltip content={<ChartTooltip unit={unit} />} />
          <Pie data={segments} dataKey="value" nameKey="label" innerRadius="64%" outerRadius="92%" paddingAngle={2} stroke="#fff" strokeWidth={2} startAngle={90} endAngle={-270} isAnimationActive={false}>
            {segments.map((s) => (
              <Cell key={s.label} fill={s.color} />
            ))}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="tabular text-2xl font-bold text-navy">{centerValue}</span>
        <span className="text-[12px] text-ink-2">{centerLabel}</span>
      </div>
    </div>
  );
}
