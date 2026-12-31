/**
 * STEP 19 리포트 그래프 배치. 미리보기(React)와 PDF(SVG 문자열)가 같은 계산 결과를 그린다.
 * 크기는 인쇄용으로 고정이고 움직임이 없다. 값이 없는 곳은 선을 끊는다.
 */
export interface ReportLinePoint {
  /** 촬영 시각(UTC) */
  at: string;
  /** 기관 시간대 날짜 */
  day: string;
  value: number | null;
  /** 품질이 제한적인 측정(빈 동그라미로 그린다) */
  limited: boolean;
}
export type ChartPrimitive =
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; role: 'grid' | 'axis' }
  | { t: 'path'; d: string; role: 'series' }
  | { t: 'circle'; cx: number; cy: number; r: number; hollow: boolean }
  | { t: 'rect'; x: number; y: number; width: number; height: number }
  | { t: 'text'; x: number; y: number; text: string; anchor: 'start' | 'middle' | 'end'; role: 'tick' | 'value' };
export interface ChartLayout {
  width: number;
  height: number;
  primitives: ChartPrimitive[];
}
export const REPORT_CHART_COLORS = { series: '#1664E8', grid: '#E3E9F1', axis: '#9FB0C6', tick: '#55657A', value: '#12243B' } as const;
const W = 330;
const H = 158;
/** 아래쪽은 날짜와, 선을 피해 점 밑에 적는 값의 자리다 */
const PAD = { left: 40, right: 14, top: 16, bottom: 32 };
const r1 = (v: number) => Math.round(v * 10) / 10;

/** 보기 좋은 눈금(1·2·2.5·5 배수). minSpan보다 좁은 범위는 넓혀, 표시 자릿수보다 작은 차이가 큰 변화처럼 보이지 않게 한다 */
export function niceTicks(min: number, max: number, count = 4, minSpan = 0): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max || max - min < minSpan) {
    const pad = Math.max(min === max ? Math.abs(min) * 0.1 : 0, (minSpan - (max - min)) / 2) || 1;
    return niceTicks(min - pad, max + pad, count);
  }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const digits = Math.max(0, 2 - Math.floor(Math.log10(step)));
  const from = Math.floor(min / step);
  const to = Math.ceil(max / step);
  return Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toFixed(digits)));
}
/** 모든 눈금이 정확히 적히는 가장 짧은 자릿수(최대 3) */
const tickText = (v: number, ticks: number[]) => (v || 0).toFixed([0, 1, 2].find((d) => ticks.every((x) => Math.abs(x * 10 ** d - Math.round(x * 10 ** d)) < 1e-6)) ?? 3);

