"use client";

import { useState } from "react";
import { Area, Bar, BarChart as RBarChart, CartesianGrid, ComposedChart, Line, LineChart as RLineChart, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import type { GaitAnalysisOutput, GaitCycle, GaitEvent, GaitTimeSeries } from "@remove/shared-types";
import { ChartTooltip } from "@/components/charts/chart-tooltip";
import { AXIS, CONTEXT, GRID, SERIES } from "@/components/charts/palette";
import { EVENT_LABEL, SIDE_LABEL, gaitFlag } from "./labels";

/** 좌/우: 색 + 선 스타일(실선/점선)로 함께 구분한다(색만으로 구분하지 않음) */
export const LEFT = { color: SERIES[0], dashed: false };
export const RIGHT = { color: SERIES[1], dashed: true };
export const MAX_POINTS = 1500;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
const axisY = (label: string) => ({
  tick: { fill: AXIS, fontSize: 12 },
  tickLine: false,
  axisLine: false,
  width: 58,
  label: { value: label, angle: -90, position: "insideLeft" as const, offset: 4, fill: AXIS, fontSize: 12, style: { textAnchor: "middle" as const } },
});
const axisT = (label = "실제 측정 시간 (초)") => ({
  dataKey: "t",
  type: "number" as const,
  domain: ["dataMin", "dataMax"] as [string, string],
  tick: { fill: AXIS, fontSize: 12 },
  tickLine: false,
  axisLine: { stroke: GRID },
  tickFormatter: (v: number) => `${v}s`,
  label: { value: label, position: "insideBottom" as const, offset: -14, fill: AXIS, fontSize: 12 },
});

export interface FrameRow {
  t: number;
  leftHeel: number | null;
  rightHeel: number | null;
  leftKnee: number | null;
  rightKnee: number | null;
}

/** 원본 프레임 열 → 차트 행. 측정 불가는 null(선을 끊는다 — 화면에서 보간하지 않음) */
export function toFrameRows(ts: GaitTimeSeries): FrameRow[] {
  const f = ts.frames as Record<string, Array<number | boolean | null>>;
  const t = f.timestampMs ?? [];
  const stride = Math.max(1, Math.ceil(t.length / MAX_POINTS));
  const rows: FrameRow[] = [];
  for (let i = 0; i < t.length; i += stride) {
    const tm = num(t[i]);
    if (tm === null) continue;
    rows.push({ t: Math.round(tm) / 1000, leftHeel: num(f.leftHeelRelative?.[i]), rightHeel: num(f.rightHeelRelative?.[i]), leftKnee: num(f.leftKneeFlexionDeg?.[i]), rightKnee: num(f.rightKneeFlexionDeg?.[i]) });
  }
  return rows;
}

export interface SignalRow {
  t: number;
  raw: number | null;
  smoothed: number | null;
  accepted?: number;
  rejected?: number;
}

/** 균일 격자 Signal(재표본화·평활) + 확정/거부 Peak — 한 발 뒤꿈치 */
export function toSignalRows(ts: GaitTimeSeries, events: GaitEvent[], side: "LEFT" | "RIGHT"): SignalRow[] {
  const p = side === "LEFT" ? "left" : "right";
  const rows: SignalRow[] = [];
  for (const g of ts.grids) {
    if (g.startMs === null) continue;
    const raw = g[`${p}HeelRaw` as const];
    const sm = g[`${p}HeelSmoothed` as const];
    const stride = Math.max(1, Math.ceil(g.length / MAX_POINTS));
    for (let i = 0; i < g.length; i += stride) rows.push({ t: Math.round(g.startMs + i * g.intervalMs) / 1000, raw: num(raw[i]), smoothed: num(sm[i]) });
    rows.push({ t: Math.round(g.startMs + g.length * g.intervalMs) / 1000, raw: null, smoothed: null }); // 구간 사이를 잇지 않는다
  }
  for (const e of events) {
    if (e.bodySide !== side || e.eventType !== "INITIAL_CONTACT_PROXY" || e.candidatePeakValue === null) continue;
    rows.push({ t: Math.round(e.timestampMs) / 1000, raw: null, smoothed: null, ...(e.accepted ? { accepted: e.candidatePeakValue } : { rejected: e.candidatePeakValue }) });
  }
  return rows.sort((a, b) => a.t - b.t);
}

/** Graph 1: 신체 상대 발뒤꿈치 위치(좌·우) */
export function FootPositionChart({ rows }: { rows: FrameRow[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <RLineChart data={rows} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis {...axisT()} />
        <YAxis {...axisY("몸통 길이 비율")} domain={["auto", "auto"]} />
        <Tooltip content={<ChartTooltip unit="" />} />
        <Line dataKey="leftHeel" name="왼발 뒤꿈치" stroke={LEFT.color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
        <Line dataKey="rightHeel" name="오른발 뒤꿈치" stroke={RIGHT.color} strokeWidth={2} strokeDasharray="6 4" dot={false} connectNulls={false} isAnimationActive={false} />
      </RLineChart>
    </ResponsiveContainer>
  );
}

/** Graph 2: 이벤트 검출(원본 vs 평활 + 확정·거부 후보) */
export function EventDetectionChart({ rows, color }: { rows: SignalRow[]; color: string }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <ComposedChart data={rows} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis {...axisT()} />
        <YAxis {...axisY("몸통 길이 비율")} domain={["auto", "auto"]} />
        <Tooltip content={<ChartTooltip unit="" />} />
        <Line dataKey="raw" name="Raw(재표본화)" stroke={CONTEXT} strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive={false} />
        <Line dataKey="smoothed" name="Smoothed" stroke={color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
        <Scatter dataKey="accepted" name="확정 IC Proxy" fill={color} stroke="#fff" strokeWidth={1.5} isAnimationActive={false} />
        <Scatter dataKey="rejected" name="거부 후보" fill={AXIS} shape="cross" isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** Graph 5: 무릎 굴곡 Proxy 시간 변화 */
export function KneeAngleChart({ rows }: { rows: FrameRow[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <RLineChart data={rows} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis {...axisT()} />
        <YAxis {...axisY("각도 (°)")} domain={["auto", "auto"]} />
        <Tooltip content={<ChartTooltip unit="°" />} />
        <Line dataKey="leftKnee" name="왼쪽 무릎" stroke={LEFT.color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
        <Line dataKey="rightKnee" name="오른쪽 무릎" stroke={RIGHT.color} strokeWidth={2} strokeDasharray="6 4" dot={false} connectNulls={false} isAnimationActive={false} />
      </RLineChart>
    </ResponsiveContainer>
  );
}

export interface CycleWaveRow {
  pct: number;
  left: number | null;
  right: number | null;
  leftBand: [number, number] | null;
  rightBand: [number, number] | null;
  leftN: number;
  rightN: number;
}

export function toWaveRows(w: GaitAnalysisOutput["waveformSummary"]): CycleWaveRow[] {
  const L = w.knee.LEFT;
  const R = w.knee.RIGHT;
  const n = Math.max(L?.median.length ?? 0, R?.median.length ?? 0);
  const band = (q1?: number | null, q3?: number | null): [number, number] | null => (q1 !== null && q1 !== undefined && q3 !== null && q3 !== undefined ? [num(q1)!, num(q3)!] : null);
  return Array.from({ length: n }, (_, i) => ({
    pct: n > 1 ? Math.round((100 * i) / (n - 1)) : 0,
    left: num(L?.median[i]),
    right: num(R?.median[i]),
    leftBand: band(L?.q1[i], L?.q3[i]),
    rightBand: band(R?.q1[i], R?.q3[i]),
    leftN: L?.validCycleCount[i] ?? 0,
    rightN: R?.validCycleCount[i] ?? 0,
  }));
}

/** Graph 6: 시간 정규화 보행 주기(0~100%) — 중앙값 + Q1~Q3 띠, 결측 지점은 공백 */
export function NormalizedCycleChart({ rows }: { rows: CycleWaveRow[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <ComposedChart data={rows} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="pct" type="number" domain={[0, 100]} tick={{ fill: AXIS, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} tickFormatter={(v: number) => `${v}%`} label={{ value: "보행 주기 (%) — 0% = IC Proxy", position: "insideBottom", offset: -14, fill: AXIS, fontSize: 12 }} />
        <YAxis {...axisY("각도 (°)")} domain={["auto", "auto"]} />
        <Tooltip content={<ChartTooltip unit="°" />} />
        <Area dataKey="leftBand" name="왼쪽 Q1~Q3" stroke="none" fill={LEFT.color} fillOpacity={0.12} connectNulls={false} isAnimationActive={false} />
        <Area dataKey="rightBand" name="오른쪽 Q1~Q3" stroke="none" fill={RIGHT.color} fillOpacity={0.12} connectNulls={false} isAnimationActive={false} />
        <Line dataKey="left" name="왼쪽 중앙값" stroke={LEFT.color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
        <Line dataKey="right" name="오른쪽 중앙값" stroke={RIGHT.color} strokeWidth={2} strokeDasharray="6 4" dot={false} connectNulls={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** Graph 3·4·7·8: 범주형 막대(좌·우 또는 단일 계열). stacked면 Stance/Swing처럼 쌓는다 */
export function CategoryBars({ data, category, series, yLabel, unit, stacked = false }: { data: Array<Record<string, string | number | null>>; category: string; series: Array<{ key: string; label: string; color: string }>; yLabel: string; unit: string; stacked?: boolean }) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <RBarChart data={data} margin={{ top: 8, right: 12, bottom: 24, left: 4 }} barGap={2} barCategoryGap="28%">
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey={category} tick={{ fill: AXIS, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} />
        <YAxis {...axisY(yLabel)} domain={[0, "auto"]} />
        <Tooltip content={<ChartTooltip unit={unit} />} cursor={{ fill: "rgba(22,100,232,0.06)" }} />
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} stackId={stacked ? "a" : undefined} maxBarSize={36} isAnimationActive={false} stroke="#fff" strokeWidth={1} />
        ))}
      </RBarChart>
    </ResponsiveContainer>
  );
}

/**
 * 보행 이벤트 Timeline(LEFT·RIGHT 행, x = 실제 측정 시간). 진한 막대 = Stance Proxy, 옅은 막대 = Swing Proxy(완전 주기만),
 * 회색 빗금 = 유효 보행 구간 밖(측정 제외). 관찰하지 않은 구간을 잇지 않는다. 이벤트를 누르면 상세가 열린다.
 */
export function EventTimeline({ analysis }: { analysis: Omit<GaitAnalysisOutput, "timeSeries"> }) {
  const [selected, setSelected] = useState<GaitEvent | null>(null);
  const events = analysis.events.filter((e) => e.accepted);
  const cycles = analysis.strideSummary.cycles;
  const segs = analysis.walkingSegments;
  const end = Math.max(analysis.observationSummary.recordingDurationMs ?? 0, ...segs.map((s) => s.endMs), ...events.map((e) => e.timestampMs), 1);
  const W = 900;
  const x = (ms: number) => 60 + (ms / end) * (W - 80);
  const rowY = { LEFT: 28, RIGHT: 78 } as const;
  const stanceOf = (c: GaitCycle) => (c.cycleStatus === "COMPLETE" && c.stanceProxyMs !== null ? c.stanceProxyMs : null);
  if (!events.length && !segs.length) return <p className="text-sm text-ink-3">표시할 이벤트가 없습니다(측정하지 않은 구간은 그리지 않습니다).</p>;
  return (
    <div className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${W} 120`} className="w-full" role="img" aria-label="왼발·오른발 보행 이벤트 타임라인(추정 이벤트)" data-testid="gait-timeline">
        <defs>
          <pattern id="gait-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke={CONTEXT} strokeWidth="1.5" />
          </pattern>
        </defs>
        {segs.filter((s) => s.label !== "VALID_WALKING_SEGMENT").map((s, i) => (
          <rect key={`s${i}`} x={x(s.startMs)} y={10} width={Math.max(1, x(s.endMs) - x(s.startMs))} height={92} fill="url(#gait-hatch)" opacity={0.5}>
            <title>측정 제외 구간</title>
          </rect>
        ))}
        {(["LEFT", "RIGHT"] as const).map((side) => (
          <g key={side}>
            <text x={8} y={rowY[side] + 4} fontSize="12" fill={AXIS}>{SIDE_LABEL[side]}</text>
            {cycles.filter((c) => c.bodySide === side && stanceOf(c) !== null).map((c) => (
              <g key={c.cycleId}>
                <rect x={x(c.startTimeMs)} y={rowY[side] - 9} width={Math.max(1, x(c.startTimeMs + stanceOf(c)!) - x(c.startTimeMs))} height={18} fill={side === "LEFT" ? LEFT.color : RIGHT.color} opacity={0.85} />
                <rect x={x(c.startTimeMs + stanceOf(c)!)} y={rowY[side] - 9} width={Math.max(1, x(c.endTimeMs) - x(c.startTimeMs + stanceOf(c)!))} height={18} fill={side === "LEFT" ? LEFT.color : RIGHT.color} opacity={0.3} />
              </g>
            ))}
            {events.filter((e) => e.bodySide === side).map((e) => (
              <path
                key={e.eventId ?? `${e.timestampMs}`}
                d={e.eventType === "INITIAL_CONTACT_PROXY" ? `M${x(e.timestampMs) - 6},${rowY[side] - 18} l12,0 l-6,9 z` : `M${x(e.timestampMs) - 6},${rowY[side] + 18} l12,0 l-6,-9 z`}
                fill="#191919"
                className="cursor-pointer"
                tabIndex={0}
                role="button"
                aria-label={`${SIDE_LABEL[side]} ${EVENT_LABEL[e.eventType]} ${(e.timestampMs / 1000).toFixed(2)}초`}
                onClick={() => setSelected(e)}
                onKeyDown={(k) => (k.key === "Enter" || k.key === " ") && setSelected(e)}
                data-testid="gait-timeline-event"
              />
            ))}
          </g>
        ))}
        <text x={60} y={116} fontSize="11" fill={AXIS}>0s</text>
        <text x={W - 20} y={116} fontSize="11" fill={AXIS} textAnchor="end">{(end / 1000).toFixed(1)}s</text>
      </svg>
      <p className="text-[12px] text-ink-3">▼ 발 접촉 추정(IC Proxy) · ▲ 발 이탈 추정(FO Proxy) · 진한 막대 Stance Proxy · 옅은 막대 Swing Proxy · 빗금 측정 제외 구간</p>
      {selected ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border border-line p-3 text-[12.5px] sm:grid-cols-4" data-testid="gait-event-detail">
          <dt className="text-ink-3">시각</dt>
          <dd className="tabular-nums">{(selected.timestampMs / 1000).toFixed(3)}초</dd>
          <dt className="text-ink-3">발 · 종류</dt>
          <dd>{SIDE_LABEL[selected.bodySide]} · {EVENT_LABEL[selected.eventType]}</dd>
          <dt className="text-ink-3">근거 프레임</dt>
          <dd className="tabular-nums">{selected.supportingFrameIndices.join(", ") || "—"}</dd>
          <dt className="text-ink-3">검출 방법</dt>
          <dd>{selected.detectionMethod}</dd>
          <dt className="text-ink-3">품질 플래그</dt>
          <dd className="col-span-3">{selected.qualityFlags.length ? selected.qualityFlags.map(gaitFlag).join(", ") : "없음"}</dd>
          <dd className="col-span-4 text-ink-3">영상 좌표로 추정한 이벤트이며 센서로 측정한 접촉·이탈 시각이 아닙니다.</dd>
        </dl>
      ) : null}
    </div>
  );
}
