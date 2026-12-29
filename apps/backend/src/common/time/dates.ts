/**
 * 날짜 단위(달력 날짜) 값과 시점(timestamptz)을 구분해 다룬다.
 * - 달력 날짜는 API·도메인에서 'YYYY-MM-DD' 문자열, DB에서는 date 컬럼(Prisma는 UTC 자정 Date로 표현)
 * - '오늘'은 기관 시간대(IANA, 기본 Asia/Seoul) 기준으로 계산한다 → 서버/브라우저 시간대에 영향받지 않음
 */
export type DateOnly = string;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnly(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** 주어진 시점의 해당 시간대 달력 날짜 */
export function dateInTimeZone(instant: Date, timeZone: string): DateOnly {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const toDbDate = (d: DateOnly): Date => new Date(`${d}T00:00:00Z`);
export const fromDbDate = (d: Date): DateOnly => d.toISOString().slice(0, 10);

export function addDays(d: DateOnly, n: number): DateOnly {
  const x = toDbDate(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fromDbDate(x);
}

/** ISO 요일(1=월 … 7=일) */
export function isoWeekday(d: DateOnly): number {
  const w = toDbDate(d).getUTCDay();
  return w === 0 ? 7 : w;
}

export function daysBetween(from: DateOnly, to: DateOnly): number {
  return Math.round((toDbDate(to).getTime() - toDbDate(from).getTime()) / 86_400_000);
}

/** [from, to] 포함 범위의 날짜 목록 */
export function eachDate(from: DateOnly, to: DateOnly): DateOnly[] {
  const out: DateOnly[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
