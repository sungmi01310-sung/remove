"use client";

import { CartesianGrid, Line, LineChart as RLineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ExerciseRepetitionResult, ExerciseTimeSeries } from "@remove/shared-types";
import { ChartTooltip } from "@/components/charts/chart-tooltip";
import { AXIS, CONTEXT, GRID, SERIES } from "@/components/charts/palette";

/** 화면 표시용 최대 점 수(그 이상이면 균일 간격으로 줄인다 — 표로 보기·서버 값은 그대로) */
export const MAX_CHART_POINTS = 1500;

export interface AngleRow {
  t: number;
  raw: number | null;
  smoothed: number | null;
  velocity: number | null;
}

const r2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

/** 시계열 열 배열 → 차트 행(시간 초). 측정 불가 프레임은 null(선을 끊음 — 화면에서 보간하지 않음) */
export function toAngleRows(ts: ExerciseTimeSeries, maxPoints = MAX_CHART_POINTS): AngleRow[] {
  const n = ts.timestampMs.length;
  const stride = Math.max(1, Math.ceil(n / maxPoints));
  const rows: AngleRow[] = [];
  for (let i = 0; i < n; i += stride) {
    const t = ts.timestampMs[i];
    if (t === null || t === undefined) continue;
    rows.push({ t: Math.round(t) / 1000, raw: r2(ts.rawAngle[i]), smoothed: r2(ts.smoothedAngle[i]), velocity: r2(ts.angularVelocity[i]) });
  }
  return rows;
}

const axisX = (label: string) => ({
  dataKey: "t",
  type: "number" as const,
  domain: ["dataMin", "dataMax"] as [string, string],
  tick: { fill: AXIS, fontSize: 12 },
  tickLine: false,
  axisLine: { stroke: GRID },
  tickFormatter: (v: number) => `${v}s`,
  label: { value: label, position: "insideBottom" as const, offset: -14, fill: AXIS, fontSize: 12 },
});
const axisY = (label: string) => ({
  tick: { fill: AXIS, fontSize: 12 },
  tickLine: false,
  axisLine: false,
  width: 58,
  label: { value: label, angle: -90, position: "insideLeft" as const, offset: 4, fill: AXIS, fontSize: 12, style: { textAnchor: "middle" as const } },
});

/** 그래프 A: 원본·평활 각도 + 반복 구간 강조(완료 = 파랑 음영, 그 외 = 회색 음영) */
export function AngleTimeSeriesChart({ rows, repetitions }: { rows: AngleRow[]; repetitions: ExerciseRepetitionResult[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <RLineChart data={rows} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis {...axisX("경과 시간 (초)")} />
        <YAxis {...axisY("각도 (°)")} domain={["auto", "auto"]} />
        {repetitions.map((r) => (
          <ReferenceArea
            key={r.repetitionIndex}
            x1={r.startedAtMs / 1000}
            x2={r.endedAtMs / 1000}
            fill={r.status === "COMPLETED" ? SERIES[0] : CONTEXT}
            fillOpacity={r.status === "COMPLETED" ? 0.1 : 0.18}
            stroke="none"
            label={{ value: r.countedNumber !== null ? `#${r.countedNumber}` : "", position: "insideTop", fill: AXIS, fontSize: 11 }}
          />
        ))}
        <Tooltip content={<ChartTooltip unit="°" labelFormatter={(v) => `${v}초`} />} cursor={{ stroke: AXIS, strokeDasharray: "3 3" }} />
        <Line type="linear" dataKey="raw" name="원본 각도" stroke={CONTEXT} strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive={false} />
        <Line type="linear" dataKey="smoothed" name="평활 각도" stroke={SERIES[0]} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
      </RLineChart>
    </ResponsiveContainer>
  );
}

/** 그래프 B: 평활 각속도(°/s). 0 기준선 */
export function AngularVelocityChart({ rows }: { rows: AngleRow[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <RLineChart data={rows} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis {...axisX("경과 시간 (초)")} />
        <YAxis {...axisY("각속도 (°/s)")} domain={["auto", "auto"]} />
        <ReferenceLine y={0} stroke={AXIS} strokeDasharray="4 3" />
        <Tooltip content={<ChartTooltip unit="°/s" labelFormatter={(v) => `${v}초`} />} cursor={{ stroke: AXIS, strokeDasharray: "3 3" }} />
        <Line type="linear" dataKey="velocity" name="각속도" stroke={SERIES[0]} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
      </RLineChart>
    </ResponsiveContainer>
  );
}

export interface DtwRow {
  t: number;
  reference: number | null;
  observed: number | null;
}

/** DTW 비교용 표본(같은 표본 간격으로 재표본화된 값) → 행. 길이가 다르면 짧은 쪽은 null */
export function toDtwRows(referenceSamples: number[], observedSamples: number[], intervalMs: number): DtwRow[] {
  const n = Math.max(referenceSamples.length, observedSamples.length);
  return Array.from({ length: n }, (_, i) => ({ t: Math.round(i * intervalMs) / 1000, reference: r2(referenceSamples[i]), observed: r2(observedSamples[i]) }));
}

/** 그래프 E: 기준 동작 vs 관찰 반복(시간 정렬 전 원래 시간축). 정렬 경로 길이·거리는 표에 함께 표시 */
export function ReferenceComparisonChart({ rows }: { rows: DtwRow[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <RLineChart data={rows} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis {...axisX("반복 시작 기준 시간 (초)")} />
        <YAxis {...axisY("각도 (°)")} domain={["auto", "auto"]} />
        <Tooltip content={<ChartTooltip unit="°" labelFormatter={(v) => `${v}초`} />} cursor={{ stroke: AXIS, strokeDasharray: "3 3" }} />
        <Line type="linear" dataKey="reference" name="기준 동작" stroke={SERIES[1]} strokeWidth={2} strokeDasharray="6 4" dot={false} connectNulls={false} isAnimationActive={false} />
        <Line type="linear" dataKey="observed" name="관찰 반복" stroke={SERIES[0]} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
      </RLineChart>
    </ResponsiveContainer>
  );
}
