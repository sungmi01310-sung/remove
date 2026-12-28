"use client";

import type { AngleSample } from "@/types/domain";
import { LineChart } from "./line-chart";
import { SERIES } from "./palette";

export interface TimeSeriesChartProps {
  samples: AngleSample[];
  label: string;
  /** 재생 위치(ms). 주어지면 세로 기준선으로 표시 */
  playheadMs?: number;
  /** 재생 위치까지만 표시(실시간 재생 시연) */
  revealUntilMs?: number;
  targetAngle?: number;
  startAngle?: number;
  height?: number;
}

/** 관절 각도 시계열 (x: 초, y: °). 인식 실패 프레임은 선을 끊어 표시한다(보간하지 않음). */
export function TimeSeriesChart({ samples, label, playheadMs, revealUntilMs, targetAngle, startAngle }: TimeSeriesChartProps) {
  const data = samples.map((s) => ({ t: Math.round(s.tMs / 100) / 10, angle: revealUntilMs !== undefined && s.tMs > revealUntilMs ? null : s.angle }));
  const refs = [
    ...(targetAngle !== undefined ? [{ y: targetAngle, label: `목표 ${targetAngle}°` }] : []),
    ...(startAngle !== undefined ? [{ y: startAngle, label: `시작 ${startAngle}°` }] : []),
    ...(playheadMs !== undefined ? [{ x: Math.round(playheadMs / 100) / 10, label: "현재" }] : []),
  ];
  return (
    <LineChart
      data={data}
      xKey="t"
      series={[{ key: "angle", label, color: SERIES[0] }]}
      xLabel="경과 시간 (초)"
      yLabel="각도 (°)"
      yUnit="°"
      yDomain={[0, 190]}
      references={refs}
      xTickFormatter={(v) => `${v}s`}
      tooltipLabelFormatter={(v) => `${v}초`}
    />
  );
}
