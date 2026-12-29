import { Injectable } from '@nestjs/common';
import type { ExerciseSessionView } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { dateInTimeZone, fromDbDate, toDbDate } from '../common/time/dates.js';
import { PrismaService } from '../database/prisma.service.js';
import { exercisesForSchedule } from '../exercise-schedules/schedule-view.js';
import type { Prisma } from '../generated/prisma/client.js';
import { scheduleOutcome } from '../rehab-plans/domain/adherence.js';
import type { AbortSessionDto, RecordPerformanceDto, SessionListQuery, StartExerciseSessionDto } from './dto/exercise-session.dto.js';

type Tx = Prisma.TransactionClient;

const SESSION_SELECT = {
  id: true,
  patientId: true,
  rehabPlanId: true,
  rehabPlanVersionId: true,
  exerciseScheduleId: true,
  status: true,
  source: true,
  startedAt: true,
  endedAt: true,
  abortReason: true,
  schedule: { select: { scheduledDate: true } },
  rehabPlanVersion: { select: { version: true, snapshot: true } },
  performances: {
    orderBy: { recordedAt: 'asc' as const },
    select: {
      id: true,
      rehabPlanItemId: true,
      exerciseVersionId: true,
      targetTypeSnapshot: true,
      targetSetsSnapshot: true,
      targetRepetitionsSnapshot: true,
      targetDurationSecondsSnapshot: true,
      completedSets: true,
      completedRepetitions: true,
      durationSeconds: true,
      completionStatus: true,
      source: true,
      recordedAt: true,
      exerciseVersion: { select: { name: true } },
    },
  },
} satisfies Prisma.ExerciseSessionSelect;
type SessionRow = Prisma.ExerciseSessionGetPayload<{ select: typeof SESSION_SELECT }>;

/**
 * 운동 수행 세션(MANUAL 기록).
 * - 서버가 환자 ID를 결정(ctx.patientId) — 요청 본문으로 다른 환자·AI 점수·source를 지정할 수 없다(DTO 화이트리스트).
 * - 멱등성: 시작은 (patientId, clientRequestId) 유니크 + 일정당 IN_PROGRESS 1개(부분 유니크). 재전송·동시 요청은 기존 세션 반환.
 *   수행 기록은 (세션, 항목) 유니크 → 같은 항목은 진행 중 세션에서만 갱신(중복 행 없음).
 * - 목표 Snapshot: 수행 당시 일정이 가리키는 계획 버전 스냅샷의 목표값을 기록에 복사 → 이후 계획 변경이 과거 기록에 영향 없음.
 * - 종료된 세션·기록은 수정 불가(서비스 + DB 트리거). 세션 종료가 재활 목표 달성을 의미하지 않는다.
 */
