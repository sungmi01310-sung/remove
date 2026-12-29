import { Injectable } from '@nestjs/common';
import type { TimelineEvent } from '@remove/shared-types';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PrismaService } from '../database/prisma.service.js';

type Scope = 'CLINICAL' | 'SELF' | 'OPERATIONAL';

const TYPE_LABEL: Record<string, string> = {
  INITIAL: '초기 평가',
  FOLLOW_UP: '경과 평가',
  FINAL: '최종 평가',
};

/**
 * 환자 활동 타임라인 — 실제 DB 이벤트를 시간 역순으로 합친다.
 * 이벤트 종류마다 한 번씩(최대 limit건) 조회한 뒤 병합하므로 환자 기록 수와 무관하게 쿼리 수가 고정된다(N+1 없음).
 * 범위:
 *  - CLINICAL(담당 치료사): 전체(내부 메모 원문은 포함하지 않고 요약만)
 *  - SELF(환자): 본인에게 공개된 평가·목표·피드백 + 본인 활동
 *  - OPERATIONAL(관리자): 등록·담당 배정·상태 변경만(임상 이벤트 없음)
 * 요약(summary)에는 평가 내용·불편감 메모·피드백 원문을 넣지 않는다.
 */
@Injectable()
export class PatientTimelineService {
  constructor(private readonly prisma: PrismaService) {}

  async timeline(ctx: AuthContext, patientId: string, scope: Scope, opts: { before?: string; limit?: number }): Promise<{ items: TimelineEvent[]; nextBefore: string | null }> {
    const limit = opts.limit ?? 30;
    const before = opts.before ? new Date(opts.before) : undefined;
    const org = ctx.organizationId;
    const lt = (d?: Date) => (d ? { lt: d } : undefined);
    const clinical = scope === 'CLINICAL';
    const self = scope === 'SELF';
    const events: TimelineEvent[] = [];

    const patient = await this.prisma.patient.findFirst({ where: { id: patientId, organizationId: org }, select: { registeredAt: true } });
    if (patient && (!before || patient.registeredAt < before)) {
      events.push({ id: `reg-${patientId}`, type: 'PATIENT_REGISTERED', occurredAt: patient.registeredAt.toISOString(), summary: '기관에 환자로 등록됨', resourceId: patientId });
    }

    const queries: Array<Promise<void>> = [];

    queries.push(
      this.prisma.careAssignment
        .findMany({ where: { organizationId: org, patientId }, orderBy: { assignedAt: 'desc' }, take: limit, select: { id: true, assignedAt: true, endedAt: true, endReason: true, therapist: { select: { displayName: true } } } })
        .then((rows) => {
          for (const r of rows) {
            if (!before || r.assignedAt < before) events.push({ id: `ca-${r.id}`, type: 'CARE_ASSIGNED', occurredAt: r.assignedAt.toISOString(), summary: `담당 치료사 배정: ${r.therapist.displayName}`, resourceId: r.id });
            if (r.endedAt && (!before || r.endedAt < before)) events.push({ id: `ce-${r.id}`, type: 'CARE_ENDED', occurredAt: r.endedAt.toISOString(), summary: `담당 종료: ${r.therapist.displayName}`, resourceId: r.id });
          }
        }),
    );

    if (!self) {
      queries.push(
        this.prisma.auditLog
          .findMany({ where: { organizationId: org, resourceType: 'Patient', resourceId: patientId, action: 'PATIENT_STATUS_CHANGED', createdAt: lt(before) }, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, createdAt: true, metadata: true } })
          .then((rows) => {
            for (const r of rows) {
              const m = (r.metadata ?? {}) as { from?: string; to?: string };
              events.push({ id: `ps-${r.id}`, type: 'PATIENT_STATUS_CHANGED', occurredAt: r.createdAt.toISOString(), summary: `관리 상태 변경: ${m.from ?? '-'} → ${m.to ?? '-'}`, resourceId: patientId });
            }
          }),
      );
    }

