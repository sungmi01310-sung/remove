"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip } from "./chart-tooltip";
import { AXIS, CONTEXT, GRID, SERIES } from "./palette";

export interface ComparisonRow {
  label: string;
  before: number | null;
  after: number | null;
}

export interface ComparisonChartProps {
  rows: ComparisonRow[];
  beforeLabel: string;
  afterLabel: string;
  unit: string;
  valueLabel: string;
  domain?: [number | "auto", number | "auto"];
}

/** 이전(회색 맥락) vs 최근(Primary) 가로 막대. 두 값은 같은 축 스케일을 공유한다. 개선/악화 색은 쓰지 않는다. */
export function ComparisonChart({ rows, beforeLabel, afterLabel, unit, valueLabel, domain = [0, "auto"] }: ComparisonChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, bottom: 20, left: 8 }} barGap={2} barCategoryGap="26%">
        <CartesianGrid stroke={GRID} horizontal={false} />
        <XAxis type="number" domain={domain} tick={{ fill: AXIS, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} label={{ value: `${valueLabel} (${unit})`, position: "insideBottom", offset: -12, fill: AXIS, fontSize: 12 }} />
        <YAxis type="category" dataKey="label" tick={{ fill: AXIS, fontSize: 12 }} tickLine={false} axisLine={false} width={92} />
        <Tooltip content={<ChartTooltip unit={unit} />} cursor={{ fill: "rgba(22,100,232,0.06)" }} />
        <Bar dataKey="before" name={beforeLabel} fill={CONTEXT} radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false} />
        <Bar dataKey="after" name={afterLabel} fill={SERIES[0]} radius={[0, 4, 4, 0]} maxBarSize={14} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}
