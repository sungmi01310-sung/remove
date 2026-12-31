/**
 * STEP 18·19 공용 기간 계산. 대시보드와 리포트가 같은 경계를 쓴다.
 * - 저장은 UTC, 경계는 기관 시간대(기본 Asia/Seoul)의 달력 날짜 자정.
 * - 구간은 반열림 [start, end). '최근 7일'은 168시간이 아니라 오늘을 포함한 달력 날짜 7일이다.
 */
export const ANALYTICS_PERIODS = ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'LAST_90_DAYS', 'ALL', 'CUSTOM'] as const;
export type AnalyticsPeriodKey = (typeof ANALYTICS_PERIODS)[number];
export const ANALYTICS_BUCKETS = ['DAY', 'WEEK', 'MONTH'] as const;
export type AnalyticsBucket = (typeof ANALYTICS_BUCKETS)[number];
export const DEFAULT_ANALYTICS_TIMEZONE = 'Asia/Seoul';
/** 직접 고른 기간의 최대 길이(일, 양 끝 포함) */
export const MAX_CUSTOM_PERIOD_DAYS = 1096;
export const MAX_BUCKETS = 400;

export interface AnalyticsPeriod {
  key: AnalyticsPeriodKey;
  timezone: string;
  /** 첫날(포함). 전체 기간이면 null */
  from: string | null;
  /** 마지막 날(포함) */
  to: string;
  /** UTC 시작 시각(포함). 전체 기간이면 null */
  start: string | null;
  /** UTC 끝 시각(미포함) */
  end: string;
}

export type AnalyticsPeriodErrorReason = 'INVALID_PERIOD' | 'INVALID_DATE' | 'REQUIRED' | 'BEFORE_FROM' | 'FUTURE' | 'TOO_LONG' | 'ONLY_FOR_CUSTOM' | 'INVALID_TIMEZONE' | 'TOO_MANY_BUCKETS';
export class AnalyticsPeriodError extends Error {
  constructor(
    readonly field: 'period' | 'from' | 'to' | 'timezone' | 'bucket',
    readonly reason: AnalyticsPeriodErrorReason,
  ) {
    super(`${field}: ${reason}`);
    this.name = 'AnalyticsPeriodError';
  }
}

const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      throw new AnalyticsPeriodError('timezone', 'INVALID_TIMEZONE');
    }
    formatters.set(timeZone, f);
  }
  return f;
}
/** 그 시각의 현지 시계를 UTC인 것처럼 읽은 값 */
function wallClock(ms: number, timeZone: string): number {
  const p: Record<string, number> = {};
  for (const { type, value } of formatter(timeZone).formatToParts(ms)) if (type !== 'literal') p[type] = Number(value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function isCalendarDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const ms = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(ms) && isoDay(ms) === v;
}
export const localDate = (at: Date, timeZone: string): string => isoDay(wallClock(at.getTime(), timeZone));
export const addCalendarDays = (d: string, n: number): string => isoDay(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS);
export const calendarDaysBetween = (from: string, to: string): number => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;

/** 그 날짜가 시작되는 UTC 시각. 서머타임으로 자정이 없는 날은 그날의 첫 순간이다. */
export function startOfLocalDate(date: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T00:00:00Z`);
  const candidates = [wall - DAY_MS, wall + DAY_MS].map((ms) => wall - (wallClock(ms, timeZone) - ms)).toSorted((a, b) => a - b);
  const hit = candidates.find((ms) => localDate(new Date(ms), timeZone) === date && localDate(new Date(ms - 1), timeZone) < date);
  return new Date(hit ?? candidates[0]!);
}

const DAYS: Record<Exclude<AnalyticsPeriodKey, 'ALL' | 'CUSTOM'>, number> = { TODAY: 1, LAST_7_DAYS: 7, LAST_30_DAYS: 30, LAST_90_DAYS: 90 };

export function resolvePeriod(q: { period: AnalyticsPeriodKey; from?: string | null; to?: string | null }, now: Date, timezone: string = DEFAULT_ANALYTICS_TIMEZONE): AnalyticsPeriod {
  const today = localDate(now, timezone);
  const make = (from: string | null, to: string): AnalyticsPeriod => ({
    key: q.period,
    timezone,
    from,
    to,
    start: from ? startOfLocalDate(from, timezone).toISOString() : null,
    end: startOfLocalDate(addCalendarDays(to, 1), timezone).toISOString(),
  });
  if (q.period !== 'CUSTOM') {
    if (!(ANALYTICS_PERIODS as readonly string[]).includes(q.period)) throw new AnalyticsPeriodError('period', 'INVALID_PERIOD');
    if (q.from) throw new AnalyticsPeriodError('from', 'ONLY_FOR_CUSTOM');
    if (q.to) throw new AnalyticsPeriodError('to', 'ONLY_FOR_CUSTOM');
    return q.period === 'ALL' ? make(null, today) : make(addCalendarDays(today, 1 - DAYS[q.period]), today);
  }
  for (const f of ['from', 'to'] as const) {
    if (!q[f]) throw new AnalyticsPeriodError(f, 'REQUIRED');
    if (!isCalendarDate(q[f])) throw new AnalyticsPeriodError(f, 'INVALID_DATE');
  }
  const [from, to] = [q.from!, q.to!];
  if (to < from) throw new AnalyticsPeriodError('to', 'BEFORE_FROM');
  if (to > today) throw new AnalyticsPeriodError('to', 'FUTURE');
  if (calendarDaysBetween(from, to) + 1 > MAX_CUSTOM_PERIOD_DAYS) throw new AnalyticsPeriodError('to', 'TOO_LONG');
  return make(from, to);
}

/** 같은 길이의 바로 앞 기간. 전체 기간에는 앞 기간이 없다. */
export function previousPeriod(p: AnalyticsPeriod): AnalyticsPeriod | null {
  if (!p.from || !p.start) return null;
  const to = addCalendarDays(p.from, -1);
  const from = addCalendarDays(to, -calendarDaysBetween(p.from, p.to));
  return { key: 'CUSTOM', timezone: p.timezone, from, to, start: startOfLocalDate(from, p.timezone).toISOString(), end: p.start };
}

/** 그 날짜가 속한 구간의 첫날. 주는 월요일에 시작한다(PostgreSQL date_trunc와 같다). */
export function bucketStart(date: string, bucket: AnalyticsBucket): string {
  if (bucket === 'DAY') return date;
  if (bucket === 'MONTH') return `${date.slice(0, 7)}-01`;
  return addCalendarDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
}
export function nextBucket(date: string, bucket: AnalyticsBucket): string {
  if (bucket !== 'MONTH') return addCalendarDays(date, bucket === 'DAY' ? 1 : 7);
  const [y, m] = date.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}
export function autoBucket(from: string, to: string): AnalyticsBucket {
  const days = calendarDaysBetween(from, to) + 1;
  return days <= 31 ? 'DAY' : days <= 183 ? 'WEEK' : 'MONTH';
}
/** 기간 안의 모든 구간 첫날. 기록이 없는 구간도 빠지지 않는다. */
export function listBuckets(from: string, to: string, bucket: AnalyticsBucket): string[] {
  const out: string[] = [];
  for (let d = bucketStart(from, bucket); d <= to; d = nextBucket(d, bucket)) {
    if (out.length >= MAX_BUCKETS) throw new AnalyticsPeriodError('bucket', 'TOO_MANY_BUCKETS');
    out.push(d);
  }
  return out;
}
