import { Injectable } from '@nestjs/common';
import type { IsoWeekday, RehabPlanTemplateView } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { ExercisesService } from '../exercises/exercises.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { type ItemInput, normalizePlanExerciseInputs, type PlanExerciseInputLike } from '../rehab-plans/domain/plan-inputs.js';

type Tx = Prisma.TransactionClient;

export interface TemplateInput {
  title: string;
  description?: string | null;
  defaultDurationDays?: number | null;
  items: PlanExerciseInputLike[];
}

const SELECT = {
  id: true,
  title: true,
  description: true,
  defaultDurationDays: true,
  status: true,
  revision: true,
  updatedAt: true,
  createdByTherapistId: true,
  createdBy: { select: { id: true, displayName: true } },
  items: {
    orderBy: { sortOrder: 'asc' as const },
    select: {
      sortOrder: true,
      exerciseVersionId: true,
      targetType: true,
      targetSets: true,
      targetRepetitions: true,
      targetDurationSeconds: true,
      restDurationSeconds: true,
      scheduleDays: true,
      therapistInstruction: true,
      exerciseVersion: { select: { name: true, exercise: { select: { status: true } } } },
    },
  },
} satisfies Prisma.RehabPlanTemplateSelect;

/**
 * 재활 프로그램 템플릿(치료사 편의용 운동 구성 초안). 기관 내 치료사가 함께 보고, 수정·보관은 작성자만.
 * 환자 질환·분석 결과로 자동 적용하지 않으며, 적용(from-template)은 항목을 복사하므로 템플릿 변경이 기존 계획을 바꾸지 않는다.
 */
