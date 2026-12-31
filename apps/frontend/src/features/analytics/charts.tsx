"use client";

import type { AnalyticsMetricDefinition, AnalyticsPoint, DataQualityAnalytics, GaitCycleCurve, MetricSeries } from "@remove/shared-types";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartFrame } from "@/components/charts/chart-frame";
import { ChartTooltip } from "@/components/charts/chart-tooltip";
import { LazyBarChart } from "@/components/charts/lazy";
import { AXIS, CONTEXT, GRID, SERIES } from "@/components/charts/palette";
import { NormalizedCycleChart, toWaveRows } from "@/features/gait-analysis/gait-charts";
import { formatDateTime } from "@/utils/format";
import { dayOf, QUALITY_LABEL, REVIEW_LABEL, SOURCE_LABEL, UNIT_LABEL, valueText } from "./labels";

type Row = AnalyticsPoint & { t: number };
interface DotProps {
  cx?: number;
  cy?: number;
  payload?: Row;
  index?: number;
}
/** 채운 점 = 품질 충분, 빈 점 = 제한적, 네모 = 검토 전. 색만으로 구분하지 않는다. */
function QualityDot({ cx, cy, payload }: DotProps) {
  if (cx === undefined || cy === undefined || !payload || payload.value === null) return null;
  const hollow = payload.quality !== "OK";
  const common = { stroke: SERIES[0], strokeWidth: 2, fill: hollow ? "#fff" : SERIES[0] };
  return payload.review === "NOT_REVIEWED" ? <rect x={cx - 4} y={cy - 4} width={8} height={8} {...common} /> : <circle cx={cx} cy={cy} r={4} {...common} />;
}

