import { Injectable, Optional } from '@nestjs/common';
import type { CareAssignmentView, TherapistOption } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { CreateCareAssignmentDto, EndCareAssignmentDto } from './dto/care-assignment.dto.js';
import { LiveBus } from '../live-analysis/live-bus.js';

const VIEW_SELECT = { id: true, patientId: true, status: true, assignedAt: true, endedAt: true, endReason: true, therapist: { select: { id: true, displayName: true } } } as const;

/**
 * 담당 치료사 배정(ADMIN 전용).
 * - 같은 기관·활성 계정 치료사만, 관리 상태가 DISCHARGED/ARCHIVED가 아닌 환자만, 환자 계정(Membership)도 활성이어야 한다.
 * - 중복 활성 배정은 부분 유니크 인덱스(care_assignments_active_pair_key)가 최종 차단 — 동시 요청도 하나만 성공.
 * - 담당자 변경(replaceAssignmentId)은 종료 + 신규 배정을 하나의 트랜잭션으로 처리.
 * - 종료 UPDATE는 치료사 쓰기 트랜잭션의 FOR SHARE 잠금이 끝날 때까지 기다리고, 커밋 직후부터 이전 치료사의 접근이 차단된다.
 * - 과거 배정은 ENDED로 보존(삭제 없음).
 */