@Injectable()
export class ExerciseSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  private async today(organizationId: string) {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
    return dateInTimeZone(this.clock.now(), org.timezone);
  }

  async start(ctx: AuthContext, dto: StartExerciseSessionDto, requestId?: string): Promise<ExerciseSessionView> {
    const patientId = this.patientIdOf(ctx);
    const replay = await this.prisma.exerciseSession.findUnique({ where: { patientId_clientRequestId: { patientId, clientRequestId: dto.clientRequestId } }, select: { id: true, exerciseScheduleId: true } });
    if (replay) {
      if (replay.exerciseScheduleId !== dto.exerciseScheduleId) throw DomainErrors.duplicateRequest();
      return this.view(ctx, replay.id);
    }
    const today = await this.today(ctx.organizationId);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_OWN_RECORDS', { requireActive: true });
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM exercise_schedules WHERE id = ${dto.exerciseScheduleId}::uuid AND patient_id = ${patientId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
        if (!rows[0]) throw AuthErrors.notFound();
        const s = await tx.exerciseSchedule.findUniqueOrThrow({
          where: { id: dto.exerciseScheduleId },
          select: { id: true, status: true, scheduledDate: true, rehabPlanId: true, rehabPlanVersionId: true, sessions: { where: { status: 'IN_PROGRESS' }, select: { id: true } } },
        });
        // 계획 일시중지·종료와 직렬화
        const plan = await tx.$queryRaw<Array<{ status: string }>>`SELECT status FROM rehab_plans WHERE id = ${s.rehabPlanId}::uuid FOR SHARE`;
        if (plan[0]?.status !== 'ACTIVE') throw DomainErrors.scheduleNotAvailable('PLAN_NOT_ACTIVE');
        if (fromDbDate(s.scheduledDate) !== today) throw DomainErrors.scheduleNotAvailable('NOT_TODAY');
        if (s.sessions[0]) return s.sessions[0].id; // 이미 진행 중인 세션 이어서 하기(중복 생성 없음)
        if (s.status !== 'SCHEDULED') throw DomainErrors.scheduleNotAvailable(`STATUS_${s.status}`);
        const now = this.clock.now();
        const session = await tx.exerciseSession.create({
          data: {
            organizationId: ctx.organizationId,
            patientId,
            rehabPlanId: s.rehabPlanId,
            rehabPlanVersionId: s.rehabPlanVersionId,
            exerciseScheduleId: s.id,
            status: 'IN_PROGRESS',
            source: 'MANUAL',
            startedAt: now,
            clientRequestId: dto.clientRequestId,
          },
          select: { id: true },
        });
        await tx.exerciseSchedule.update({ where: { id: s.id }, data: { status: 'IN_PROGRESS', startedAt: now } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_SESSION_STARTED', resourceType: 'ExerciseSession', resourceId: session.id, metadata: { scheduleId: s.id } });
        return session.id;
      });
      return this.view(ctx, id);
    } catch (e) {
      if (isUniqueViolation(e)) {
        // 동시 재전송: 먼저 커밋된 세션을 반환
        const existing = await this.prisma.exerciseSession.findFirst({
          where: { patientId, OR: [{ clientRequestId: dto.clientRequestId }, { exerciseScheduleId: dto.exerciseScheduleId, status: 'IN_PROGRESS' }] },
          select: { id: true },
        });
        if (existing) return this.view(ctx, existing.id);
      }
      throw e;
    }
  }

  // 수행 기록은 세션 단위 감사(시작·완료·중단)로 추적하므로 개별 기록에는 감사 로그를 남기지 않는다(requestId 미사용)
  async record(ctx: AuthContext, sessionId: string, dto: RecordPerformanceDto, _requestId?: string): Promise<ExerciseSessionView> {
    if (dto.completionStatus === 'COMPLETED' || dto.completionStatus === 'PARTIAL') {
      if (dto.completedSets == null && dto.completedRepetitions == null && dto.durationSeconds == null) {
        throw DomainErrors.validation('completedRepetitions', 'valueRequired', '완료·부분 완료는 세트·횟수·시간 중 하나 이상을 입력해야 합니다.');
      }
    }
    try {
      await this.withOpenSession(ctx, sessionId, async (tx, session) => {
        const date = fromDbDate(session.schedule.scheduledDate);
        const target = exercisesForSchedule(session.rehabPlanVersion.snapshot, date).find((e) => e.itemId === dto.rehabPlanItemId);
        if (!target) throw DomainErrors.sessionInvalid('ITEM_NOT_IN_SESSION', 'rehabPlanItemId');
        const existing = await tx.exercisePerformance.findUnique({ where: { exerciseSessionId_rehabPlanItemId: { exerciseSessionId: sessionId, rehabPlanItemId: dto.rehabPlanItemId } }, select: { id: true, clientRequestId: true } });
        if (existing?.clientRequestId === dto.clientRequestId) return; // 재전송
        const values = {
          completedSets: dto.completedSets ?? null,
          completedRepetitions: dto.completedRepetitions ?? null,
          durationSeconds: dto.durationSeconds ?? null,
          completionStatus: dto.completionStatus,
          recordedAt: this.clock.now(),
          clientRequestId: dto.clientRequestId,
        };
        if (existing) await tx.exercisePerformance.update({ where: { id: existing.id }, data: values });
        else {
          await tx.exercisePerformance.create({
            data: {
              organizationId: ctx.organizationId,
              exerciseSessionId: sessionId,
              rehabPlanId: session.rehabPlanId,
              rehabPlanItemId: target.itemId,
              exerciseVersionId: target.exerciseVersionId,
              targetTypeSnapshot: target.targetType,
              targetSetsSnapshot: target.targetSets,
              targetRepetitionsSnapshot: target.targetRepetitions,
              targetDurationSecondsSnapshot: target.targetDurationSeconds,
              source: 'MANUAL',
              ...values,
            },
          });
        }
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw DomainErrors.duplicateRequest();
      throw e;
    }
    return this.view(ctx, sessionId);
  }

  async complete(ctx: AuthContext, sessionId: string, requestId?: string): Promise<ExerciseSessionView> {
    const current = await this.prisma.exerciseSession.findFirst({ where: { id: sessionId, organizationId: ctx.organizationId, patientId: this.patientIdOf(ctx) }, select: { status: true } });
    if (current?.status === 'COMPLETED') return this.view(ctx, sessionId); // 멱등
    await this.withOpenSession(ctx, sessionId, async (tx, session) => {
      const date = fromDbDate(session.schedule.scheduledDate);
      const required = exercisesForSchedule(session.rehabPlanVersion.snapshot, date).map((e) => e.itemId);
      const perfs = await tx.exercisePerformance.findMany({ where: { exerciseSessionId: sessionId }, select: { rehabPlanItemId: true, completionStatus: true } });
      const outcome = scheduleOutcome(required, perfs);
      if (outcome === 'NONE') throw DomainErrors.sessionInvalid('NO_PERFORMANCE');
      const now = this.clock.now();
      await tx.exerciseSession.update({ where: { id: sessionId }, data: { status: 'COMPLETED', endedAt: now } });
      await tx.exerciseSchedule.update({ where: { id: session.exerciseScheduleId }, data: { status: outcome, completedAt: now } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_SESSION_COMPLETED', resourceType: 'ExerciseSession', resourceId: sessionId, metadata: { outcome, recorded: perfs.length, required: required.length } });
    });
    return this.view(ctx, sessionId);
  }

  /** 언제든 중단 가능. 일정은 SCHEDULED로 되돌려 같은 날 다시 시작할 수 있다(중단을 실패·악화로 해석하지 않음). */
  async abort(ctx: AuthContext, sessionId: string, dto: AbortSessionDto, requestId?: string): Promise<ExerciseSessionView> {
    const current = await this.prisma.exerciseSession.findFirst({ where: { id: sessionId, organizationId: ctx.organizationId, patientId: this.patientIdOf(ctx) }, select: { status: true } });
    if (current?.status === 'ABORTED') return this.view(ctx, sessionId);
    await this.withOpenSession(ctx, sessionId, async (tx, session) => {
      const now = this.clock.now();
      await tx.exerciseSession.update({ where: { id: sessionId }, data: { status: 'ABORTED', endedAt: now, abortReason: dto.reason ?? null } });
      await tx.exerciseSchedule.updateMany({ where: { id: session.exerciseScheduleId, status: 'IN_PROGRESS' }, data: { status: 'SCHEDULED' } });
      if (dto.discomfortScore != null || dto.requestsTherapistReview) {
        await tx.patientCheckIn.create({
          data: {
            organizationId: ctx.organizationId,
            patientId: session.patientId,
            exerciseSessionId: sessionId,
            discomfortScore: dto.discomfortScore ?? null,
            conditionNote: dto.discomfortScore == null ? '운동 중단 — 치료사 확인 요청' : null,
            requestsTherapistReview: Boolean(dto.requestsTherapistReview),
            recordedAt: now,
            clientRequestId: `abort-${dto.clientRequestId}`.slice(0, 100),
          },
        });
      }
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'EXERCISE_SESSION_ABORTED',
        resourceType: 'ExerciseSession',
        resourceId: sessionId,
        metadata: { hasReason: Boolean(dto.reason), reviewRequested: Boolean(dto.requestsTherapistReview) },
      });
    });
    return this.view(ctx, sessionId);
  }

  async get(ctx: AuthContext, sessionId: string, requestId?: string): Promise<ExerciseSessionView> {
    const s = await this.prisma.exerciseSession.findFirst({ where: { id: sessionId, organizationId: ctx.organizationId }, select: { patientId: true } });
    const action = ctx.role === 'PATIENT' ? 'VIEW_OWN_RECORDS' : 'VIEW_CLINICAL';
    if (!s || !(await this.policy.can(ctx, s.patientId, action))) {
      await this.policy.deny(ctx, sessionId, 'VIEW_EXERCISE_SESSION', requestId, 'ExerciseSession');
      throw AuthErrors.notFound();
    }
    return this.view(ctx, sessionId);
  }

  async list(ctx: AuthContext, patientId: string, q: SessionListQuery): Promise<ExerciseSessionView[]> {
    const rows = await this.prisma.exerciseSession.findMany({
      where: {
        organizationId: ctx.organizationId,
        patientId,
        ...(q.from || q.to ? { schedule: { scheduledDate: { ...(q.from ? { gte: toDbDate(q.from) } : {}), ...(q.to ? { lte: toDbDate(q.to) } : {}) } } } : {}),
      },
      orderBy: { startedAt: 'desc' },
      take: q.limit ?? 20,
      select: SESSION_SELECT,
    });
    return rows.map((r) => this.toView(r));
  }

  async mine(ctx: AuthContext, q: SessionListQuery) {
    return this.list(ctx, this.patientIdOf(ctx), q);
  }

  async forPatient(ctx: AuthContext, patientId: string, q: SessionListQuery, requestId?: string) {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    return this.list(ctx, patientId, q);
  }

  // ── 내부 ──

  private patientIdOf(ctx: AuthContext): string {
    if (ctx.role !== 'PATIENT' || !ctx.patientId) throw AuthErrors.roleForbidden();
    return ctx.patientId;
  }

  private async withOpenSession(ctx: AuthContext, sessionId: string, fn: (tx: Tx, s: { patientId: string; rehabPlanId: string; exerciseScheduleId: string; schedule: { scheduledDate: Date }; rehabPlanVersion: { snapshot: unknown } }) => Promise<void>) {
    const patientId = this.patientIdOf(ctx);
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_OWN_RECORDS');
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM exercise_sessions WHERE id = ${sessionId}::uuid AND patient_id = ${patientId}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
      if (!rows[0]) throw AuthErrors.notFound();
      const s = await tx.exerciseSession.findUniqueOrThrow({
        where: { id: sessionId },
        select: { status: true, patientId: true, rehabPlanId: true, exerciseScheduleId: true, schedule: { select: { scheduledDate: true } }, rehabPlanVersion: { select: { snapshot: true } } },
      });
      if (s.status !== 'IN_PROGRESS') throw DomainErrors.sessionClosed();
      await fn(tx, s);
    });
  }

  private async view(ctx: AuthContext, id: string): Promise<ExerciseSessionView> {
    return this.toView(await this.prisma.exerciseSession.findFirstOrThrow({ where: { id, organizationId: ctx.organizationId }, select: SESSION_SELECT }));
  }

  private toView(r: SessionRow): ExerciseSessionView {
    const date = fromDbDate(r.schedule.scheduledDate);
    return {
      id: r.id,
      patientId: r.patientId,
      rehabPlanId: r.rehabPlanId,
      rehabPlanVersionId: r.rehabPlanVersionId,
      planVersion: r.rehabPlanVersion.version,
      exerciseScheduleId: r.exerciseScheduleId,
      scheduledDate: date,
      status: r.status,
      source: r.source,
      startedAt: r.startedAt.toISOString(),
      endedAt: r.endedAt?.toISOString() ?? null,
      abortReason: r.abortReason,
      exercises: exercisesForSchedule(r.rehabPlanVersion.snapshot, date),
      performances: r.performances.map((p) => ({
        id: p.id,
        rehabPlanItemId: p.rehabPlanItemId,
        exerciseVersionId: p.exerciseVersionId,
        title: p.exerciseVersion.name,
        targetType: p.targetTypeSnapshot,
        targetSets: p.targetSetsSnapshot,
        targetRepetitions: p.targetRepetitionsSnapshot,
        targetDurationSeconds: p.targetDurationSecondsSnapshot,
        completedSets: p.completedSets,
        completedRepetitions: p.completedRepetitions,
        durationSeconds: p.durationSeconds,
        completionStatus: p.completionStatus,
        source: p.source,
        recordedAt: p.recordedAt.toISOString(),
      })),
    };
  }
}
