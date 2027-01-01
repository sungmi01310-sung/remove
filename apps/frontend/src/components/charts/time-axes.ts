import { AXIS, GRID } from "./palette";

const tick = { fill: AXIS, fontSize: 12 };

/** 가로축: 행의 `t`(초) */
export const timeAxis = (label: string) => ({
  dataKey: "t",
  type: "number" as const,
  domain: ["dataMin", "dataMax"] as [string, string],
  tick,
  tickLine: false,
  axisLine: { stroke: GRID },
  tickFormatter: (v: number) => `${v}s`,
  label: { value: label, position: "insideBottom" as const, offset: -14, fill: AXIS, fontSize: 12 },
});

export const valueAxis = (label: string) => ({
  tick,
  tickLine: false,
  axisLine: false,
  width: 58,
  label: { value: label, angle: -90, position: "insideLeft" as const, offset: 4, fill: AXIS, fontSize: 12, style: { textAnchor: "middle" as const } },
});
