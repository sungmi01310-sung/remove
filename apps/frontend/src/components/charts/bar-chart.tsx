"use client";

import { Bar, BarChart as RBarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip } from "./chart-tooltip";
import { AXIS, GRID, REFERENCE, type SeriesSpec } from "./palette";

export interface BarChartProps {
  data: Array<Record<string, number | string | null>>;
  categoryKey: string;
  series: SeriesSpec[];
  xLabel: string;
  yLabel: string;
  yUnit?: string;
  yDomain?: [number | "auto", number | "auto"];
  reference?: { y: number; label: string };
  valueFormatter?: (v: number) => string;
  /** 건수처럼 정수만 있는 값 */
  integer?: boolean;
}

export function BarChart({ data, categoryKey, series, xLabel, yLabel, yUnit = "", yDomain = [0, "auto"], reference, valueFormatter, integer = false }: BarChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <RBarChart data={data} margin={{ top: 8, right: 12, bottom: 24, left: 4 }} barGap={2} barCategoryGap="28%">
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey={categoryKey} tick={{ fill: AXIS, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} label={{ value: xLabel, position: "insideBottom", offset: -14, fill: AXIS, fontSize: 12 }} />
        <YAxis domain={yDomain} allowDecimals={!integer} tick={{ fill: AXIS, fontSize: 12 }} tickLine={false} axisLine={false} width={58} tickFormatter={valueFormatter} label={{ value: yLabel, angle: -90, position: "insideLeft", offset: 4, fill: AXIS, fontSize: 12, style: { textAnchor: "middle" } }} />
        <Tooltip content={<ChartTooltip unit={yUnit} valueFormatter={valueFormatter} />} cursor={{ fill: "rgba(22,100,232,0.06)" }} />
        {reference ? <ReferenceLine y={reference.y} stroke={REFERENCE} strokeDasharray="5 4" label={{ value: reference.label, position: "insideTopRight", fill: AXIS, fontSize: 11 }} /> : null}
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} stroke="#fff" strokeWidth={1} />
        ))}
      </RBarChart>
    </ResponsiveContainer>
  );
}
