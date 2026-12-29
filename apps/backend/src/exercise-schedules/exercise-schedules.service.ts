import { Injectable } from '@nestjs/common';
import type { ExerciseScheduleView, TodayScheduleResponse } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { addDays, dateInTimeZone, daysBetween, fromDbDate, toDbDate } from '../common/time/dates.js';
import { PrismaService } from '../database/prisma.service.js';
import { SCHEDULE_SELECT, toScheduleView } from './schedule-view.js';

const MAX_RANGE_DAYS = 92;

/**
 * 운동 일정 조회·건너뛰기. 환자 API는 서버 컨텍스트의 patientId만 사용한다(요청의 다른 환자 ID를 받지 않음).
 * '오늘'은 기관 시간대 기준 달력 날짜. 건너뛰기를 실패·악화 등 의학적 의미로 표시하지 않는다.
 */
@Injectable()
export class ExerciseSchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  async todayOf(organizationId: string) {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
    return { today: dateInTimeZone(this.clock.now(), org.timezone), timezone: org.timezone };
  }

  private range(today: string, from?: string, to?: string) {
    const f = from ?? today;
    const t = to ?? addDays(f, 13);
    if (t < f) throw DomainErrors.validation('to', 'beforeFrom');
    if (daysBetween(f, t) > MAX_RANGE_DAYS) throw DomainErrors.validation('to', 'rangeTooLong', `조회 기간은 최대 ${MAX_RANGE_DAYS}일입니다.`);
    return { from: f, to: t };
  }

  async list(ctx: AuthContext, patientId: string, from?: string, to?: string): Promise<ExerciseScheduleView[]> {
    const { today } = await this.todayOf(ctx.organizationId);
    const r = this.range(today, from, to);
    const rows = await this.prisma.exerciseSchedule.findMany({
      where: { organizationId: ctx.organizationId, patientId, scheduledDate: { gte: toDbDate(r.from), lte: toDbDate(r.to) } },
      orderBy: [{ scheduledDate: 'asc' }, { rehabPlanId: 'asc' }],
      select: SCHEDULE_SELECT,
    });
    return rows.map((s) => toScheduleView(s, today));
  }

  async mine(ctx: AuthContext, from?: string, to?: string) {
    if (!ctx.patientId) throw AuthErrors.notFound();
    return this.list(ctx, ctx.patientId, from, to);
  }

  async forPatient(ctx: AuthContext, patientId: string, from?: string, to?: string, requestId?: string) {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    return this.list(ctx, patientId, from, to);
  }

  async today(ctx: AuthContext, patientId: string): Promise<TodayScheduleResponse> {
    const { today, timezone } = await this.todayOf(ctx.organizationId);
    const [rows, openPlans] = await Promise.all([
      this.prisma.exerciseSchedule.findMany({
        where: { organizationId: ctx.organizationId, patientId, scheduledDate: toDbDate(today), status: { not: 'CANCELLED' } },
        orderBy: { rehabPlanId: 'asc' },
        select: SCHEDULE_SELECT,
      }),
      this.prisma.rehabPlan.count({ where: { organizationId: ctx.organizationId, patientId, status: { in: ['ACTIVE', 'PAUSED'] } } }),
    ]);
    const schedules = rows.map((s) => toScheduleView(s, today));
    return { date: today, timezone, schedules, state: schedules.length ? 'HAS_SCHEDULE' : openPlans ? 'NO_SCHEDULE_TODAY' : 'WAITING_FOR_PLAN' };
  }

  async myToday(ctx: AuthContext) {
    if (!ctx.patientId) throw AuthErrors.notFound();
    return this.today(ctx, ctx.patientId);
  }

  /** 오늘 또는 지난 미수행 일정만 건너뛸 수 있다(진행 중 세션이 있으면 중단 사용). 이미 건너뛴 일정은 그대로 반환(멱등). */
  async skip(ctx: AuthContext, scheduleId: string, reason: string | null | undefined, requestId?: string): Promise<ExerciseScheduleView> {
    if (!ctx.patientId) throw AuthErrors.notFound();
    const { today } = await this.todayOf(ctx.organizationId);
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, ctx.patientId!, 'WRITE_OWN_RECORDS', { requireOpen: true });
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM exercise_schedules WHERE id = ${scheduleId}::uuid AND patient_id = ${ctx.patientId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
      if (!rows[0]) throw AuthErrors.notFound();
      const s = await tx.exerciseSchedule.findUniqueOrThrow({ where: { id: scheduleId }, select: { status: true, scheduledDate: true, _count: { select: { sessions: { where: { status: 'IN_PROGRESS' } } } } } });
      if (s.status === 'SKIPPED') return;
      if (s.status !== 'SCHEDULED') throw DomainErrors.scheduleNotAvailable(`STATUS_${s.status}`);
      if (s._count.sessions > 0) throw DomainErrors.scheduleNotAvailable('SESSION_IN_PROGRESS');
      if (fromDbDate(s.scheduledDate) > today) throw DomainErrors.scheduleNotAvailable('FUTURE_DATE');
      await tx.exerciseSchedule.update({ where: { id: scheduleId }, data: { status: 'SKIPPED', skippedAt: this.clock.now(), skipReason: reason ?? null } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_SCHEDULE_SKIPPED', resourceType: 'ExerciseSchedule', resourceId: scheduleId, metadata: { hasReason: Boolean(reason) } });
    });
    const row = await this.prisma.exerciseSchedule.findUniqueOrThrow({ where: { id: scheduleId }, select: SCHEDULE_SELECT });
    return toScheduleView(row, today);
  }
}
