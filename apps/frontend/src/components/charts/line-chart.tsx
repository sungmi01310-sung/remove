"use client";

import { CartesianGrid, Line, LineChart as RLineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip } from "./chart-tooltip";
import { AXIS, GRID, REFERENCE, type SeriesSpec } from "./palette";

export interface LineChartProps {
  data: Array<Record<string, number | string | null>>;
  xKey: string;
  series: SeriesSpec[];
  xLabel: string;
  yLabel: string;
  yUnit?: string;
  yDomain?: [number | "auto", number | "auto"];
  references?: Array<{ y?: number; x?: number; label: string }>;
  xTickFormatter?: (v: number | string) => string;
  tooltipLabelFormatter?: (v: unknown) => string;
  dots?: boolean;
}

export function LineChart({ data, xKey, series, xLabel, yLabel, yUnit = "", yDomain = ["auto", "auto"], references = [], xTickFormatter, tooltipLabelFormatter, dots = false }: LineChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <RLineChart data={data} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis
          dataKey={xKey}
          tick={{ fill: AXIS, fontSize: 12 }}
          tickLine={false}
          axisLine={{ stroke: GRID }}
          tickFormatter={xTickFormatter}
          minTickGap={24}
          label={{ value: xLabel, position: "insideBottom", offset: -14, fill: AXIS, fontSize: 12 }}
        />
        <YAxis
          domain={yDomain}
          tick={{ fill: AXIS, fontSize: 12 }}
          tickLine={false}
          axisLine={false}
          width={58}
          label={{ value: yLabel, angle: -90, position: "insideLeft", offset: 4, fill: AXIS, fontSize: 12, style: { textAnchor: "middle" } }}
        />
        <Tooltip content={<ChartTooltip unit={yUnit} labelFormatter={tooltipLabelFormatter} />} cursor={{ stroke: AXIS, strokeDasharray: "3 3" }} />
        {references.map((r) =>
          r.y !== undefined ? (
            <ReferenceLine key={r.label} y={r.y} stroke={REFERENCE} strokeDasharray="5 4" label={{ value: r.label, position: "insideTopRight", fill: AXIS, fontSize: 11 }} />
          ) : (
            <ReferenceLine key={r.label} x={r.x} stroke="#12243B" strokeWidth={1.5} label={{ value: r.label, position: "insideTopLeft", fill: "#12243B", fontSize: 11 }} />
          ),
        )}
        {series.map((s) => (
          <Line
            key={s.key}
            type="monotone"
            dataKey={s.key}
            name={s.label}
            stroke={s.color}
            strokeWidth={2}
            strokeDasharray={s.dashed ? "6 4" : undefined}
            dot={dots ? { r: 4, strokeWidth: 2, fill: "#fff" } : false}
            activeDot={{ r: 5, strokeWidth: 2, stroke: "#fff" }}
            connectNulls={false}
            isAnimationActive={false}
          />
        ))}
      </RLineChart>
    </ResponsiveContainer>
  );
}
