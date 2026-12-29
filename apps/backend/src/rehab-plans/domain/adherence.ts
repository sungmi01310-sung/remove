import type { AdherenceMetrics, DailyActivityPoint } from '@remove/shared-types';
import { type DateOnly, eachDate } from '../../common/time/dates.js';

export interface ScheduleFact {
  scheduledDate: DateOnly;
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'SKIPPED' | 'CANCELLED';
  /** DB groupBy 결과를 그대로 넣을 때의 건수(기본 1) */
  count?: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * 운동 이행률 계산(순수 함수). 이행률 ≠ 의학적 회복률.
 * - 미래 일정, 취소 일정은 분모에서 제외
 * - 오늘 일정: 결론(완료·부분완료·건너뜀)이 났으면 분모에 포함, 아직 수행 전/진행 중이면 pendingToday로 분리
 * - 기한이 지난 SCHEDULED/IN_PROGRESS = 미수행(missed). 저장하지 않고 계산한다
 * - 부분 완료는 완료에 포함하지 않고 partialRate로 따로 제공
 * - 분모 0 → completionRate=null, dataStatus=INSUFFICIENT_DATA (0%로 오인 방지)
 * 일정은 계획당 날짜당 1건(DB 유니크)이므로 중복 완료 기록이 집계를 부풀리지 않는다.
 */
export function computeAdherence(facts: ScheduleFact[], from: DateOnly, to: DateOnly, today: DateOnly, timezone: string): AdherenceMetrics {
  const m = { completed: 0, partial: 0, skipped: 0, missed: 0, cancelled: 0, pendingToday: 0, upcoming: 0 };
  let scheduled = 0;
  for (const f of facts) {
    if (f.scheduledDate < from || f.scheduledDate > to) continue;
    const n = f.count ?? 1;
    scheduled += n;
    if (f.status === 'CANCELLED') m.cancelled += n;
    else if (f.scheduledDate > today) m.upcoming += n;
    else if (f.status === 'COMPLETED') m.completed += n;
    else if (f.status === 'PARTIALLY_COMPLETED') m.partial += n;
    else if (f.status === 'SKIPPED') m.skipped += n;
    else if (f.scheduledDate === today) m.pendingToday += n;
    else m.missed += n;
  }
  const eligible = m.completed + m.partial + m.skipped + m.missed;
  return {
    from,
    to,
    timezone,
    scheduledCount: scheduled,
    eligibleCount: eligible,
    completedCount: m.completed,
    partialCount: m.partial,
    skippedCount: m.skipped,
    missedCount: m.missed,
    cancelledCount: m.cancelled,
    pendingTodayCount: m.pendingToday,
    upcomingCount: m.upcoming,
    completionRate: eligible === 0 ? null : round1((m.completed / eligible) * 100),
    partialRate: eligible === 0 ? null : round1((m.partial / eligible) * 100),
    dataStatus: eligible === 0 ? 'INSUFFICIENT_DATA' : 'OK',
  };
}

/** 날짜별 활동 집계(차트용). 미래 날짜의 미결 일정은 missed로 세지 않는다. */
export function dailyActivity(facts: ScheduleFact[], from: DateOnly, to: DateOnly, today: DateOnly): DailyActivityPoint[] {
  const byDate = new Map<DateOnly, DailyActivityPoint>(eachDate(from, to).map((d) => [d, { date: d, scheduled: 0, completed: 0, partial: 0, skipped: 0, missed: 0 }]));
  for (const f of facts) {
    const p = byDate.get(f.scheduledDate);
    if (!p || f.status === 'CANCELLED') continue;
    const n = f.count ?? 1;
    p.scheduled += n;
    if (f.status === 'COMPLETED') p.completed += n;
    else if (f.status === 'PARTIALLY_COMPLETED') p.partial += n;
    else if (f.status === 'SKIPPED') p.skipped += n;
    else if (f.scheduledDate < today) p.missed += n;
  }
  return [...byDate.values()];
}

/**
 * 세션 종료 시 일정 상태 결정: 그 날짜의 모든 항목이 COMPLETED면 COMPLETED, 하나라도 기록이 있으면 PARTIALLY_COMPLETED.
 * 기록이 하나도 없거나 모두 SKIPPED/ABORTED면 PARTIALLY_COMPLETED가 아니라 호출 측에서 완료를 거부한다.
 */
export function scheduleOutcome(requiredItemIds: string[], performances: Array<{ rehabPlanItemId: string; completionStatus: string }>): 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'NONE' {
  const byItem = new Map(performances.map((p) => [p.rehabPlanItemId, p.completionStatus]));
  const done = requiredItemIds.filter((id) => byItem.get(id) === 'COMPLETED').length;
  const any = requiredItemIds.some((id) => byItem.get(id) === 'COMPLETED' || byItem.get(id) === 'PARTIAL');
  if (requiredItemIds.length > 0 && done === requiredItemIds.length) return 'COMPLETED';
  return any ? 'PARTIALLY_COMPLETED' : 'NONE';
}
