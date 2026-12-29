import { Injectable } from '@nestjs/common';
import type { ClinicalAssessmentView } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { fromDbDate, toDbDate } from '../common/time/dates.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { CreateClinicalAssessmentDto, UpdateClinicalAssessmentDto } from './dto/clinical-assessment.dto.js';

const SELECT = {
  id: true,
  patientId: true,
  therapistId: true,
  assessmentType: true,
  status: true,
  assessedAt: true,
  patientReportedComplaint: true,
  observedMovement: true,
  functionalGoal: true,
  therapistNote: true,
  visibility: true,
  version: true,
  supersedesId: true,
  finalizedAt: true,
  revision: true,
  updatedAt: true,
  therapist: { select: { id: true, displayName: true } },
} satisfies Prisma.ClinicalAssessmentSelect;
type Row = Prisma.ClinicalAssessmentGetPayload<{ select: typeof SELECT }>;

/**
 * 치료사 평가 기록(초기·경과·최종). AI 측정 기록(/patients/:id/assessments)과 분리된다.
 * - 작성·수정·완료: 담당 치료사. DRAFT는 작성자만 수정·완료(책임 소재 명확화).
 * - 완료(FINALIZED) 기록은 덮어쓰지 않는다: revise → 새 DRAFT(version+1, supersedesId) → 완료 시 원본 SUPERSEDED(같은 트랜잭션).
 * - 환자: 본인 기록 중 PATIENT_VISIBLE·FINALIZED만, 내부 메모(therapistNote) 필드는 응답에서 제거.
 * - 자동 진단·판독·의학적 판정 기능 없음.
 */
@Injectable()
export class ClinicalAssessmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  async list(ctx: AuthContext, patientId: string, requestId?: string): Promise<ClinicalAssessmentView[]> {
    const isPatient = ctx.role === 'PATIENT';
    await this.policy.assert(ctx, patientId, isPatient ? 'VIEW_OWN_RECORDS' : 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.clinicalAssessment.findMany({
      where: { organizationId: ctx.organizationId, patientId, ...(isPatient ? { status: 'FINALIZED', visibility: 'PATIENT_VISIBLE' } : {}) },
      orderBy: [{ assessedAt: 'desc' }, { version: 'desc' }],
      take: 100,
      select: SELECT,
    });
    return rows.map((r) => this.view(r, !isPatient));
  }

  async get(ctx: AuthContext, id: string, requestId?: string): Promise<ClinicalAssessmentView> {
    const row = await this.prisma.clinicalAssessment.findFirst({ where: { id, organizationId: ctx.organizationId }, select: SELECT });
    const isPatient = ctx.role === 'PATIENT';
    const visible = row && (!isPatient || (row.status === 'FINALIZED' && row.visibility === 'PATIENT_VISIBLE'));
    if (!row || !visible || !(await this.policy.can(ctx, row.patientId, isPatient ? 'VIEW_OWN_RECORDS' : 'VIEW_CLINICAL'))) {
      await this.policy.deny(ctx, id, 'VIEW_CLINICAL_ASSESSMENT', requestId, 'ClinicalAssessment');
      throw AuthErrors.notFound();
    }
    return this.view(row, !isPatient);
  }

