import { Injectable } from '@nestjs/common';
import type { TherapistFeedbackView } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

const SELECT = {
  id: true,
  patientId: true,
  therapistId: true,
  rehabPlanId: true,
  exerciseSessionId: true,
  checkInId: true,
  content: true,
  visibility: true,
  status: true,
  publishedAt: true,
  revision: true,
  createdAt: true,
  therapist: { select: { id: true, displayName: true } },
} satisfies Prisma.TherapistFeedbackSelect;
type Row = Prisma.TherapistFeedbackGetPayload<{ select: typeof SELECT }>;

export interface FeedbackInput {
  content: string;
  visibility?: 'INTERNAL' | 'PATIENT_VISIBLE';
  rehabPlanId?: string | null;
  exerciseSessionId?: string | null;
  checkInId?: string | null;
}

/**
 * 치료사 피드백. 내부 기록(INTERNAL)과 환자 공개 피드백(PATIENT_VISIBLE)을 구분하고,
 * 환자 API는 PUBLISHED·PATIENT_VISIBLE만 반환한다. 공개된 피드백은 수정 불가(트리거).
 * 채팅·SMS·이메일·Push 알림은 구현하지 않는다.
 */
@Injectable()
export class FeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  async listForTherapist(ctx: AuthContext, patientId: string, requestId?: string): Promise<TherapistFeedbackView[]> {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.therapistFeedback.findMany({ where: { organizationId: ctx.organizationId, patientId }, orderBy: { createdAt: 'desc' }, take: 100, select: SELECT });
    return rows.map((r) => this.view(r));
  }

  async listMine(ctx: AuthContext, limit = 50): Promise<TherapistFeedbackView[]> {
    if (!ctx.patientId) throw AuthErrors.notFound();
    const rows = await this.prisma.therapistFeedback.findMany({
      where: { organizationId: ctx.organizationId, patientId: ctx.patientId, status: 'PUBLISHED', visibility: 'PATIENT_VISIBLE' },
      orderBy: { publishedAt: 'desc' },
      take: Math.min(limit, 100),
      select: SELECT,
    });
    return rows.map((r) => this.view(r));
  }

  async create(ctx: AuthContext, patientId: string, input: FeedbackInput, requestId?: string): Promise<TherapistFeedbackView> {
    const id = await this.guard(ctx, patientId, requestId, () =>
      this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_CLINICAL', { requireOpen: true });
        await this.assertLinks(tx, ctx, patientId, input);
        const row = await tx.therapistFeedback.create({
          data: {
            organizationId: ctx.organizationId,
            patientId,
            therapistId: ctx.therapistId!,
            rehabPlanId: input.rehabPlanId ?? null,
            exerciseSessionId: input.exerciseSessionId ?? null,
            checkInId: input.checkInId ?? null,
            content: input.content,
            visibility: input.visibility ?? 'PATIENT_VISIBLE',
          },
          select: { id: true },
        });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'FEEDBACK_CREATED', resourceType: 'TherapistFeedback', resourceId: row.id, metadata: { patientId, visibility: input.visibility ?? 'PATIENT_VISIBLE' } });
        return row.id;
      }),
    );
    return this.byId(ctx, id);
  }

  async update(ctx: AuthContext, id: string, revision: number, input: Partial<Pick<FeedbackInput, 'content' | 'visibility'>>, requestId?: string): Promise<TherapistFeedbackView> {
    await this.withDraft(ctx, id, revision, requestId, async (tx) => {
      const data: Prisma.TherapistFeedbackUpdateManyMutationInput = { revision: { increment: 1 } };
      if (input.content !== undefined) data.content = input.content;
      if (input.visibility !== undefined) data.visibility = input.visibility;
      const r = await tx.therapistFeedback.updateMany({ where: { id, revision, status: 'DRAFT' }, data });
      if (r.count !== 1) throw DomainErrors.conflict();
    });
    return this.byId(ctx, id);
  }

  async publish(ctx: AuthContext, id: string, revision: number, requestId?: string): Promise<TherapistFeedbackView> {
    await this.withDraft(ctx, id, revision, requestId, async (tx, row) => {
      if (row.visibility !== 'PATIENT_VISIBLE') throw DomainErrors.invalidState('내부 기록은 환자에게 공개할 수 없습니다.');
      const r = await tx.therapistFeedback.updateMany({ where: { id, revision, status: 'DRAFT' }, data: { status: 'PUBLISHED', publishedAt: this.clock.now(), revision: { increment: 1 } } });
      if (r.count !== 1) throw DomainErrors.conflict();
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'FEEDBACK_PUBLISHED', resourceType: 'TherapistFeedback', resourceId: id, metadata: { patientId: row.patientId } });
    });
    return this.byId(ctx, id);
  }

  private async assertLinks(tx: Prisma.TransactionClient, ctx: AuthContext, patientId: string, input: FeedbackInput) {
    const where = { organizationId: ctx.organizationId, patientId };
    if (input.rehabPlanId && !(await tx.rehabPlan.findFirst({ where: { ...where, id: input.rehabPlanId }, select: { id: true } }))) throw DomainErrors.validation('rehabPlanId', 'notFound');
    if (input.exerciseSessionId && !(await tx.exerciseSession.findFirst({ where: { ...where, id: input.exerciseSessionId }, select: { id: true } }))) throw DomainErrors.validation('exerciseSessionId', 'notFound');
    if (input.checkInId && !(await tx.patientCheckIn.findFirst({ where: { ...where, id: input.checkInId }, select: { id: true } }))) throw DomainErrors.validation('checkInId', 'notFound');
  }

  private async withDraft(ctx: AuthContext, id: string, revision: number, requestId: string | undefined, fn: (tx: Prisma.TransactionClient, row: { patientId: string; visibility: string }) => Promise<void>) {
    const ref = await this.prisma.therapistFeedback.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { patientId: true } });
    if (!ref) throw AuthErrors.notFound();
    await this.guard(ctx, ref.patientId, requestId, () =>
      this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, ref.patientId, 'WRITE_CLINICAL');
        const row = await tx.therapistFeedback.findUniqueOrThrow({ where: { id }, select: { patientId: true, therapistId: true, status: true, visibility: true, revision: true } });
        if (row.status !== 'DRAFT') throw DomainErrors.invalidState('공개된 피드백은 수정할 수 없습니다.');
        if (row.therapistId !== ctx.therapistId) throw AuthErrors.forbidden();
        if (row.revision !== revision) throw DomainErrors.conflict();
        await fn(tx, row);
      }),
    );
  }

  private async guard<T>(ctx: AuthContext, patientId: string, requestId: string | undefined, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof AppException && e.code === 'RESOURCE_NOT_FOUND') await this.policy.deny(ctx, patientId, 'WRITE_FEEDBACK', requestId);
      throw e;
    }
  }

  private async byId(ctx: AuthContext, id: string) {
    return this.view(await this.prisma.therapistFeedback.findFirstOrThrow({ where: { id, organizationId: ctx.organizationId }, select: SELECT }));
  }

  view(r: Row): TherapistFeedbackView {
    return {
      id: r.id,
      patientId: r.patientId,
      therapist: r.therapist,
      rehabPlanId: r.rehabPlanId,
      exerciseSessionId: r.exerciseSessionId,
      checkInId: r.checkInId,
      content: r.content,
      visibility: r.visibility,
      status: r.status,
      publishedAt: r.publishedAt?.toISOString() ?? null,
      revision: r.revision,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
