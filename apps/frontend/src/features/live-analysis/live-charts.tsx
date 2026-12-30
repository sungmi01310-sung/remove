"use client";

import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip } from "@/components/charts/chart-tooltip";
import { AXIS, CONTEXT, GRID, REFERENCE, SERIES } from "@/components/charts/palette";
import type { LivePoint, NetPoint } from "./live-store";

/**
 * 실시간 그래프 6종(최근 60초, 점 수 상한). 애니메이션 끔·점 표시 끔(5 Hz 갱신에서 렌더 비용 최소화).
 * 측정 불가 구간은 선을 끊는다(화면에서 보간하지 않음). 값은 실시간 잠정 값이며 확정 분석과 다를 수 있다.
 */
const H = 160;
const margin = { top: 6, right: 12, bottom: 4, left: 0 };
const xAxis = (data: { t: number }[]) => ({
  dataKey: "t",
  type: "number" as const,
  domain: data.length ? [Math.max(data[0]!.t, data[data.length - 1]!.t - 60), data[data.length - 1]!.t] : [0, 60],
  tick: { fill: AXIS, fontSize: 11 },
  tickLine: false,
  axisLine: { stroke: GRID },
  tickFormatter: (v: number) => `${Math.round(v)}s`,
  allowDataOverflow: true,
});
const yAxis = { tick: { fill: AXIS, fontSize: 11 }, tickLine: false, axisLine: false, width: 44 };

function Frame({ title, children, testId }: { title: string; children: React.ReactElement; testId: string }) {
  return (
    <figure className="min-w-0 rounded-lg border border-line p-3" data-testid={testId}>
      <figcaption className="mb-1 text-[12px] font-semibold text-ink-2">{title}</figcaption>
      <div style={{ height: H }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          {children}
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

export function LiveCharts({ series, network, range, showNetwork }: { series: LivePoint[]; network: NetPoint[]; range: { lower: number; upper: number } | null; showNetwork: boolean }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="live-charts">
      <Frame title="① 관절 각도 (°) — 원본·평활" testId="live-chart-angle">
        <LineChart data={series} margin={margin}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis {...xAxis(series)} />
          <YAxis {...yAxis} domain={["auto", "auto"]} />
          {range ? <ReferenceLine y={range.lower} stroke={REFERENCE} strokeDasharray="4 4" /> : null}
          {range ? <ReferenceLine y={range.upper} stroke={REFERENCE} strokeDasharray="4 4" /> : null}
          <Tooltip content={<ChartTooltip unit="°" labelFormatter={(v) => `${v}초`} />} />
          <Line dataKey="raw" name="원본" stroke={CONTEXT} strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls={false} />
          <Line dataKey="smoothed" name="평활" stroke={SERIES[0]} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
        </LineChart>
      </Frame>
      <Frame title="② 각속도 (°/s, 평활)" testId="live-chart-velocity">
        <LineChart data={series} margin={margin}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis {...xAxis(series)} />
          <YAxis {...yAxis} domain={["auto", "auto"]} />
          <ReferenceLine y={0} stroke={REFERENCE} />
          <Tooltip content={<ChartTooltip unit="°/s" labelFormatter={(v) => `${v}초`} />} />
          <Line dataKey="velocity" name="각속도" stroke={SERIES[1]} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
        </LineChart>
      </Frame>
      <Frame title="③ 측정 품질 (최근 3초 유효 프레임 비율)" testId="live-chart-quality">
        <LineChart data={series} margin={margin}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis {...xAxis(series)} />
          <YAxis {...yAxis} domain={[0, 1]} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} />
          <ReferenceLine y={0.7} stroke={REFERENCE} strokeDasharray="4 4" />
          <Tooltip content={<ChartTooltip labelFormatter={(v) => `${v}초`} />} />
          <Line dataKey="quality" name="유효 비율" stroke={SERIES[2]} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
        </LineChart>
      </Frame>
      <Frame title="④ 동작 상태 (0 확인 중 · 1 준비 · 2 이동 · 3 설정 범위)" testId="live-chart-state">
        <LineChart data={series} margin={margin}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis {...xAxis(series)} />
          <YAxis {...yAxis} domain={[0, 3]} ticks={[0, 1, 2, 3]} allowDecimals={false} />
          <Tooltip content={<ChartTooltip labelFormatter={(v) => `${v}초`} />} />
          <Line type="stepAfter" dataKey="state" name="상태" stroke={SERIES[0]} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </Frame>
      <Frame title="⑤ 잠정 반복 수 (누적)" testId="live-chart-count">
        <LineChart data={series} margin={margin}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis {...xAxis(series)} />
          <YAxis {...yAxis} domain={[0, "auto"]} allowDecimals={false} />
          <Tooltip content={<ChartTooltip unit="회" labelFormatter={(v) => `${v}초`} />} />
          <Line type="stepAfter" dataKey="count" name="잠정 반복" stroke={SERIES[1]} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </Frame>
      <Frame title={showNetwork ? "⑥ 전송 지연 (ms) — 응답 왕복·서버 처리" : "⑥ 연결 지연 (ms) — Heartbeat 왕복"} testId="live-chart-network">
        <LineChart data={network} margin={margin}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis {...xAxis(network)} />
          <YAxis {...yAxis} domain={[0, "auto"]} />
          <Tooltip content={<ChartTooltip unit="ms" labelFormatter={(v) => `${Math.round(Number(v))}초`} />} />
          <Line dataKey="rtt" name="왕복 지연" stroke={SERIES[0]} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
          {showNetwork ? <Line dataKey="server" name="서버 처리" stroke={SERIES[2]} strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} connectNulls={false} /> : null}
        </LineChart>
      </Frame>
    </div>
  );
}