/** 지표 하나의 세션별 값. 측정값이 없는 세션에서 선을 끊고, 가로축은 실제 촬영 간격이다. */
export function MetricLineChart({ metric, series, timezone, period }: { metric: AnalyticsMetricDefinition; series: MetricSeries; timezone: string; period: string }) {
  const rows: Row[] = series.points.map((p) => ({ ...p, t: Date.parse(p.measuredAt) }));
  const measured = rows.filter((r) => r.value !== null);
  const limited = measured.some((r) => r.quality !== "OK");
  const open = measured.some((r) => r.review === "NOT_REVIEWED");
  const day = (t: number) => dayOf(new Date(t).toISOString(), timezone).slice(2).replaceAll("-", ".");
  return (
    <ChartFrame
      title={metric.label}
      description={
        <>
          {series.group.label} · 단위 {UNIT_LABEL[metric.unit]}
          {limited ? " · 빈 점은 품질이 제한적인 측정" : ""}
          {open ? " · 네모는 검토 전 결과" : ""}
          {series.totalSessions > series.points.length ? ` · 최근 ${series.points.length}회만 표시(전체 ${series.totalSessions}회)` : ""}
        </>
      }
      source={`${SOURCE_LABEL[metric.sourceType]} 분석 결과(세션마다 값 하나)`}
      period={period}
      empty={measured.length === 0}
      table={{ caption: `${metric.label} 측정값`, columns: ["촬영 시각", "값", "품질", "검토", "분석 버전"], rows: rows.toReversed().map((r) => [formatDateTime(r.measuredAt), valueText(r.value, metric.unit, metric.displayPrecision), QUALITY_LABEL[r.quality].label, REVIEW_LABEL[r.review], r.algorithmVersion]) }}
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} padding={{ left: 12, right: 12 }} tickFormatter={day} tick={{ fill: AXIS, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={32} label={{ value: "촬영 날짜", position: "insideBottom", offset: -14, fill: AXIS, fontSize: 12 }} />
          <YAxis domain={["auto", "auto"]} tick={{ fill: AXIS, fontSize: 12 }} tickLine={false} axisLine={false} width={58} label={{ value: UNIT_LABEL[metric.unit], angle: -90, position: "insideLeft", offset: 4, fill: AXIS, fontSize: 12, style: { textAnchor: "middle" } }} />
          <Tooltip content={<ChartTooltip unit={metric.unit === "ratio" ? "" : UNIT_LABEL[metric.unit]} labelFormatter={(v) => formatDateTime(new Date(Number(v)).toISOString())} valueFormatter={(v) => v.toFixed(metric.displayPrecision)} />} cursor={{ stroke: AXIS, strokeDasharray: "3 3" }} />
          <Line type="linear" dataKey="value" name={metric.label} stroke={SERIES[0]} strokeWidth={2} dot={(p: DotProps) => <QualityDot key={p.index} {...p} />} activeDot={{ r: 6 }} connectNulls={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function CycleChart({ cycle }: { cycle: GaitCycleCurve }) {
  const side = (s: "LEFT" | "RIGHT") => {
    const x = cycle.sides.find((v) => v.side === s);
    return x ? { ...x, metric: cycle.metric, validCycleCount: x.median.map(() => x.cycleCount) } : null;
  };
  const rows = toWaveRows({ knee: { LEFT: side("LEFT"), RIGHT: side("RIGHT") } } as never);
  return (
    <ChartFrame
      title="가장 최근 확정 결과의 보행 주기 무릎 각도"
      description={`영상에서 추정한 각도의 중앙값과 가운데 50% 범위입니다. ${cycle.sides.map((s) => `${s.side === "LEFT" ? "왼쪽" : "오른쪽"} ${s.cycleCount}주기`).join(", ")}. 정상 범위와 비교하지 않습니다.`}
      source="보행 분석 결과"
      period={formatDateTime(cycle.measuredAt)}
      legend={[{ label: "왼쪽", color: SERIES[0] }, { label: "오른쪽", color: SERIES[1], dashed: true }]}
      table={{ caption: "보행 주기 무릎 각도", columns: ["주기(%)", "왼쪽(°)", "오른쪽(°)"], rows: rows.filter((_, i) => i % 5 === 0).map((r) => [r.pct, r.left ?? "측정값 없음", r.right ?? "측정값 없음"]) }}
    >
      <NormalizedCycleChart rows={rows} />
    </ChartFrame>
  );
}

export function QualityDistributionChart({ sources, period }: { sources: DataQualityAnalytics["sources"]; period: string }) {
  const rows = sources.map((s) => ({ name: SOURCE_LABEL[s.source], ok: s.counts.sessions - s.counts.limitedQuality - s.counts.insufficientQuality, limited: s.counts.limitedQuality, insufficient: s.counts.insufficientQuality }));
  const series = [{ key: "ok", label: "충분", color: SERIES[0] }, { key: "limited", label: "제한적", color: SERIES[2] }, { key: "insufficient", label: "부족", color: CONTEXT }];
  return (
    <ChartFrame title="품질 상태별 촬영 세션" source="분석 결과의 품질 판정" period={period} legend={series} empty={rows.every((r) => r.ok + r.limited + r.insufficient === 0)} table={{ caption: "품질 상태별 세션 수", columns: ["분석", "충분", "제한적", "부족"], rows: rows.map((r) => [r.name, r.ok, r.limited, r.insufficient]) }}>
      <LazyBarChart integer data={rows} categoryKey="name" series={series} xLabel="분석 종류" yLabel="세션 수" yUnit="회" />
    </ChartFrame>
  );
}

/** 구간별 건수 막대(최대 세 계열) */
export function CountBars({ title, description, source, period, rows, series, xLabel }: { title: string; description?: string; source: string; period: string; rows: Record<string, string | number>[]; series: { key: string; label: string }[]; xLabel: string }) {
  const colored = series.map((s, i) => ({ ...s, color: SERIES[i]! }));
  return (
    <ChartFrame title={title} description={description} source={source} period={period} legend={colored} empty={rows.every((r) => series.every((s) => !r[s.key]))} table={{ caption: title, columns: [xLabel, ...series.map((s) => s.label)], rows: rows.map((r) => [r.bucket!, ...series.map((s) => r[s.key]!)]) }}>
      <LazyBarChart integer data={rows} categoryKey="bucket" series={colored} xLabel={xLabel} yLabel="건수" yUnit="건" />
    </ChartFrame>
  );
}
