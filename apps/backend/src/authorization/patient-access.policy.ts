import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * 환자 데이터에 대한 행위.
 *  - VIEW / VIEW_ANALYSIS: STEP 05 행위(환자 본인·담당 치료사)
 *  - VIEW_OWN_RECORDS / WRITE_OWN_RECORDS: 환자 본인 전용(운동 수행·자기보고·공개 피드백)
 *  - VIEW_CLINICAL / WRITE_CLINICAL (= MANAGE, MANAGE_REHAB_PLAN, MANAGE_TREATMENT_NOTE): 담당 치료사 전용
 *  - VIEW_OPERATIONAL / MANAGE_OPERATIONAL: 같은 기관 ADMIN 전용(최소 운영 정보·배정·상태) — 임상 데이터 없음
 */
export type PatientAction =
  | 'VIEW'
  | 'VIEW_ANALYSIS'
  | 'VIEW_OWN_RECORDS'
  | 'WRITE_OWN_RECORDS'
  | 'VIEW_CLINICAL'
  | 'WRITE_CLINICAL'
  | 'MANAGE'
  | 'MANAGE_REHAB_PLAN'
  | 'MANAGE_TREATMENT_NOTE'
  | 'VIEW_OPERATIONAL'
  | 'MANAGE_OPERATIONAL';

const PATIENT_SELF_ACTIONS: ReadonlySet<PatientAction> = new Set(['VIEW', 'VIEW_ANALYSIS', 'VIEW_OWN_RECORDS', 'WRITE_OWN_RECORDS']);
const THERAPIST_ACTIONS: ReadonlySet<PatientAction> = new Set([
  'VIEW',
  'VIEW_ANALYSIS',
  'VIEW_CLINICAL',
  'WRITE_CLINICAL',
  'MANAGE',
  'MANAGE_REHAB_PLAN',
  'MANAGE_TREATMENT_NOTE',
]);
const ADMIN_ACTIONS: ReadonlySet<PatientAction> = new Set(['VIEW_OPERATIONAL', 'MANAGE_OPERATIONAL']);

/** 임상 기록 작성이 허용되지 않는 환자 상태(기록은 보존, 조회는 가능) */
const CLOSED_PATIENT_STATUSES = new Set(['DISCHARGED', 'ARCHIVED']);

export interface PatientRef {
  id: string;
  organizationId: string;
  membershipId: string;
  status: 'ACTIVE' | 'ON_HOLD' | 'DISCHARGED' | 'ARCHIVED';
}

type Tx = Prisma.TransactionClient;

/**
 * 환자 데이터 접근 정책 — 환자 관련 모든 API가 이 정책을 거친다.
 *  - 공통: 환자는 현재 기관(서버 검증 Membership)에 속해야 한다. 다른 기관 ID는 존재하지 않는 것처럼 처리.
 *  - PATIENT: 자기 자신(Patient.membershipId == 현재 Membership)만.
 *  - THERAPIST: 같은 기관 + 활성 CareAssignment(담당 관계)가 있는 환자만. 같은 기관이라도 비담당이면 거부.
 *  - ADMIN: 운영 행위만. 임상 행위는 모두 거부.
 * 거부는 404(존재 여부 비공개)로 응답하고 ACCESS_DENIED 감사 로그를 남긴다.
 *
 * 경쟁 조건: 조회 시점 검사(can/resolve)와 실제 쓰기 사이에 담당 관계가 끝날 수 있다. 쓰기 작업은 같은 트랜잭션 안에서
 * lockForWrite()로 환자 행과 담당 관계 행을 FOR SHARE로 잠근 뒤 다시 검증한다. 담당 종료(UPDATE)는 이 잠금이 풀릴 때까지
 * 기다리므로 "종료 직후 이전 치료사의 쓰기"가 커밋되지 않는다.
 */
@Injectable()
export class PatientAccessPolicy {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async load(ctx: AuthContext, patientId: string): Promise<PatientRef | null> {
    return this.prisma.patient.findFirst({
      where: { id: patientId, organizationId: ctx.organizationId, deletedAt: null },
      select: { id: true, organizationId: true, membershipId: true, status: true },
    });
  }

  private async allowed(ctx: AuthContext, patient: PatientRef, action: PatientAction): Promise<boolean> {
    switch (ctx.role) {
      case 'PATIENT':
        return PATIENT_SELF_ACTIONS.has(action) && patient.membershipId === ctx.membershipId;
      case 'THERAPIST': {
        if (!ctx.therapistId || !THERAPIST_ACTIONS.has(action)) return false;
        const assignment = await this.prisma.careAssignment.findFirst({
          where: { organizationId: ctx.organizationId, patientId: patient.id, therapistId: ctx.therapistId, status: 'ACTIVE' },
          select: { id: true },
        });
        return Boolean(assignment);
      }
      case 'ADMIN':
        return ADMIN_ACTIONS.has(action);
      default:
        return false;
    }
  }

