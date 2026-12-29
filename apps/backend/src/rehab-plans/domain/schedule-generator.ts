import { addDays, type DateOnly, eachDate, isoWeekday } from '../../common/time/dates.js';

export interface ScheduleItemRule {
  scheduleDays: number[];
}

/**
 * 계획 기간·항목 요일 규칙으로 일정 날짜를 계산한다(순수 함수 — DB 반영은 서비스가 upsert로 처리).
 * 어떤 항목이라도 그 요일에 수행하도록 지정되어 있으면 그 날짜에 일정 하나를 만든다(계획당 날짜당 1건).
 * @param fromDate 이 날짜 이후만 생성(과거 일정은 만들지 않음). 보통 기관 시간대의 '오늘'
 */
export function scheduleDates(startDate: DateOnly, endDate: DateOnly, items: ScheduleItemRule[], fromDate?: DateOnly): DateOnly[] {
  const days = new Set(items.flatMap((i) => i.scheduleDays));
  if (days.size === 0) return [];
  const from = fromDate && fromDate > startDate ? fromDate : startDate;
  if (from > endDate) return [];
  return eachDate(from, endDate).filter((d) => days.has(isoWeekday(d)));
}

/** 특정 날짜에 수행할 항목만 고른다 */
export function itemsForDate<T extends ScheduleItemRule>(items: T[], date: DateOnly): T[] {
  const w = isoWeekday(date);
  return items.filter((i) => i.scheduleDays.includes(w));
}

export { addDays };
