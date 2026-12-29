import { Injectable } from '@nestjs/common';
import { type DateOnly, fromDbDate, toDbDate } from '../common/time/dates.js';
import type { Prisma } from '../generated/prisma/client.js';
import { scheduleDates } from './domain/schedule-generator.js';

type Tx = Prisma.TransactionClient;

export type ScheduleSyncReason = 'PLAN_CHANGED' | 'PLAN_PAUSED' | 'PLAN_COMPLETED' | 'PLAN_CANCELLED';

export interface ScheduleSyncInput {
  organizationId: string;
  patientId: string;
  planId: string;
  versionId: string;
  /** null이면 생성할 일정 없음(일시중지·완료·취소) */
  window: { startDate: DateOnly; endDate: DateOnly; items: Array<{ scheduleDays: number[] }> } | null;
  today: DateOnly;
  timezone: string;
  now: Date;
  reason: ScheduleSyncReason;
}

/**
 * 계획 상태·구성에 맞춰 '오늘 이후의 미수행 일정'만 맞춘다(같은 트랜잭션에서 호출 — 활성화 실패 시 일정도 롤백).
 * - 보존: 세션이 있거나 IN_PROGRESS·COMPLETED·PARTIALLY_COMPLETED·SKIPPED인 일정, 오늘 이전 일정 전부
 * - 갱신: 미수행 SCHEDULED/CANCELLED 일정 → 필요한 날짜면 SCHEDULED + 새 버전, 아니면 CANCELLED(사유 기록)
 * - 생성: 없는 날짜만 createMany(skipDuplicates) — (계획, 날짜) 유니크로 재실행해도 중복이 생기지 않는다.
 */
@Injectable()
export class ScheduleSyncService {
  async sync(tx: Tx, input: ScheduleSyncInput): Promise<{ created: number; updated: number; cancelled: number }> {
    const desired = new Set(input.window ? scheduleDates(input.window.startDate, input.window.endDate, input.window.items, input.today) : []);
    const existing = await tx.exerciseSchedule.findMany({
      where: { rehabPlanId: input.planId, scheduledDate: { gte: toDbDate(input.today) } },
      select: { id: true, scheduledDate: true, status: true, rehabPlanVersionId: true, _count: { select: { sessions: true } } },
    });
    let updated = 0;
    let cancelled = 0;
    const existingDates = new Set<DateOnly>();
    for (const s of existing) {
      const date = fromDbDate(s.scheduledDate);
      existingDates.add(date);
      const untouched = s._count.sessions > 0 || !(s.status === 'SCHEDULED' || s.status === 'CANCELLED');
      if (untouched) continue;
      if (desired.has(date)) {
        if (s.status !== 'SCHEDULED' || s.rehabPlanVersionId !== input.versionId) {
          await tx.exerciseSchedule.update({ where: { id: s.id }, data: { status: 'SCHEDULED', rehabPlanVersionId: input.versionId, cancelledAt: null, cancelReason: null } });
          updated++;
        }
      } else if (s.status === 'SCHEDULED') {
        await tx.exerciseSchedule.update({ where: { id: s.id }, data: { status: 'CANCELLED', cancelledAt: input.now, cancelReason: input.reason } });
        cancelled++;
      }
    }
    const toCreate = [...desired].filter((d) => !existingDates.has(d));
    const created = toCreate.length
      ? (
          await tx.exerciseSchedule.createMany({
            data: toCreate.map((d) => ({
              organizationId: input.organizationId,
              patientId: input.patientId,
              rehabPlanId: input.planId,
              rehabPlanVersionId: input.versionId,
              scheduledDate: toDbDate(d),
              timezone: input.timezone,
            })),
            skipDuplicates: true,
          })
        ).count
      : 0;
    return { created, updated, cancelled };
  }
}