  async create(ctx: AuthContext, patientId: string, dto: CreateClinicalAssessmentDto, requestId?: string): Promise<ClinicalAssessmentView> {
    const id = await this.guard(ctx, patientId, requestId, () =>
      this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_CLINICAL', { requireOpen: true });
        const row = await tx.clinicalAssessment.create({
          data: {
            organizationId: ctx.organizationId,
            patientId,
            therapistId: ctx.therapistId!,
            assessmentType: dto.assessmentType,
            assessedAt: toDbDate(dto.assessedAt),
            patientReportedComplaint: dto.patientReportedComplaint ?? null,
            observedMovement: dto.observedMovement ?? null,
            functionalGoal: dto.functionalGoal ?? null,
            therapistNote: dto.therapistNote ?? null,
            visibility: dto.visibility ?? 'INTERNAL',
          },
          select: { id: true },
        });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'ASSESSMENT_CREATED', resourceType: 'ClinicalAssessment', resourceId: row.id, metadata: { patientId, type: dto.assessmentType } });
        return row.id;
      }),
    );
    return this.get(ctx, id);
  }

  async update(ctx: AuthContext, id: string, dto: UpdateClinicalAssessmentDto, requestId?: string): Promise<ClinicalAssessmentView> {
    await this.withDraft(ctx, id, dto.revision, requestId, async (tx) => {
      // 허용 필드만 골라 갱신(요청 객체를 그대로 전달하지 않음)
      const data: Prisma.ClinicalAssessmentUpdateManyMutationInput = { revision: { increment: 1 } };
      if (dto.assessmentType !== undefined) data.assessmentType = dto.assessmentType;
      if (dto.assessedAt !== undefined) data.assessedAt = toDbDate(dto.assessedAt);
      if (dto.patientReportedComplaint !== undefined) data.patientReportedComplaint = dto.patientReportedComplaint;
      if (dto.observedMovement !== undefined) data.observedMovement = dto.observedMovement;
      if (dto.functionalGoal !== undefined) data.functionalGoal = dto.functionalGoal;
      if (dto.therapistNote !== undefined) data.therapistNote = dto.therapistNote;
      if (dto.visibility !== undefined) data.visibility = dto.visibility;
      const r = await tx.clinicalAssessment.updateMany({ where: { id, revision: dto.revision, status: 'DRAFT' }, data });
      if (r.count !== 1) throw DomainErrors.conflict();
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'ASSESSMENT_UPDATED', resourceType: 'ClinicalAssessment', resourceId: id, metadata: { fields: Object.keys(data).filter((k) => k !== 'revision').length } });
    });
    return this.get(ctx, id);
  }

  async finalize(ctx: AuthContext, id: string, revision: number, requestId?: string): Promise<ClinicalAssessmentView> {
    await this.withDraft(ctx, id, revision, requestId, async (tx, row) => {
      if (!row.observedMovement && !row.patientReportedComplaint && !row.functionalGoal) {
        throw DomainErrors.validation('observedMovement', 'emptyAssessment', '평가 내용을 하나 이상 입력해야 완료할 수 있습니다.');
      }
      const now = this.clock.now();
      if (row.supersedesId) {
        const prev = await tx.clinicalAssessment.updateMany({ where: { id: row.supersedesId, status: 'FINALIZED' }, data: { status: 'SUPERSEDED' } });
        if (prev.count !== 1) throw DomainErrors.conflict('원본 평가가 이미 다른 수정본으로 대체되었습니다.');
      }
      const r = await tx.clinicalAssessment.updateMany({ where: { id, revision, status: 'DRAFT' }, data: { status: 'FINALIZED', finalizedAt: now, revision: { increment: 1 } } });
      if (r.count !== 1) throw DomainErrors.conflict();
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'ASSESSMENT_FINALIZED', resourceType: 'ClinicalAssessment', resourceId: id, metadata: { version: row.version, supersedes: row.supersedesId } });
    });
    return this.get(ctx, id);
  }

  /** 완료된 평가의 수정본(DRAFT) 생성 — 원본은 그대로 남는다. 한 원본에 수정본은 하나만(부분 유니크). */
  async revise(ctx: AuthContext, id: string, requestId?: string): Promise<ClinicalAssessmentView> {
    const src = await this.prisma.clinicalAssessment.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { patientId: true } });
    if (!src) throw AuthErrors.notFound();
    try {
      const newId = await this.guard(ctx, src.patientId, requestId, () =>
        this.prisma.$transaction(async (tx) => {
          await this.policy.lockForWrite(tx, ctx, src.patientId, 'WRITE_CLINICAL', { requireOpen: true });
          const orig = await tx.clinicalAssessment.findUniqueOrThrow({ where: { id } });
          if (orig.status !== 'FINALIZED') throw DomainErrors.invalidState('완료된 평가만 수정본을 만들 수 있습니다.');
          const row = await tx.clinicalAssessment.create({
            data: {
              organizationId: orig.organizationId,
              patientId: orig.patientId,
              therapistId: ctx.therapistId!,
              assessmentType: orig.assessmentType,
              assessedAt: orig.assessedAt,
              patientReportedComplaint: orig.patientReportedComplaint,
              observedMovement: orig.observedMovement,
              functionalGoal: orig.functionalGoal,
              therapistNote: orig.therapistNote,
              visibility: orig.visibility,
              version: orig.version + 1,
              supersedesId: orig.id,
            },
            select: { id: true },
          });
          await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'ASSESSMENT_CREATED', resourceType: 'ClinicalAssessment', resourceId: row.id, metadata: { revisionOf: orig.id, version: orig.version + 1 } });
          return row.id;
        }),
      );
      return this.get(ctx, newId);
    } catch (e) {
      if (isUniqueViolation(e)) throw DomainErrors.conflict('이미 이 평가의 수정본이 있습니다. 기존 수정본을 이어서 작성하세요.');
      throw e;
    }
  }

  private async withDraft(ctx: AuthContext, id: string, revision: number, requestId: string | undefined, fn: (tx: Prisma.TransactionClient, row: Prisma.ClinicalAssessmentGetPayload<object>) => Promise<void>) {
    const ref = await this.prisma.clinicalAssessment.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { patientId: true } });
    if (!ref) throw AuthErrors.notFound();
    await this.guard(ctx, ref.patientId, requestId, () =>
      this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, ref.patientId, 'WRITE_CLINICAL', { requireOpen: true });
        await tx.$queryRaw`SELECT id FROM clinical_assessments WHERE id = ${id}::uuid FOR UPDATE`;
        const row = await tx.clinicalAssessment.findUniqueOrThrow({ where: { id } });
        if (row.status !== 'DRAFT') throw DomainErrors.invalidState('완료된 평가는 수정할 수 없습니다. 수정본을 만들어 주세요.');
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
      if (e instanceof AppException && e.code === 'RESOURCE_NOT_FOUND') await this.policy.deny(ctx, patientId, 'WRITE_CLINICAL_ASSESSMENT', requestId);
      throw e;
    }
  }

  private view(r: Row, includeInternal: boolean): ClinicalAssessmentView {
    const v: ClinicalAssessmentView = {
      id: r.id,
      patientId: r.patientId,
      therapist: r.therapist,
      assessmentType: r.assessmentType,
      status: r.status,
      assessedAt: fromDbDate(r.assessedAt),
      patientReportedComplaint: r.patientReportedComplaint,
      observedMovement: r.observedMovement,
      functionalGoal: r.functionalGoal,
      visibility: r.visibility,
      version: r.version,
      supersedesId: r.supersedesId,
      finalizedAt: r.finalizedAt?.toISOString() ?? null,
      revision: r.revision,
      updatedAt: r.updatedAt.toISOString(),
    };
    if (includeInternal) v.therapistNote = r.therapistNote;
    return v;
  }
}
