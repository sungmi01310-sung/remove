/**
 * 표시용 포맷터. 서버 프리렌더와 브라우저 결과가 같도록 시간대를 Asia/Seoul로 고정한다(하이드레이션 불일치 방지).
 */
const TZ = "Asia/Seoul";

const dateFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const dateTimeFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const timeFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const monthDayFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, month: "numeric", day: "numeric", weekday: "short" });

function toDate(value: string | Date): Date {
  return typeof value === "string" ? new Date(value.length === 10 ? `${value}T00:00:00+09:00` : value) : value;
}

export const formatDate = (v: string | Date) => dateFmt.format(toDate(v)).replace(/\.\s?$/, "");
export const formatDateTime = (v: string | Date) => dateTimeFmt.format(toDate(v));
export const formatTime = (v: string | Date) => timeFmt.format(toDate(v));
export const formatMonthDay = (v: string | Date) => monthDayFmt.format(toDate(v));

/** 밀리초 → m:ss */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const UNIT_LABEL: Record<string, string> = {
  deg: "°",
  ratio: "",
  normalized_coordinate: "",
  count: "회",
  ms: "ms",
  steps_per_min: "걸음/분",
  score: "점",
};

/** 측정값 표시. null은 '측정 불가'로 표기하며 0으로 바꾸지 않는다. */
export function formatMetric(value: number | null | undefined, unit: string, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "측정 불가";
  if (unit === "ratio") return `${(value * 100).toFixed(0)}%`;
  const suffix = UNIT_LABEL[unit] ?? ` ${unit}`;
  const sep = suffix && !suffix.startsWith("°") ? " " : "";
  return `${value.toFixed(digits)}${sep}${suffix}`.trim();
}

/** 부호를 포함한 차이 표기 (+1.2°). 개선/악화 판정 없이 수치만 표시한다. */
export function formatDelta(value: number | null | undefined, unit: string, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "비교 불가";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "±";
  return `${sign}${formatMetric(Math.abs(value), unit, digits)}`;
}

export function formatPercent(ratio: number | null | undefined): string {
  if (ratio == null || !Number.isFinite(ratio)) return "—";
  return `${Math.round(ratio * 100)}%`;
}