  /** 허용 여부만 판단(부수 효과 없음) */
  async can(ctx: AuthContext, patientId: string, action: PatientAction): Promise<boolean> {
    const patient = await this.load(ctx, patientId);
    return patient ? this.allowed(ctx, patient, action) : false;
  }

  /** 허용되면 환자 참조를 반환, 아니면 404 + 감사 로그 */
  async resolve(ctx: AuthContext, patientId: string, action: PatientAction, requestId?: string): Promise<PatientRef> {
    const patient = await this.load(ctx, patientId);
    if (patient && (await this.allowed(ctx, patient, action))) return patient;
    await this.deny(ctx, patientId, action, requestId);
    throw AuthErrors.patientNotFound();
  }

  async assert(ctx: AuthContext, patientId: string, action: PatientAction, requestId?: string): Promise<void> {
    await this.resolve(ctx, patientId, action, requestId);
  }

  /** 거부 감사 로그(best-effort). 다른 리소스(계획·세션 등)의 접근 거부에도 사용한다. */
  async deny(ctx: AuthContext, resourceId: string, action: string, requestId?: string, resourceType = 'Patient'): Promise<void> {
    await this.audit.record({
      action: 'ACCESS_DENIED',
      result: 'FAILURE',
      actorUserId: ctx.userId,
      actorMembershipId: ctx.membershipId,
      organizationId: ctx.organizationId,
      resourceType,
      resourceId: resourceId.slice(0, 64),
      requestId,
      metadata: { reason: 'PATIENT_ACCESS', action, role: ctx.role },
    });
  }

  /**
   * 트랜잭션 안에서 쓰기 권한을 다시 검증하고 관련 행을 공유 잠금한다.
   * - 환자 행 FOR SHARE: 관리자의 환자 상태 변경과 직렬화
   * - THERAPIST: 활성 담당 관계 행 FOR SHARE: 담당 종료와 직렬화
   * @param requireOpen true면 DISCHARGED/ARCHIVED 환자에게 쓰기 거부(PATIENT_INACTIVE)
   * @param requireActive true면 ACTIVE 환자만 허용(예: 운동 세션 시작, 프로그램 활성화)
   */
  async lockForWrite(
    tx: Tx,
    ctx: AuthContext,
    patientId: string,
    action: 'WRITE_CLINICAL' | 'WRITE_OWN_RECORDS' | 'MANAGE_OPERATIONAL',
    opts: { requireOpen?: boolean; requireActive?: boolean } = {},
  ): Promise<PatientRef> {
    const rows = await tx.$queryRaw<Array<{ id: string; organization_id: string; membership_id: string; status: PatientRef['status'] }>>`
      SELECT id, organization_id, membership_id, status FROM patients
      WHERE id = ${patientId}::uuid AND organization_id = ${ctx.organizationId}::uuid AND deleted_at IS NULL
      FOR SHARE`;
    const row = rows[0];
    if (!row) throw AuthErrors.patientNotFound();
    const patient: PatientRef = { id: row.id, organizationId: row.organization_id, membershipId: row.membership_id, status: row.status };

    let ok = false;
    if (action === 'WRITE_OWN_RECORDS') ok = ctx.role === 'PATIENT' && patient.membershipId === ctx.membershipId;
    else if (action === 'MANAGE_OPERATIONAL') ok = ctx.role === 'ADMIN';
    else if (ctx.role === 'THERAPIST' && ctx.therapistId) {
      const a = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM care_assignments
        WHERE organization_id = ${ctx.organizationId}::uuid AND patient_id = ${patientId}::uuid
          AND therapist_id = ${ctx.therapistId}::uuid AND status = 'ACTIVE'
        FOR SHARE`;
      ok = a.length > 0;
    }
    if (!ok) throw AuthErrors.patientNotFound();
    if (opts.requireActive && patient.status !== 'ACTIVE') throw DomainErrors.patientInactive();
    if (opts.requireOpen && CLOSED_PATIENT_STATUSES.has(patient.status)) throw DomainErrors.patientInactive();
    return patient;
  }

  canViewPatient = (ctx: AuthContext, id: string) => this.can(ctx, id, 'VIEW');
  canManagePatient = (ctx: AuthContext, id: string) => this.can(ctx, id, 'MANAGE');
  canViewAnalysis = (ctx: AuthContext, id: string) => this.can(ctx, id, 'VIEW_ANALYSIS');
  canManageRehabPlan = (ctx: AuthContext, id: string) => this.can(ctx, id, 'MANAGE_REHAB_PLAN');
  canManageTreatmentNote = (ctx: AuthContext, id: string) => this.can(ctx, id, 'MANAGE_TREATMENT_NOTE');
}