    if (clinical || self) {
      queries.push(
        this.prisma.clinicalAssessment
          .findMany({
            where: { organizationId: org, patientId, status: { in: ['FINALIZED', 'SUPERSEDED'] }, finalizedAt: lt(before), ...(self ? { visibility: 'PATIENT_VISIBLE' } : {}) },
            orderBy: { finalizedAt: 'desc' },
            take: limit,
            select: { id: true, finalizedAt: true, assessmentType: true, version: true },
          })
          .then((rows) => {
            for (const r of rows) events.push({ id: `as-${r.id}`, type: 'ASSESSMENT_FINALIZED', occurredAt: r.finalizedAt!.toISOString(), summary: `${TYPE_LABEL[r.assessmentType] ?? '평가'} 기록 완료${r.version > 1 ? ` (수정본 v${r.version})` : ''}`, resourceId: r.id });
          }),
        this.prisma.rehabGoal
          .findMany({ where: { organizationId: org, patientId, createdAt: lt(before), ...(self ? { visibility: 'PATIENT_VISIBLE' } : {}) }, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, createdAt: true, title: true } })
          .then((rows) => {
            for (const r of rows) events.push({ id: `goal-${r.id}`, type: 'GOAL_CREATED', occurredAt: r.createdAt.toISOString(), summary: `재활 목표 등록: ${r.title}`, resourceId: r.id });
          }),
        this.prisma.rehabPlanVersion
          .findMany({ where: { organizationId: org, rehabPlan: { patientId }, createdAt: lt(before) }, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, createdAt: true, version: true, rehabPlanId: true, rehabPlan: { select: { title: true } } } })
          .then((rows) => {
            for (const r of rows) {
              events.push({
                id: `pv-${r.id}`,
                type: r.version === 1 ? 'PLAN_ACTIVATED' : 'PLAN_CHANGED',
                occurredAt: r.createdAt.toISOString(),
                summary: r.version === 1 ? `재활 프로그램 시작: ${r.rehabPlan.title}` : `재활 프로그램 변경(v${r.version}): ${r.rehabPlan.title}`,
                resourceId: r.rehabPlanId,
              });
            }
          }),
        this.prisma.exerciseSession
          .findMany({ where: { organizationId: org, patientId, status: { in: ['COMPLETED', 'ABORTED'] }, endedAt: lt(before) }, orderBy: { endedAt: 'desc' }, take: limit, select: { id: true, endedAt: true, status: true } })
          .then((rows) => {
            for (const r of rows) {
              events.push({ id: `es-${r.id}`, type: r.status === 'COMPLETED' ? 'SESSION_COMPLETED' : 'SESSION_ABORTED', occurredAt: r.endedAt!.toISOString(), summary: r.status === 'COMPLETED' ? '운동 수행 기록 저장' : '운동 중단 기록', resourceId: r.id });
            }
          }),
        this.prisma.exerciseSchedule
          .findMany({ where: { organizationId: org, patientId, status: 'SKIPPED', skippedAt: lt(before) }, orderBy: { skippedAt: 'desc' }, take: limit, select: { id: true, skippedAt: true } })
          .then((rows) => {
            for (const r of rows) events.push({ id: `sk-${r.id}`, type: 'SCHEDULE_SKIPPED', occurredAt: r.skippedAt!.toISOString(), summary: '운동 일정 건너뜀', resourceId: r.id });
          }),
        this.prisma.patientCheckIn
          .findMany({ where: { organizationId: org, patientId, recordedAt: lt(before) }, orderBy: { recordedAt: 'desc' }, take: limit, select: { id: true, recordedAt: true, requestsTherapistReview: true } })
          .then((rows) => {
            for (const r of rows) {
              events.push({ id: `ci-${r.id}`, type: 'CHECK_IN_RECORDED', occurredAt: r.recordedAt.toISOString(), summary: r.requestsTherapistReview ? '상태 기록(자기보고) — 치료사 확인 요청' : '상태 기록(자기보고)', resourceId: r.id });
            }
          }),
        this.prisma.therapistFeedback
          .findMany({ where: { organizationId: org, patientId, status: 'PUBLISHED', publishedAt: lt(before) }, orderBy: { publishedAt: 'desc' }, take: limit, select: { id: true, publishedAt: true, therapist: { select: { displayName: true } } } })
          .then((rows) => {
            for (const r of rows) events.push({ id: `fb-${r.id}`, type: 'FEEDBACK_PUBLISHED', occurredAt: r.publishedAt!.toISOString(), summary: `치료사 피드백 공개: ${r.therapist.displayName}`, resourceId: r.id });
          }),
      );
    }

    await Promise.all(queries);
    events.sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : a.occurredAt > b.occurredAt ? -1 : a.id.localeCompare(b.id)));
    const items = events.slice(0, limit);
    return { items, nextBefore: events.length > limit ? items[items.length - 1]!.occurredAt : null };
  }
}