export function layoutLineChart(points: readonly ReportLinePoint[], valueText: (v: number) => string, precision = 1): ChartLayout {
  const values = points.flatMap((p) => (p.value === null ? [] : [p.value]));
  if (!values.length) return { width: W, height: H, primitives: [] };
  const ticks = niceTicks(Math.min(...values), Math.max(...values), 4, 4 / 10 ** precision);
  const [lo, hi] = [ticks[0]!, ticks.at(-1)!];
  const times = points.map((p) => Date.parse(p.at));
  const [t0, t1] = [Math.min(...times), Math.max(...times)];
  const x = (t: number) => r1(t0 === t1 ? (PAD.left + W - PAD.right) / 2 : PAD.left + 6 + ((t - t0) / (t1 - t0)) * (W - PAD.left - PAD.right - 12));
  const y = (v: number) => r1(PAD.top + ((hi - v) / (hi - lo)) * (H - PAD.top - PAD.bottom));
  const out: ChartPrimitive[] = ticks.flatMap((v): ChartPrimitive[] => [
    { t: 'line', x1: PAD.left, x2: W - PAD.right, y1: y(v), y2: y(v), role: 'grid' },
    { t: 'text', x: PAD.left - 5, y: y(v) + 3, text: tickText(v, ticks), anchor: 'end', role: 'tick' },
  ]);
  let d = '';
  let pen = false;
  points.forEach((p, i) => {
    if (p.value === null) pen = false;
    else {
      d += `${pen ? 'L' : 'M'}${x(times[i]!)} ${y(p.value)}`;
      pen = true;
    }
  });
  if (d.includes('L')) out.push({ t: 'path', d, role: 'series' });
  points.forEach((p, i) => p.value !== null && out.push({ t: 'circle', cx: x(times[i]!), cy: y(p.value), r: points.length > 60 ? 1.4 : 3, hollow: p.limited }));
  // 날짜는 처음·가운데·끝만, 값은 처음과 끝만 적는다
  const days = [...new Set(t0 === t1 ? [0] : [0, ...(points.length > 4 ? [Math.floor((points.length - 1) / 2)] : []), points.length - 1])];
  days.forEach((i, k) => out.push({ t: 'text', x: x(times[i]!), y: H - 6, text: points[i]!.day.slice(2).replaceAll('-', '.'), anchor: days.length === 1 ? 'middle' : k === 0 ? 'start' : k === days.length - 1 ? 'end' : 'middle', role: 'tick' }));
  const valued = points.map((p, i) => ({ p, i })).filter(({ p }) => p.value !== null);
  // 이어지는 선이 위로 가면 값을 점 아래에 적는다
  const below = (i: number, next: number) => (points[next]?.value ?? -Infinity) > points[i]!.value!;
  for (const { p, i } of valued.length > 1 ? [valued[0]!, valued.at(-1)!] : valued) out.push({ t: 'text', x: x(times[i]!), y: y(p.value!) + (below(i, i === valued[0]!.i ? i + 1 : i - 1) ? 13 : -6), text: valueText(p.value!), anchor: valued.length === 1 ? 'middle' : i === valued[0]!.i ? 'start' : 'end', role: 'value' });
  return { width: W, height: H, primitives: out };
}

/** 건수 막대. 0부터 시작하고 빈 구간은 0으로 둔다(건수라서 0이 맞다) */
export function layoutBarChart(bars: readonly { label: string; value: number }[]): ChartLayout {
  const width = W * 2 + 10;
  if (!bars.length) return { width, height: H, primitives: [] };
  const top = Math.max(1, ...bars.map((b) => b.value));
  const step = Math.max(1, Math.ceil(top / 4));
  const ticks = Array.from({ length: Math.ceil(top / step) + 1 }, (_, i) => i * step);
  const hi = ticks.at(-1)!;
  const y = (v: number) => r1(PAD.top + ((hi - v) / hi) * (H - PAD.top - PAD.bottom));
  const slot = (width - PAD.left - PAD.right) / bars.length;
  const bar = Math.min(26, slot * 0.7);
  const every = Math.ceil(bars.length / 10);
  const out: ChartPrimitive[] = ticks.flatMap((v): ChartPrimitive[] => [
    { t: 'line', x1: PAD.left, x2: width - PAD.right, y1: y(v), y2: y(v), role: v === 0 ? 'axis' : 'grid' },
    { t: 'text', x: PAD.left - 5, y: y(v) + 3, text: String(v), anchor: 'end', role: 'tick' },
  ]);
  bars.forEach((b, i) => {
    const cx = PAD.left + slot * (i + 0.5);
    if (b.value > 0) out.push({ t: 'rect', x: r1(cx - bar / 2), y: y(b.value), width: r1(bar), height: r1(y(0) - y(b.value)) });
    if (b.value > 0 && bars.length <= 14) out.push({ t: 'text', x: r1(cx), y: y(b.value) - 4, text: String(b.value), anchor: 'middle', role: 'value' });
    if (i % every === 0) out.push({ t: 'text', x: r1(cx), y: H - 6, text: b.label, anchor: 'middle', role: 'tick' });
  });
  return { width, height: H, primitives: out };
}
