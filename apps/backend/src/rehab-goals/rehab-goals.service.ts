import { Injectable } from '@nestjs/common';
import type { RehabGoalView } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { fromDbDate, toDbDate } from '../common/time/dates.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { CreateRehabGoalDto, UpdateRehabGoalDto, UpdateRehabGoalStatusDto } from './dto/rehab-goal.dto.js';

const SELECT = {
  id: true,
  patientId: true,
  rehabPlanId: true,
  title: true,
  description: true,
  targetDate: true,
  status: true,
  achievedAt: true,
  visibility: true,
  revision: true,
  updatedAt: true,
  therapist: { select: { id: true, displayName: true } },
} satisfies Prisma.RehabGoalSelect;

/**
 * 재활 목표. 작성·수정·상태 변경은 담당 치료사만, 환자는 공개(PATIENT_VISIBLE) 목표 조회만.
 * 목표 달성(ACHIEVED)은 치료사 검토 값이며 운동 이행률로 자동 판정하지 않는다.
 */
@Injectable()
export class RehabGoalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  async list(ctx: AuthContext, patientId: string, requestId?: string): Promise<RehabGoalView[]> {
    const isPatient = ctx.role === 'PATIENT';
    await this.policy.assert(ctx, patientId, isPatient ? 'VIEW_OWN_RECORDS' : 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.rehabGoal.findMany({
      where: { organizationId: ctx.organizationId, patientId, ...(isPatient ? { visibility: 'PATIENT_VISIBLE' } : {}) },
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
      select: SELECT,
    });
    return rows.map((r) => this.view(r));
  }

  async create(ctx: AuthContext, patientId: string, dto: CreateRehabGoalDto, requestId?: string): Promise<RehabGoalView> {
    const id = await this.guard(ctx, patientId, requestId, () =>
      this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_CLINICAL', { requireOpen: true });
        if (dto.rehabPlanId) await this.assertPlan(tx, ctx, patientId, dto.rehabPlanId);
        const row = await tx.rehabGoal.create({
          data: {
            organizationId: ctx.organizationId,
            patientId,
            therapistId: ctx.therapistId!,
            rehabPlanId: dto.rehabPlanId ?? null,
            title: dto.title,
            description: dto.description ?? null,
            targetDate: dto.targetDate ? toDbDate(dto.targetDate) : null,
            visibility: dto.visibility ?? 'PATIENT_VISIBLE',
          },
          select: { id: true },
        });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REHAB_GOAL_CREATED', resourceType: 'RehabGoal', resourceId: row.id, metadata: { patientId } });
        return row.id;
      }),
    );
    return this.byId(ctx, id);
  }

  async update(ctx: AuthContext, goalId: string, dto: UpdateRehabGoalDto, requestId?: string): Promise<RehabGoalView> {
    await this.withGoal(ctx, goalId, requestId, async (tx, goal) => {
      const data: Prisma.RehabGoalUpdateManyMutationInput & { rehabPlanId?: string | null } = { revision: { increment: 1 } };
      if (dto.title !== undefined) data.title = dto.title;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.targetDate !== undefined) data.targetDate = dto.targetDate ? toDbDate(dto.targetDate) : null;
      if (dto.visibility !== undefined) data.visibility = dto.visibility;
      if (dto.rehabPlanId !== undefined) {
        if (dto.rehabPlanId) await this.assertPlan(tx, ctx, goal.patientId, dto.rehabPlanId);
        data.rehabPlanId = dto.rehabPlanId;
      }
      const r = await tx.rehabGoal.updateMany({ where: { id: goalId, revision: dto.revision }, data });
      if (r.count !== 1) throw DomainErrors.conflict();
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REHAB_GOAL_UPDATED', resourceType: 'RehabGoal', resourceId: goalId, metadata: { fields: Object.keys(data).filter((k) => k !== 'revision').join(',') } });
    });
    return this.byId(ctx, goalId);
  }

  async setStatus(ctx: AuthContext, goalId: string, dto: UpdateRehabGoalStatusDto, requestId?: string): Promise<RehabGoalView> {
    await this.withGoal(ctx, goalId, requestId, async (tx, goal) => {
      if (goal.status === dto.status) return;
      const r = await tx.rehabGoal.updateMany({
        where: { id: goalId, revision: dto.revision },
        data: { status: dto.status, achievedAt: dto.status === 'ACHIEVED' ? this.clock.now() : null, revision: { increment: 1 } },
      });
      if (r.count !== 1) throw DomainErrors.conflict();
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REHAB_GOAL_UPDATED', resourceType: 'RehabGoal', resourceId: goalId, metadata: { from: goal.status, to: dto.status } });
    });
    return this.byId(ctx, goalId);
  }

  private async byId(ctx: AuthContext, id: string) {
    return this.view(await this.prisma.rehabGoal.findFirstOrThrow({ where: { id, organizationId: ctx.organizationId }, select: SELECT }));
  }

  private async assertPlan(tx: Prisma.TransactionClient, ctx: AuthContext, patientId: string, planId: string) {
    const plan = await tx.rehabPlan.findFirst({ where: { id: planId, organizationId: ctx.organizationId, patientId }, select: { id: true } });
    if (!plan) throw DomainErrors.validation('rehabPlanId', 'notFound');
  }

  private async withGoal(ctx: AuthContext, goalId: string, requestId: string | undefined, fn: (tx: Prisma.TransactionClient, goal: { patientId: string; status: string }) => Promise<void>) {
    const ref = await this.prisma.rehabGoal.findFirst({ where: { id: goalId, organizationId: ctx.organizationId }, select: { patientId: true } });
    if (!ref) throw AuthErrors.notFound();
    await this.guard(ctx, ref.patientId, requestId, () =>
      this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, ref.patientId, 'WRITE_CLINICAL', { requireOpen: true });
        const goal = await tx.rehabGoal.findUniqueOrThrow({ where: { id: goalId }, select: { patientId: true, status: true } });
        await fn(tx, goal);
      }),
    );
  }

  private async guard<T>(ctx: AuthContext, patientId: string, requestId: string | undefined, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AppException && e.code === 'RESOURCE_NOT_FOUND') await this.policy.deny(ctx, patientId, 'WRITE_REHAB_GOAL', requestId);
      throw e;
    }
  }

  private view(r: Prisma.RehabGoalGetPayload<{ select: typeof SELECT }>): RehabGoalView {
    return {
      id: r.id,
      patientId: r.patientId,
      rehabPlanId: r.rehabPlanId,
      title: r.title,
      description: r.description,
      targetDate: r.targetDate ? fromDbDate(r.targetDate) : null,
      status: r.status,
      achievedAt: r.achievedAt?.toISOString() ?? null,
      visibility: r.visibility,
      createdBy: r.therapist,
      revision: r.revision,
      updatedAt: r.updatedAt.toISOString(),
    };
  }
}