@Injectable()
export class RehabPlanTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly exercises: ExercisesService,
  ) {}

  async list(ctx: AuthContext, includeArchived = false): Promise<RehabPlanTemplateView[]> {
    const rows = await this.prisma.rehabPlanTemplate.findMany({
      where: { organizationId: ctx.organizationId, ...(includeArchived ? {} : { status: 'ACTIVE' }) },
      orderBy: [{ updatedAt: 'desc' }],
      take: 100,
      select: SELECT,
    });
    return rows.map((r) => this.view(ctx, r));
  }

  async create(ctx: AuthContext, input: TemplateInput, requestId?: string): Promise<RehabPlanTemplateView> {
    const items = normalizePlanExerciseInputs(input.items);
    const id = await this.prisma.$transaction(async (tx) => {
      await this.exercises.assertAssignable(tx, ctx.organizationId, items.map((i) => i.exerciseVersionId));
      const t = await tx.rehabPlanTemplate.create({
        data: { organizationId: ctx.organizationId, createdByTherapistId: ctx.therapistId!, title: input.title, description: input.description ?? null, defaultDurationDays: input.defaultDurationDays ?? null },
        select: { id: true },
      });
      await this.writeItems(tx, ctx, t.id, items);
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REHAB_TEMPLATE_CHANGED', resourceType: 'RehabPlanTemplate', resourceId: t.id, metadata: { change: 'CREATED', items: items.length } });
      return t.id;
    });
    return this.byId(ctx, id);
  }

  async update(ctx: AuthContext, id: string, revision: number, input: Partial<TemplateInput>, requestId?: string): Promise<RehabPlanTemplateView> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockOwned(tx, ctx, id);
      const data: Prisma.RehabPlanTemplateUpdateManyMutationInput = { revision: { increment: 1 } };
      if (input.title !== undefined) data.title = input.title;
      if (input.description !== undefined) data.description = input.description;
      if (input.defaultDurationDays !== undefined) data.defaultDurationDays = input.defaultDurationDays;
      const r = await tx.rehabPlanTemplate.updateMany({ where: { id, revision, status: 'ACTIVE' }, data });
      if (r.count !== 1) throw DomainErrors.conflict();
      if (input.items) {
        const items = normalizePlanExerciseInputs(input.items);
        await this.exercises.assertAssignable(tx, ctx.organizationId, items.map((i) => i.exerciseVersionId));
        await tx.rehabPlanTemplateItem.deleteMany({ where: { templateId: id } });
        await this.writeItems(tx, ctx, id, items);
      }
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REHAB_TEMPLATE_CHANGED', resourceType: 'RehabPlanTemplate', resourceId: id, metadata: { change: 'UPDATED', itemsReplaced: Boolean(input.items) } });
    });
    return this.byId(ctx, id);
  }

  async duplicate(ctx: AuthContext, id: string, requestId?: string): Promise<RehabPlanTemplateView> {
    const src = await this.prisma.rehabPlanTemplate.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { items: { orderBy: { sortOrder: 'asc' } } } });
    if (!src) throw AuthErrors.notFound();
    return this.create(
      ctx,
      {
        title: `${src.title} (복사본)`.slice(0, 200),
        description: src.description,
        defaultDurationDays: src.defaultDurationDays,
        items: src.items.map((i) => ({ ...i, orderIndex: i.sortOrder, scheduleDays: i.scheduleDays })),
      },
      requestId,
    );
  }

  async archive(ctx: AuthContext, id: string, requestId?: string): Promise<RehabPlanTemplateView> {
    await this.prisma.$transaction(async (tx) => {
      const t = await this.lockOwned(tx, ctx, id);
      if (t.status === 'ARCHIVED') return;
      await tx.rehabPlanTemplate.update({ where: { id }, data: { status: 'ARCHIVED', archivedAt: this.clock.now(), revision: { increment: 1 } } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'REHAB_TEMPLATE_CHANGED', resourceType: 'RehabPlanTemplate', resourceId: id, metadata: { change: 'ARCHIVED' } });
    });
    return this.byId(ctx, id);
  }

  private async lockOwned(tx: Tx, ctx: AuthContext, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM rehab_plan_templates WHERE id = ${id}::uuid AND organization_id = ${ctx.organizationId}::uuid FOR UPDATE`;
    if (!rows[0]) throw AuthErrors.notFound();
    const t = await tx.rehabPlanTemplate.findUniqueOrThrow({ where: { id }, select: { createdByTherapistId: true, status: true } });
    if (t.createdByTherapistId !== ctx.therapistId) throw AuthErrors.forbidden();
    return t;
  }

  private async writeItems(tx: Tx, ctx: AuthContext, templateId: string, items: ItemInput[]) {
    if (!items.length) return;
    await tx.rehabPlanTemplateItem.createMany({
      data: items.map((i, n) => ({
        organizationId: ctx.organizationId,
        templateId,
        exerciseVersionId: i.exerciseVersionId,
        sortOrder: n,
        targetType: i.targetType,
        targetSets: i.targetSets,
        targetRepetitions: i.targetRepetitions,
        targetDurationSeconds: i.targetDurationSeconds,
        restDurationSeconds: i.restDurationSeconds,
        scheduleDays: i.scheduleDays,
        therapistInstruction: i.therapistInstruction,
      })),
    });
  }

  private async byId(ctx: AuthContext, id: string) {
    return this.view(ctx, await this.prisma.rehabPlanTemplate.findFirstOrThrow({ where: { id, organizationId: ctx.organizationId }, select: SELECT }));
  }

  private view(ctx: AuthContext, r: Prisma.RehabPlanTemplateGetPayload<{ select: typeof SELECT }>): RehabPlanTemplateView {
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      defaultDurationDays: r.defaultDurationDays,
      status: r.status,
      revision: r.revision,
      createdBy: r.createdBy,
      editable: r.createdByTherapistId === ctx.therapistId && r.status === 'ACTIVE',
      items: r.items.map((i) => ({
        orderIndex: i.sortOrder,
        exerciseVersionId: i.exerciseVersionId,
        title: i.exerciseVersion.name,
        exerciseStatus: i.exerciseVersion.exercise.status,
        targetType: i.targetType,
        targetSets: i.targetSets,
        targetRepetitions: i.targetRepetitions,
        targetDurationSeconds: i.targetDurationSeconds,
        restDurationSeconds: i.restDurationSeconds,
        scheduleDays: i.scheduleDays as IsoWeekday[],
        therapistInstruction: i.therapistInstruction,
      })),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
}
