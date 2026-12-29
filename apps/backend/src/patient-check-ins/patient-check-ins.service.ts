import { Injectable } from '@nestjs/common';
import type { PatientCheckInView } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export interface CreateCheckInInput {
  exerciseSessionId?: string | null;
  discomfortScore?: number | null;
  perceivedDifficulty?: number | null;
  conditionNote?: string | null;
  requestsTherapistReview?: boolean;
  clientRequestId: string;
}

const SELECT = {
  id: true,
  exerciseSessionId: true,
  discomfortScore: true,
  perceivedDifficulty: true,
  conditionNote: true,
  requestsTherapistReview: true,
  acknowledgedAt: true,
  recordedAt: true,
} satisfies Prisma.PatientCheckInSelect;

/**
 * 환자 자기보고(불편감 0~10, 체감 난이도 1~5, 메모). 진단·회복 지표로 사용하지 않으며 AI가 강도를 자동 조정하지 않는다.
 * 본인만 작성(서버가 patientId 결정), (patientId, clientRequestId) 유니크로 재전송 중복 방지.
 * 감사 로그에는 점수·메모 원문을 넣지 않는다.
 */
@Injectable()
export class PatientCheckInsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  async create(ctx: AuthContext, input: CreateCheckInInput, requestId?: string): Promise<PatientCheckInView> {
    if (ctx.role !== 'PATIENT' || !ctx.patientId) throw AuthErrors.roleForbidden();
    const patientId = ctx.patientId;
    if (input.discomfortScore == null && input.perceivedDifficulty == null && !input.conditionNote) {
      throw DomainErrors.validation('discomfortScore', 'emptyCheckIn', '불편감·난이도·메모 중 하나 이상 입력해주세요.');
    }
    const replay = await this.prisma.patientCheckIn.findUnique({ where: { patientId_clientRequestId: { patientId, clientRequestId: input.clientRequestId } }, select: SELECT });
    if (replay) return this.view(replay);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_OWN_RECORDS', { requireOpen: true });
        if (input.exerciseSessionId) {
          const s = await tx.exerciseSession.findFirst({ where: { id: input.exerciseSessionId, patientId, organizationId: ctx.organizationId }, select: { id: true } });
          if (!s) throw DomainErrors.validation('exerciseSessionId', 'notFound');
        }
        const created = await tx.patientCheckIn.create({
          data: {
            organizationId: ctx.organizationId,
            patientId,
            exerciseSessionId: input.exerciseSessionId ?? null,
            discomfortScore: input.discomfortScore ?? null,
            perceivedDifficulty: input.perceivedDifficulty ?? null,
            conditionNote: input.conditionNote ?? null,
            requestsTherapistReview: Boolean(input.requestsTherapistReview),
            recordedAt: this.clock.now(),
            clientRequestId: input.clientRequestId,
          },
          select: SELECT,
        });
        await this.audit.write(tx, {
          ...auditActor(ctx, requestId),
          action: 'CHECK_IN_RECORDED',
          resourceType: 'PatientCheckIn',
          resourceId: created.id,
          metadata: { reviewRequested: created.requestsTherapistReview, linkedSession: Boolean(created.exerciseSessionId) },
        });
        return created;
      });
      return this.view(row);
    } catch (e) {
      if (isUniqueViolation(e)) {
        const again = await this.prisma.patientCheckIn.findUnique({ where: { patientId_clientRequestId: { patientId, clientRequestId: input.clientRequestId } }, select: SELECT });
        if (again) return this.view(again);
      }
      throw e;
    }
  }

  async list(ctx: AuthContext, patientId: string, limit = 50): Promise<PatientCheckInView[]> {
    const rows = await this.prisma.patientCheckIn.findMany({ where: { organizationId: ctx.organizationId, patientId }, orderBy: { recordedAt: 'desc' }, take: Math.min(limit, 100), select: SELECT });
    return rows.map((r) => this.view(r));
  }

  async mine(ctx: AuthContext) {
    if (!ctx.patientId) throw AuthErrors.notFound();
    return this.list(ctx, ctx.patientId);
  }

  async forPatient(ctx: AuthContext, patientId: string, requestId?: string) {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    return this.list(ctx, patientId);
  }

  /** 담당 치료사가 확인 요청을 확인 처리 */
  async acknowledge(ctx: AuthContext, checkInId: string, requestId?: string): Promise<PatientCheckInView> {
    const ref = await this.prisma.patientCheckIn.findFirst({ where: { id: checkInId, organizationId: ctx.organizationId }, select: { patientId: true } });
    if (!ref) throw AuthErrors.notFound();
    const row = await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, ref.patientId, 'WRITE_CLINICAL');
      await tx.patientCheckIn.updateMany({ where: { id: checkInId, acknowledgedAt: null }, data: { acknowledgedAt: this.clock.now(), acknowledgedByTherapistId: ctx.therapistId } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'UPDATE', resourceType: 'PatientCheckIn', resourceId: checkInId, metadata: { change: 'ACKNOWLEDGED' } });
      return tx.patientCheckIn.findUniqueOrThrow({ where: { id: checkInId }, select: SELECT });
    });
    return this.view(row);
  }

  private view(r: Prisma.PatientCheckInGetPayload<{ select: typeof SELECT }>): PatientCheckInView {
    return {
      id: r.id,
      kind: 'PATIENT_SELF_REPORT',
      exerciseSessionId: r.exerciseSessionId,
      discomfortScore: r.discomfortScore,
      perceivedDifficulty: r.perceivedDifficulty,
      conditionNote: r.conditionNote,
      requestsTherapistReview: r.requestsTherapistReview,
      acknowledgedAt: r.acknowledgedAt?.toISOString() ?? null,
      recordedAt: r.recordedAt.toISOString(),
    };
  }
}