@Injectable()
export class CareAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    @Optional() private readonly liveBus?: LiveBus,
  ) {}

  async history(ctx: AuthContext, patientId: string, requestId?: string): Promise<CareAssignmentView[]> {
    await this.policy.assert(ctx, patientId, ctx.role === 'ADMIN' ? 'VIEW_OPERATIONAL' : 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.careAssignment.findMany({ where: { organizationId: ctx.organizationId, patientId }, orderBy: [{ assignedAt: 'desc' }], select: VIEW_SELECT });
    return rows.map((r) => this.view(r));
  }

  async therapistOptions(ctx: AuthContext): Promise<TherapistOption[]> {
    const rows = await this.prisma.therapist.findMany({
      where: { organizationId: ctx.organizationId, deletedAt: null },
      orderBy: { displayName: 'asc' },
      select: { id: true, displayName: true, therapistCode: true, membership: { select: { status: true } }, _count: { select: { careAssignments: { where: { status: 'ACTIVE' } } } } },
    });
    return rows.map((t) => ({ therapistId: t.id, displayName: t.displayName, therapistCode: t.therapistCode, accountStatus: t.membership.status, activePatientCount: t._count.careAssignments }));
  }

  async assign(ctx: AuthContext, patientId: string, dto: CreateCareAssignmentDto, requestId?: string): Promise<CareAssignmentView> {
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const patient = await this.policy.lockForWrite(tx, ctx, patientId, 'MANAGE_OPERATIONAL', { requireOpen: true });
        const patientMember = await tx.membership.findUniqueOrThrow({ where: { id: patient.membershipId }, select: { status: true, user: { select: { status: true } } } });
        if (patientMember.status !== 'ACTIVE' || patientMember.user.status !== 'ACTIVE') {
          throw DomainErrors.assignmentInvalid('환자 계정이 활성 상태가 아닙니다.', [{ field: 'patientId', reason: 'accountInactive' }]);
        }
        const therapist = await tx.therapist.findFirst({
          where: { id: dto.therapistId, organizationId: ctx.organizationId, deletedAt: null },
          select: { id: true, membershipId: true, membership: { select: { status: true, user: { select: { status: true } } } } },
        });
        if (!therapist) throw DomainErrors.assignmentInvalid('같은 기관의 치료사만 배정할 수 있습니다.', [{ field: 'therapistId', reason: 'notInOrganization' }]);
        // 치료사 Membership 비활성화와 직렬화
        await tx.$queryRaw`SELECT id FROM memberships WHERE id = ${therapist.membershipId}::uuid FOR SHARE`;
        if (therapist.membership.status !== 'ACTIVE' || therapist.membership.user.status !== 'ACTIVE') {
          throw DomainErrors.assignmentInvalid('활성 상태의 치료사만 배정할 수 있습니다.', [{ field: 'therapistId', reason: 'inactive' }]);
        }
        const now = this.clock.now();
        if (dto.replaceAssignmentId) {
          const ended = await tx.careAssignment.updateMany({
            where: { id: dto.replaceAssignmentId, organizationId: ctx.organizationId, patientId, status: 'ACTIVE' },
            data: { status: 'ENDED', endedAt: now, endedByMembershipId: ctx.membershipId, endReason: 'REASSIGNED' },
          });
          if (ended.count !== 1) throw DomainErrors.assignmentInvalid('변경할 기존 담당 관계가 활성 상태가 아닙니다.', [{ field: 'replaceAssignmentId', reason: 'notActive' }]);
          await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'CARE_ASSIGNMENT_ENDED', resourceType: 'CareAssignment', resourceId: dto.replaceAssignmentId, metadata: { patientId, reason: 'REASSIGNED' } });
        }
        const created = await tx.careAssignment.create({
          data: { organizationId: ctx.organizationId, patientId, therapistId: therapist.id, status: 'ACTIVE', assignedAt: now, assignedByMembershipId: ctx.membershipId },
          select: { id: true },
        });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'CARE_ASSIGNMENT_CREATED', resourceType: 'CareAssignment', resourceId: created.id, metadata: { patientId, therapistId: therapist.id, replaced: Boolean(dto.replaceAssignmentId) } });
        return created.id;
      });
      if (dto.replaceAssignmentId) this.liveBus?.publish({ kind: 'PATIENT_ACCESS_CHANGED', organizationId: ctx.organizationId, patientId, reason: 'ASSIGNMENT_CHANGED' });
      return this.view(await this.prisma.careAssignment.findUniqueOrThrow({ where: { id }, select: VIEW_SELECT }));
    } catch (e) {
      if (isUniqueViolation(e, 'care_assignments_active_pair_key') || isUniqueViolation(e)) throw DomainErrors.assignmentExists();
      throw e;
    }
  }

  async end(ctx: AuthContext, patientId: string, assignmentId: string, dto: EndCareAssignmentDto, requestId?: string): Promise<CareAssignmentView> {
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, patientId, 'MANAGE_OPERATIONAL');
      const row = await tx.careAssignment.findFirst({ where: { id: assignmentId, organizationId: ctx.organizationId, patientId }, select: { status: true } });
      if (!row) throw AuthErrors.notFound();
      if (row.status !== 'ACTIVE') throw DomainErrors.invalidState('이미 종료된 담당 관계입니다.');
      const r = await tx.careAssignment.updateMany({
        where: { id: assignmentId, status: 'ACTIVE' },
        data: { status: 'ENDED', endedAt: this.clock.now(), endedByMembershipId: ctx.membershipId, endReason: dto.reasonCode ?? 'ADMIN_ENDED' },
      });
      if (r.count !== 1) throw DomainErrors.conflict();
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'CARE_ASSIGNMENT_ENDED', resourceType: 'CareAssignment', resourceId: assignmentId, metadata: { patientId, reason: dto.reasonCode ?? 'ADMIN_ENDED' } });
    });
    this.liveBus?.publish({ kind: 'PATIENT_ACCESS_CHANGED', organizationId: ctx.organizationId, patientId, reason: 'ASSIGNMENT_CHANGED' });
    return this.view(await this.prisma.careAssignment.findUniqueOrThrow({ where: { id: assignmentId }, select: VIEW_SELECT }));
  }

  private view(r: { id: string; patientId: string; status: 'ACTIVE' | 'ENDED'; assignedAt: Date; endedAt: Date | null; endReason: string | null; therapist: { id: string; displayName: string } }): CareAssignmentView {
    return { id: r.id, patientId: r.patientId, therapist: r.therapist, status: r.status, assignedAt: r.assignedAt.toISOString(), endedAt: r.endedAt?.toISOString() ?? null, endReason: r.endReason };
  }
}
