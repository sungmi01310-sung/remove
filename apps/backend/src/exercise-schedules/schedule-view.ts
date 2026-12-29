import type { ExerciseScheduleView, RehabPlanSnapshot } from '@remove/shared-types';
import { fromDbDate } from '../common/time/dates.js';
import { itemsForDate } from '../rehab-plans/domain/schedule-generator.js';

export const SCHEDULE_SELECT = {
  id: true,
  rehabPlanId: true,
  rehabPlanVersionId: true,
  scheduledDate: true,
  timezone: true,
  status: true,
  startedAt: true,
  completedAt: true,
  skippedAt: true,
  rehabPlan: { select: { title: true } },
  rehabPlanVersion: { select: { version: true, snapshot: true } },
  sessions: { where: { status: 'IN_PROGRESS' as const }, select: { id: true }, take: 1 },
} as const;

export interface ScheduleRow {
  id: string;
  rehabPlanId: string;
  rehabPlanVersionId: string;
  scheduledDate: Date;
  timezone: string;
  status: ExerciseScheduleView['status'];
  startedAt: Date | null;
  completedAt: Date | null;
  skippedAt: Date | null;
  rehabPlan: { title: string };
  rehabPlanVersion: { version: number; snapshot: unknown };
  sessions: Array<{ id: string }>;
}

/** 일정이 가리키는 계획 버전 스냅샷에서 그 날짜(요일)에 수행할 항목만 고른다 */
export function exercisesForSchedule(snapshot: unknown, date: string): RehabPlanSnapshot['exercises'] {
  return itemsForDate((snapshot as RehabPlanSnapshot).exercises ?? [], date);
}

export function toScheduleView(r: ScheduleRow, today: string): ExerciseScheduleView {
  const date = fromDbDate(r.scheduledDate);
  return {
    id: r.id,
    rehabPlanId: r.rehabPlanId,
    rehabPlanVersionId: r.rehabPlanVersionId,
    planTitle: r.rehabPlan.title,
    planVersion: r.rehabPlanVersion.version,
    scheduledDate: date,
    timezone: r.timezone,
    status: r.status,
    overdue: (r.status === 'SCHEDULED' || r.status === 'IN_PROGRESS') && date < today,
    exercises: exercisesForSchedule(r.rehabPlanVersion.snapshot, date),
    activeSessionId: r.sessions[0]?.id ?? null,
    startedAt: r.startedAt?.toISOString() ?? null,
    completedAt: r.completedAt?.toISOString() ?? null,
    skippedAt: r.skippedAt?.toISOString() ?? null,
  };
}
