import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  Paginated,
  PatientClinicalDetail,
  PatientListEntry,
  PatientOperationalDetail,
  PatientOperationalEntry,
  PatientSelfDetail,
  PendingPatientInvitation,
  RegisterPatientResponse,
  TherapistRef,
} from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { generateOpaqueToken, sha256Hex } from '../auth/services/token.service.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { fromDbDate } from '../common/time/dates.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ListPatientsQuery, RegisterPatientDto, UpdatePatientDto, UpdatePatientStatusDto } from './dto/patient.dto.js';

const OPEN_PLAN = { in: ['ACTIVE', 'PAUSED'] as Array<'ACTIVE' | 'PAUSED'> };

/**
 * 환자 CRM. 모든 조회는 ctx.organizationId 범위 안에서만 수행한다(정책 통과 후에도 이중 제한).
 * - THERAPIST: 활성 담당 관계가 있는 환자만(목록·검색·통계 모두)
 * - ADMIN: 운영 최소 정보(코드·표시 이름·상태·계정 상태·담당자)만 — 평가·프로그램·활동 정보 없음
 * - PATIENT: 본인만
 * 환자 비활성화(DISCHARGED/ARCHIVED)는 상태 변경이며 기록을 삭제하지 않는다.
 */
@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly config: AppConfigService,
  ) {}

  // ── 목록 ──────────────────────────────────────────────────────────────────

  private listWhere(ctx: AuthContext, q: ListPatientsQuery, therapistScope: boolean): Prisma.PatientWhereInput {
    return {
      organizationId: ctx.organizationId,
      deletedAt: null,
      ...(therapistScope ? { careAssignments: { some: { therapistId: ctx.therapistId!, status: 'ACTIVE' } } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(therapistScope && q.planStatus === 'ACTIVE' ? { rehabPlans: { some: { status: OPEN_PLAN } } } : {}),
      ...(therapistScope && q.planStatus === 'NONE' ? { rehabPlans: { none: { status: OPEN_PLAN } } } : {}),
      ...(q.search
        ? { OR: [{ displayName: { contains: q.search, mode: 'insensitive' } }, { patientCode: { contains: q.search, mode: 'insensitive' } }] }
        : {}),
    };
  }

  private orderBy(q: ListPatientsQuery): Prisma.PatientOrderByWithRelationInput[] {
    const dir = q.sortOrder ?? (q.sortBy && q.sortBy !== 'registeredAt' ? 'asc' : 'desc');
    return [{ [q.sortBy ?? 'registeredAt']: dir }, { id: 'asc' }];
  }

  /** 치료사: 담당 환자 목록. 페이지의 환자 ID로 활동·프로그램 집계를 묶어 조회(환자 수와 무관하게 고정 쿼리 수). */
  async listForTherapist(ctx: AuthContext, q: ListPatientsQuery): Promise<Paginated<PatientListEntry>> {
    if (!ctx.therapistId) throw AuthErrors.forbidden();
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const where = this.listWhere(ctx, q, true);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.patient.count({ where }),
      this.prisma.patient.findMany({
        where,
        orderBy: this.orderBy(q),
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          patientCode: true,
          displayName: true,
          status: true,
          registeredAt: true,
          careAssignments: { where: { status: 'ACTIVE' }, orderBy: { assignedAt: 'asc' }, select: { therapist: { select: { id: true, displayName: true } } } },
        },
      }),
    ]);
    const ids = rows.map((r) => r.id);
    const [plans, sessions, checkIns] = ids.length
      ? await Promise.all([
          this.prisma.rehabPlan.groupBy({ by: ['patientId'], where: { organizationId: ctx.organizationId, patientId: { in: ids }, status: OPEN_PLAN }, _count: { _all: true } }),
          this.prisma.exerciseSession.groupBy({ by: ['patientId'], where: { organizationId: ctx.organizationId, patientId: { in: ids } }, _max: { startedAt: true } }),
          this.prisma.patientCheckIn.groupBy({ by: ['patientId'], where: { organizationId: ctx.organizationId, patientId: { in: ids } }, _max: { recordedAt: true } }),
        ])
      : [[], [], []];
    const planCount = new Map(plans.map((p) => [p.patientId, p._count._all]));
    const lastSession = new Map(sessions.map((s) => [s.patientId, s._max.startedAt]));
    const lastCheckIn = new Map(checkIns.map((c) => [c.patientId, c._max.recordedAt]));
    return {
      items: rows.map((r) => {
        const a = lastSession.get(r.id) ?? null;
        const b = lastCheckIn.get(r.id) ?? null;
        const last = a && b ? (a > b ? a : b) : (a ?? b);
        return {
          patientId: r.id,
          patientCode: r.patientCode,
          displayName: r.displayName,
          status: r.status,
          registeredAt: r.registeredAt.toISOString(),
          assignedTherapists: r.careAssignments.map((c) => c.therapist),
          activePlanCount: planCount.get(r.id) ?? 0,
          lastActivityAt: last?.toISOString() ?? null,
        };
      }),
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  /** 관리자: 기관 환자 운영 목록(임상 정보 없음) */
  async listForAdmin(ctx: AuthContext, q: ListPatientsQuery): Promise<Paginated<PatientOperationalEntry>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const where = this.listWhere(ctx, q, false);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.patient.count({ where }),
      this.prisma.patient.findMany({
        where,
        orderBy: this.orderBy(q),
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          patientCode: true,
          displayName: true,
          status: true,
          registeredAt: true,
          membership: { select: { status: true } },
          careAssignments: { where: { status: 'ACTIVE' }, orderBy: { assignedAt: 'asc' }, select: { therapist: { select: { id: true, displayName: true } } } },
        },
      }),
    ]);
    return {
      items: rows.map((r) => ({
        patientId: r.id,
        patientCode: r.patientCode,
        displayName: r.displayName,
        status: r.status,
        accountStatus: r.membership.status,
        registeredAt: r.registeredAt.toISOString(),
        assignedTherapists: r.careAssignments.map((c) => c.therapist),
      })),
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ── 상세 ──────────────────────────────────────────────────────────────────

  private async base(ctx: AuthContext, patientId: string) {
    const p = await this.prisma.patient.findFirst({
      where: { id: patientId, organizationId: ctx.organizationId, deletedAt: null },
      select: {
        id: true,
        organizationId: true,
        patientCode: true,
        displayName: true,
        birthYear: true,
        status: true,
        registeredAt: true,
        membership: { select: { status: true } },
        careAssignments: { where: { status: 'ACTIVE' }, orderBy: { assignedAt: 'asc' }, select: { therapist: { select: { id: true, displayName: true } } } },
      },
    });
    if (!p) throw AuthErrors.notFound();
    const therapists: TherapistRef[] = p.careAssignments.map((a) => a.therapist);
    return {
      raw: p,
      base: {
        id: p.id,
        patientId: p.id,
        organizationId: p.organizationId,
        patientCode: p.patientCode,
        displayName: p.displayName,
        birthYear: p.birthYear,
        status: p.status,
        registeredAt: p.registeredAt.toISOString(),
        assignedTherapists: therapists,
        therapists,
      },
    };
  }

  async selfDetail(ctx: AuthContext, patientId: string): Promise<PatientSelfDetail> {
    const { base } = await this.base(ctx, patientId);
    return { ...base, view: 'SELF' };
  }

  async clinicalDetail(ctx: AuthContext, patientId: string): Promise<PatientClinicalDetail> {
    const { base } = await this.base(ctx, patientId);
    const since7d = new Date(this.clock.now().getTime() - 7 * 86_400_000);
    const [assessments, latestFinal, drafts, goals, activePlan, lastSession, lastCheckIn, completed7d, openReviews] = await Promise.all([
      this.prisma.clinicalAssessment.count({ where: { organizationId: ctx.organizationId, patientId, status: { not: 'SUPERSEDED' } } }),
      this.prisma.clinicalAssessment.findFirst({ where: { organizationId: ctx.organizationId, patientId, status: 'FINALIZED' }, orderBy: { finalizedAt: 'desc' }, select: { finalizedAt: true } }),
      this.prisma.clinicalAssessment.count({ where: { organizationId: ctx.organizationId, patientId, status: 'DRAFT' } }),
      this.prisma.rehabGoal.groupBy({ by: ['status'], where: { organizationId: ctx.organizationId, patientId }, _count: { _all: true } }),
      this.prisma.rehabPlan.findFirst({
        where: { organizationId: ctx.organizationId, patientId, status: OPEN_PLAN },
        orderBy: { activatedAt: 'desc' },
        select: { id: true, title: true, status: true, version: true, startDate: true, endDate: true },
      }),
      this.prisma.exerciseSession.findFirst({ where: { organizationId: ctx.organizationId, patientId }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } }),
      this.prisma.patientCheckIn.findFirst({ where: { organizationId: ctx.organizationId, patientId }, orderBy: { recordedAt: 'desc' }, select: { recordedAt: true } }),
      this.prisma.exerciseSession.count({ where: { organizationId: ctx.organizationId, patientId, status: 'COMPLETED', endedAt: { gte: since7d } } }),
      this.prisma.patientCheckIn.count({ where: { organizationId: ctx.organizationId, patientId, requestsTherapistReview: true, acknowledgedAt: null } }),
    ]);
    const goalCount = (s: string) => goals.find((g) => g.status === s)?._count._all ?? 0;
    const a = lastSession?.startedAt ?? null;
    const b = lastCheckIn?.recordedAt ?? null;
    const last = a && b ? (a > b ? a : b) : (a ?? b);
    return {
      ...base,
      view: 'CLINICAL',
      assessmentSummary: { total: assessments, latestFinalizedAt: latestFinal?.finalizedAt?.toISOString() ?? null, draftCount: drafts },
      goals: { total: goals.reduce((n, g) => n + g._count._all, 0), inProgress: goalCount('IN_PROGRESS'), achieved: goalCount('ACHIEVED') },
      activePlan: activePlan
        ? {
            id: activePlan.id,
            title: activePlan.title,
            status: activePlan.status,
            version: activePlan.version,
            startDate: activePlan.startDate ? fromDbDate(activePlan.startDate) : null,
            endDate: activePlan.endDate ? fromDbDate(activePlan.endDate) : null,
          }
        : null,
      activity: { lastActivityAt: last?.toISOString() ?? null, completedSessions7d: completed7d, openReviewRequests: openReviews },
    };
  }

  async operationalDetail(ctx: AuthContext, patientId: string): Promise<PatientOperationalDetail> {
    const { base, raw } = await this.base(ctx, patientId);
    const history = await this.prisma.careAssignment.count({ where: { organizationId: ctx.organizationId, patientId } });
    return { ...base, view: 'OPERATIONAL', accountStatus: raw.membership.status, assignmentHistoryCount: history };
  }

  /** STEP 05 측정(AI) 기록 메타데이터 목록 — 측정값 상세·해석은 포함하지 않는다. */
  async measurements(ctx: AuthContext, patientId: string) {
    const rows = await this.prisma.assessment.findMany({
      where: { organizationId: ctx.organizationId, patientId },
      orderBy: { capturedAt: 'desc' },
      take: 50,
      select: { id: true, assessmentType: true, captureDirection: true, status: true, capturedAt: true, qualityScore: true },
    });
    return rows.map((r) => ({ ...r, capturedAt: r.capturedAt.toISOString(), qualityScore: r.qualityScore === null ? null : Number(r.qualityScore) }));
  }

  /** STEP 05 호환: 담당 환자 간단 목록 */
  async assignedTo(ctx: AuthContext) {
    if (!ctx.therapistId) return [];
    const rows = await this.prisma.careAssignment.findMany({
      where: { organizationId: ctx.organizationId, therapistId: ctx.therapistId, status: 'ACTIVE', patient: { deletedAt: null } },
      orderBy: { assignedAt: 'asc' },
      select: { assignedAt: true, patient: { select: { id: true, patientCode: true, displayName: true, birthYear: true, status: true } } },
    });
    return rows.map((r) => ({ ...r.patient, assignedAt: r.assignedAt.toISOString() }));
  }

  // ── 등록(초대) ────────────────────────────────────────────────────────────

  /**
   * 기관 ADMIN의 환자 등록: 일회성 환자 초대를 만든다(환자 코드·표시 이름 예약).
   * 입력 이메일만으로 기존 계정을 기관에 연결하지 않는다 — 수락은 초대 링크 보유자가
   * 새 계정을 만들거나, 기존 계정이면 그 계정으로 로그인한 상태에서만 가능(InvitationService.accept).
   * 공개 가입 기관(demo-personal)의 기존 소속은 이동·삭제하지 않고, 수락하면 이 기관 Membership이 추가된다.
   */
  async register(ctx: AuthContext, dto: RegisterPatientDto, requestId?: string): Promise<RegisterPatientResponse> {
    const now = this.clock.now();
    const token = generateOpaqueToken();
    try {
      const inv = await this.prisma.$transaction(async (tx) => {
        const member = await tx.membership.findFirst({ where: { organizationId: ctx.organizationId, user: { email: dto.email } }, select: { id: true } });
        if (member) throw new AppException('VALIDATION_ERROR', '이미 이 기관에 소속된 사용자입니다.', HttpStatus.CONFLICT, [{ field: 'email', reason: 'alreadyMember' }]);
        const codeUsed = await tx.patient.findFirst({ where: { organizationId: ctx.organizationId, patientCode: dto.patientCode }, select: { id: true } });
        if (codeUsed) throw DomainErrors.patientCodeTaken();
        // 같은 이메일의 이전 대기 초대, 같은 코드의 만료된 초대는 폐기(가장 최근 초대만 유효)
        await tx.therapistInvitation.updateMany({
          where: {
            organizationId: ctx.organizationId,
            acceptedAt: null,
            revokedAt: null,
            OR: [{ email: dto.email }, { patientCode: dto.patientCode, expiresAt: { lte: now } }],
          },
          data: { revokedAt: now },
        });
        const created = await tx.therapistInvitation.create({
          data: {
            organizationId: ctx.organizationId,
            email: dto.email,
            role: 'PATIENT',
            patientCode: dto.patientCode,
            patientDisplayName: dto.displayName,
            patientBirthYear: dto.birthYear ?? null,
            tokenHash: sha256Hex(token),
            invitedByUserId: ctx.userId,
            expiresAt: new Date(now.getTime() + this.config.invitationTtlMs),
          },
        });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'INVITATION_CREATED', resourceType: 'TherapistInvitation', resourceId: created.id, metadata: { role: 'PATIENT' } });
        return created;
      });
      return {
        invitationId: inv.id,
        email: inv.email,
        patientCode: inv.patientCode!,
        expiresAt: inv.expiresAt.toISOString(),
        ...(this.config.exposeDevInvitationToken ? { devInvitationToken: token } : {}),
      };
    } catch (e) {
      if (isUniqueViolation(e)) throw DomainErrors.patientCodeTaken();
      throw e;
    }
  }

  async pendingInvitations(ctx: AuthContext): Promise<PendingPatientInvitation[]> {
    const now = this.clock.now();
    const rows = await this.prisma.therapistInvitation.findMany({
      where: { organizationId: ctx.organizationId, role: 'PATIENT', acceptedAt: null, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, email: true, patientCode: true, patientDisplayName: true, expiresAt: true },
    });
    return rows.map((r) => ({
      invitationId: r.id,
      email: r.email,
      patientCode: r.patientCode!,
      displayName: r.patientDisplayName!,
      expiresAt: r.expiresAt.toISOString(),
      status: r.expiresAt <= now ? 'EXPIRED' : 'PENDING',
    }));
  }

  async revokeInvitation(ctx: AuthContext, invitationId: string, requestId?: string) {
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.therapistInvitation.updateMany({
        where: { id: invitationId, organizationId: ctx.organizationId, role: 'PATIENT', acceptedAt: null, revokedAt: null },
        data: { revokedAt: this.clock.now() },
      });
      if (r.count !== 1) throw AuthErrors.notFound();
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'UPDATE', resourceType: 'TherapistInvitation', resourceId: invitationId, metadata: { change: 'REVOKED', role: 'PATIENT' } });
    });
    return { invitationId, revoked: true };
  }

  // ── 수정 · 상태 ───────────────────────────────────────────────────────────

  async update(ctx: AuthContext, patientId: string, dto: UpdatePatientDto, requestId?: string): Promise<PatientOperationalDetail> {
    // 클라이언트 객체를 그대로 넘기지 않고 허용 필드만 골라 갱신한다
    const data: Prisma.PatientUpdateInput = {};
    if (dto.displayName !== undefined) data.displayName = dto.displayName;
    if (dto.patientCode !== undefined) data.patientCode = dto.patientCode;
    if (dto.birthYear !== undefined) data.birthYear = dto.birthYear;
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, 'MANAGE_OPERATIONAL');
        if (dto.patientCode) {
          const pending = await tx.therapistInvitation.findFirst({
            where: { organizationId: ctx.organizationId, patientCode: dto.patientCode, acceptedAt: null, revokedAt: null, expiresAt: { gt: this.clock.now() } },
            select: { id: true },
          });
          if (pending) throw DomainErrors.patientCodeTaken();
        }
        await tx.patient.update({ where: { id: patientId }, data });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'PATIENT_UPDATED', resourceType: 'Patient', resourceId: patientId, metadata: { fields: Object.keys(data).join(',') } });
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw DomainErrors.patientCodeTaken();
      throw e;
    }
    return this.operationalDetail(ctx, patientId);
  }

  /**
   * 환자 관리 상태 변경(ADMIN).
   * - DISCHARGED/ARCHIVED: 진행 중(ACTIVE/PAUSED) 프로그램이 있으면 거부 — 의료적 프로그램 종료는 담당 치료사가 한다.
   * - ARCHIVED: 활성 담당 관계를 같은 트랜잭션에서 종료(PATIENT_ARCHIVED) → 이후 치료사 임상 접근 차단.
   * - 환자 행 FOR UPDATE: 진행 중인 치료사 쓰기(FOR SHARE)와 직렬화. 기록은 삭제하지 않는다.
   */
  async setStatus(ctx: AuthContext, patientId: string, dto: UpdatePatientStatusDto, requestId?: string): Promise<PatientOperationalDetail> {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT status FROM patients WHERE id = ${patientId}::uuid AND organization_id = ${ctx.organizationId}::uuid AND deleted_at IS NULL FOR UPDATE`;
      const current = rows[0];
      if (!current) throw AuthErrors.notFound();
      if (current.status === dto.status) return;
      const now = this.clock.now();
      if (dto.status === 'DISCHARGED' || dto.status === 'ARCHIVED') {
        const open = await tx.rehabPlan.count({ where: { organizationId: ctx.organizationId, patientId, status: OPEN_PLAN } });
        if (open > 0) throw DomainErrors.invalidState('진행 중인 재활 프로그램이 있습니다. 담당 치료사가 프로그램을 종료한 뒤 변경할 수 있습니다.', [{ field: 'status', reason: 'openPlanExists' }]);
      }
      let ended = 0;
      if (dto.status === 'ARCHIVED') {
        ended = (
          await tx.careAssignment.updateMany({
            where: { organizationId: ctx.organizationId, patientId, status: 'ACTIVE' },
            data: { status: 'ENDED', endedAt: now, endedByMembershipId: ctx.membershipId, endReason: 'PATIENT_ARCHIVED' },
          })
        ).count;
      }
      await tx.patient.update({
        where: { id: patientId },
        data: { status: dto.status, statusChangedAt: now, archivedAt: dto.status === 'ARCHIVED' ? now : null },
      });
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'PATIENT_STATUS_CHANGED',
        resourceType: 'Patient',
        resourceId: patientId,
        metadata: { from: current.status, to: dto.status, reasonCode: dto.reasonCode ?? null, endedAssignments: ended },
      });
    });
    return this.operationalDetail(ctx, patientId);
  }
}
