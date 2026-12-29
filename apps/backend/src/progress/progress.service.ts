import { Injectable } from '@nestjs/common';
import type { OrganizationOperationalSummary, RehabilitationProgressView, TherapistDashboardView } from '@remove/shared-types';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { addDays, dateInTimeZone, daysBetween, fromDbDate, toDbDate } from '../common/time/dates.js';
import { PrismaService } from '../database/prisma.service.js';
import { ExerciseSchedulesService } from '../exercise-schedules/exercise-schedules.service.js';
import { FeedbackService } from '../feedback/feedback.service.js';
import { computeAdherence, dailyActivity, type ScheduleFact } from '../rehab-plans/domain/adherence.js';

const MAX_RANGE = 366;

/**
 * 진행률·대시보드 집계 — 모두 서버(DB groupBy)에서 계산하고 필요한 값만 반환한다(Frontend가 전체 레코드를 받아 계산하지 않음).
 * 운동 이행률은 의학적 회복률·치료 효과가 아니다. 치료 효과·완치 가능성·부상 위험·재활 적합성 점수는 계산하지 않는다.
 */
@Injectable()
export class ProgressService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly clock: ClockService,
    private readonly schedules: ExerciseSchedulesService,
    private readonly feedback: FeedbackService,
  ) {}

  private async tz(organizationId: string) {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
    return { timezone: org.timezone, today: dateInTimeZone(this.clock.now(), org.timezone) };
  }

  private async facts(where: { organizationId: string; patientId?: string | { in: string[] } }, from: string, to: string): Promise<ScheduleFact[]> {
    const grouped = await this.prisma.exerciseSchedule.groupBy({
      by: ['scheduledDate', 'status'],
      where: { ...where, scheduledDate: { gte: toDbDate(from), lte: toDbDate(to) } },
      _count: { _all: true },
    });
    return grouped.map((g) => ({ scheduledDate: fromDbDate(g.scheduledDate), status: g.status, count: g._count._all }));
  }

  async patientProgress(ctx: AuthContext, patientId: string, range: { from?: string; to?: string }, requestId?: string): Promise<RehabilitationProgressView> {
    await this.policy.assert(ctx, patientId, ctx.role === 'PATIENT' ? 'VIEW_OWN_RECORDS' : 'VIEW_CLINICAL', requestId);
    const { timezone, today } = await this.tz(ctx.organizationId);
    const to = range.to ?? today;
    const from = range.from ?? addDays(to, -29);
    if (to < from) throw DomainErrors.validation('to', 'beforeFrom');
    if (daysBetween(from, to) > MAX_RANGE) throw DomainErrors.validation('to', 'rangeTooLong');
    const facts = await this.facts({ organizationId: ctx.organizationId, patientId }, from, to);
    const [activePlanCount, sessions, todayView, feedbackRows] = await Promise.all([
      this.prisma.rehabPlan.count({ where: { organizationId: ctx.organizationId, patientId, status: { in: ['ACTIVE', 'PAUSED'] } } }),
      this.prisma.exerciseSession.findMany({
        where: { organizationId: ctx.organizationId, patientId },
        orderBy: { startedAt: 'desc' },
        take: 10,
        select: { id: true, status: true, startedAt: true, endedAt: true, schedule: { select: { scheduledDate: true } } },
      }),
      this.schedules.today(ctx, patientId),
      this.prisma.therapistFeedback.findMany({
        where: { organizationId: ctx.organizationId, patientId, status: 'PUBLISHED', visibility: 'PATIENT_VISIBLE' },
        orderBy: { publishedAt: 'desc' },
        take: 5,
        select: { id: true, patientId: true, therapistId: true, rehabPlanId: true, exerciseSessionId: true, checkInId: true, content: true, visibility: true, status: true, publishedAt: true, revision: true, createdAt: true, therapist: { select: { id: true, displayName: true } } },
      }),
    ]);
    return {
      patientId,
      adherence: computeAdherence(facts, from, to, today, timezone),
      daily: dailyActivity(facts, from, to, today),
      activePlanCount,
      today: todayView,
      recentSessions: sessions.map((s) => ({ id: s.id, status: s.status, startedAt: s.startedAt.toISOString(), endedAt: s.endedAt?.toISOString() ?? null, scheduledDate: fromDbDate(s.schedule.scheduledDate) })),
      recentFeedback: feedbackRows.map((r) => this.feedback.view(r)),
    };
  }

  async myProgress(ctx: AuthContext, range: { from?: string; to?: string }) {
    if (!ctx.patientId) throw AuthErrors.notFound();
    return this.patientProgress(ctx, ctx.patientId, range);
  }

  /** 담당 환자 범위(활성 CareAssignment)로만 집계 — 비담당·다른 기관 기록은 포함되지 않는다. */
  async therapistDashboard(ctx: AuthContext): Promise<TherapistDashboardView> {
    if (!ctx.therapistId) throw AuthErrors.forbidden();
    const { timezone, today } = await this.tz(ctx.organizationId);
    const assigned = await this.prisma.careAssignment.findMany({ where: { organizationId: ctx.organizationId, therapistId: ctx.therapistId, status: 'ACTIVE' }, select: { patientId: true } });
    const ids = [...new Set(assigned.map((a) => a.patientId))];
    const scope = { organizationId: ctx.organizationId, patientId: { in: ids } };
    const weekFrom = addDays(today, -6);
    const patientName = { select: { displayName: true } };
    const [activePlanCount, openReviews, weekFacts, sessions, checkIns, versions, feedback] = await Promise.all([
      this.prisma.rehabPlan.count({ where: { ...scope, status: { in: ['ACTIVE', 'PAUSED'] } } }),
      this.prisma.patientCheckIn.count({ where: { ...scope, requestsTherapistReview: true, acknowledgedAt: null } }),
      this.facts(scope, weekFrom, today),
      this.prisma.exerciseSession.findMany({ where: scope, orderBy: { startedAt: 'desc' }, take: 8, select: { id: true, patientId: true, status: true, startedAt: true, endedAt: true, patient: patientName } }),
      this.prisma.patientCheckIn.findMany({ where: scope, orderBy: { recordedAt: 'desc' }, take: 8, select: { id: true, patientId: true, discomfortScore: true, requestsTherapistReview: true, acknowledgedAt: true, recordedAt: true, patient: patientName } }),
      this.prisma.rehabPlanVersion.findMany({
        where: { organizationId: ctx.organizationId, rehabPlan: { patientId: { in: ids } } },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { rehabPlanId: true, version: true, changeReason: true, createdAt: true, rehabPlan: { select: { title: true, patientId: true, patient: patientName } } },
      }),
      this.prisma.therapistFeedback.findMany({ where: { ...scope, therapistId: ctx.therapistId }, orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, patientId: true, status: true, createdAt: true, patient: patientName } }),
    ]);
    const todayFacts = weekFacts.filter((f) => f.scheduledDate === today && f.status !== 'CANCELLED');
    return {
      date: today,
      timezone,
      assignedPatientCount: ids.length,
      activePlanCount,
      openReviewRequestCount: openReviews,
      todayScheduleCount: todayFacts.reduce((n, f) => n + (f.count ?? 1), 0),
      todayCompletedCount: todayFacts.filter((f) => f.status === 'COMPLETED' || f.status === 'PARTIALLY_COMPLETED').reduce((n, f) => n + (f.count ?? 1), 0),
      weekly: dailyActivity(weekFacts, weekFrom, today, today),
      recentSessions: sessions.map((s) => ({ id: s.id, patientId: s.patientId, patientName: s.patient.displayName, status: s.status, startedAt: s.startedAt.toISOString(), endedAt: s.endedAt?.toISOString() ?? null })),
      recentCheckIns: checkIns.map((c) => ({
        id: c.id,
        patientId: c.patientId,
        patientName: c.patient.displayName,
        discomfortScore: c.discomfortScore,
        requestsTherapistReview: c.requestsTherapistReview,
        acknowledgedAt: c.acknowledgedAt?.toISOString() ?? null,
        recordedAt: c.recordedAt.toISOString(),
      })),
      recentPlanChanges: versions.map((v) => ({
        planId: v.rehabPlanId,
        patientId: v.rehabPlan.patientId,
        patientName: v.rehabPlan.patient.displayName,
        title: v.rehabPlan.title,
        version: v.version,
        changeReason: v.changeReason,
        createdAt: v.createdAt.toISOString(),
      })),
      recentFeedback: feedback.map((f) => ({ id: f.id, patientId: f.patientId, patientName: f.patient.displayName, status: f.status, createdAt: f.createdAt.toISOString() })),
    };
  }

  /** 기관 운영 요약(ADMIN) — 인원·배정 현황만, 임상 기록·이행률 없음 */
  async operationalSummary(ctx: AuthContext): Promise<OrganizationOperationalSummary> {
    const org = ctx.organizationId;
    const since = new Date(this.clock.now().getTime() - 30 * 86_400_000);
    const [byStatus, therapists, assigned, unassigned, invitations, created, ended] = await Promise.all([
      this.prisma.patient.groupBy({ by: ['status'], where: { organizationId: org, deletedAt: null }, _count: { _all: true } }),
      this.prisma.therapist.count({ where: { organizationId: org, deletedAt: null, membership: { status: 'ACTIVE' } } }),
      this.prisma.patient.count({ where: { organizationId: org, deletedAt: null, careAssignments: { some: { status: 'ACTIVE' } } } }),
      this.prisma.patient.count({ where: { organizationId: org, deletedAt: null, status: 'ACTIVE', careAssignments: { none: { status: 'ACTIVE' } } } }),
      this.prisma.therapistInvitation.count({ where: { organizationId: org, role: 'PATIENT', acceptedAt: null, revokedAt: null, expiresAt: { gt: this.clock.now() } } }),
      this.prisma.careAssignment.count({ where: { organizationId: org, assignedAt: { gte: since } } }),
      this.prisma.careAssignment.count({ where: { organizationId: org, endedAt: { gte: since } } }),
    ]);
    return {
      patientCounts: byStatus.map((g) => ({ status: g.status, count: g._count._all })),
      activeTherapistCount: therapists,
      assignedPatientCount: assigned,
      unassignedActivePatientCount: unassigned,
      pendingPatientInvitationCount: invitations,
      assignmentsCreated30d: created,
      assignmentsEnded30d: ended,
    };
  }
}
