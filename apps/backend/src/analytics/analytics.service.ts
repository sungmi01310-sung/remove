import { Injectable, Logger } from '@nestjs/common';
import {
  type AgentResultAnalytics, ANALYTICS_CONTRACT_VERSION, ANALYTICS_METRICS, type AnalyticsBucket, analyticsContractErrors, analyticsMetric, type AnalyticsPeriod, AnalyticsPeriodError, type AnalyticsPeriodKey, type AnalyticsReportInput, type AnalyticsReportSection, type AnalyticsTimelinePage,
  autoBucket, bucketStart, type ConsultationAnalytics, type DataQualityAnalytics, type ExerciseAnalytics, type GaitAnalytics, listBuckets, localDate, type MeasurementAnalytics, type MeasurementSource, type MetricDetailAnalytics, metricsOf, type MotionAnalytics, type MyAnalyticsOverview,
  type PatientAnalyticsOverview, type PeriodComparisonAnalytics, previousPeriod, resolvePeriod, type TherapistAnalyticsOverview,
} from '@remove/shared-types';
import { LANDMARK_RESULT_CONSENTS } from '../analysis-results/analysis-result-access.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { computeAdherence } from '../rehab-plans/domain/adherence.js';
import { compareValues, emptyAggregate, labelGroups, type Measured } from './analytics.domain.js';
import { AnalyticsRepository, type Db } from './analytics.repository.js';
import type { AnalyticsScope } from './analytics.sql.js';

export interface PeriodQuery {
  period?: AnalyticsPeriodKey;
  from?: string;
  to?: string;
}
type Tx = Prisma.TransactionClient;
const encodeCursor = (at: string, id: string) => Buffer.from(`${at}|${id}`, 'utf8').toString('base64url');
function decodeCursor(v: string): { at: Date; id: string } {
  const [at, id, extra] = Buffer.from(v, 'base64url').toString('utf8').split('|');
  const time = new Date(at ?? '');
  if (extra !== undefined || Number.isNaN(time.getTime()) || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id ?? '')) throw DomainErrors.validation('cursor', 'invalid');
  return { at: time, id: id! };
}

/**
 * STEP 18 기록 통계. 저장된 기록을 세고 비교할 뿐, AI 추론·분석 작업을 만들지 않는다.
 * - 치료사: 활성 담당 환자만(기존 VIEW_CLINICAL). 환자: 본인에게 공개된 결과와 본인 운동 기록만.
 * - 동의(AI_PROCESSING·LANDMARK_DATA_STORAGE)가 없으면 측정값을 비운다. 치료사에게는 기록 수만 남고, 환자에게는 공개 결과가 없는 것과 같다.
 * - 한 응답의 여러 조회는 같은 스냅샷(REPEATABLE READ, 읽기 전용)에서 읽어 숫자가 서로 맞는다.
 */
@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger('Analytics');
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly clock: ClockService,
    private readonly repo: AnalyticsRepository,
  ) {}

  async therapistOverview(ctx: AuthContext, q: PeriodQuery): Promise<TherapistAnalyticsOverview> {
    if (!ctx.therapistId) throw AuthErrors.forbidden();
    const scope: AnalyticsScope = { organizationId: ctx.organizationId, patientId: null, therapistId: ctx.therapistId, membershipId: ctx.membershipId, publishedOnly: false, consented: false }; // 여러 환자의 기록 수만 센다
    return this.read(scope, q, async (tx, base) => ({ ...base, ...(await this.repo.therapistOverview(tx, scope, base.period)) }));
  }

  async patientOverview(ctx: AuthContext, patientId: string, q: PeriodQuery, requestId?: string): Promise<PatientAnalyticsOverview> {
    const scope = await this.clinical(ctx, patientId, requestId);
    return this.read(scope, q, async (tx, base) => {
      const { period } = base;
      const lastRecordAt = await this.repo.lastRecordAt(tx, scope);
      const exercise = await this.exerciseIn(tx, scope, base);
      const c = await this.repo.consultations(tx, scope, period, 'MONTH', period.timezone);
      const agent = await this.repo.agentResults(tx, scope, period);
      const from = period.from ?? (await this.firstDay(tx, scope, period));
      const bucket = autoBucket(from, period.to);
      const rows = await this.repo.coverage(tx, scope, period, bucket, period.timezone);
      const n = (b: string, kind: string) => rows.find((r) => r.bucket === b && r.kind === kind)?.n ?? 0;
      return {
        ...base,
        counts: await this.repo.counts(tx, scope, period),
        exercise: { completionRate: exercise.completionRate, eligible: exercise.counts.eligible, completed: exercise.counts.completed, sessions: exercise.sessions },
        consultations: c.consultations.total - c.consultations.cancelled,
        confirmedNotes: c.notes.confirmed,
        approvedCopilotDrafts: agent.approved,
        lastRecordAt,
        coverage: {
          bucket,
          buckets: listBuckets(from, period.to, bucket).map((b) => ({ bucket: b, posture: n(b, 'POSTURE_ANALYSIS'), motion: n(b, 'MOTION_ANALYSIS'), gait: n(b, 'GAIT_ANALYSIS'), exercise: n(b, 'EXERCISE'), consultation: n(b, 'CONSULTATION') })),
        },
      };
    });
  }

  async measurements(ctx: AuthContext, patientId: string, source: MeasurementSource, q: PeriodQuery & { includeUnreviewed?: boolean }, requestId?: string): Promise<MeasurementAnalytics | MotionAnalytics | GaitAnalytics> {
    const scope = await this.clinical(ctx, patientId, requestId);
    return this.read(scope, q, (tx, base) => this.measurementsIn(tx, scope, source, base, q.includeUnreviewed ?? false));
  }
  private async measurementsIn(tx: Db, scope: AnalyticsScope, source: MeasurementSource, base: Base, includesUnreviewed: boolean): Promise<MeasurementAnalytics | MotionAnalytics | GaitAnalytics> {
    const { period } = base;
    const metrics = metricsOf(source);
    const common: MeasurementAnalytics = { ...base, valuesHidden: !scope.consented, source, includesUnreviewed, counts: (await this.repo.counts(tx, scope, period))[source], metrics, series: await this.repo.series(tx, scope, source, metrics, period, includesUnreviewed) };
    if (source === 'GAIT') {
      const c = await this.repo.gaitCycle(tx, scope, period);
      const sides = c ? (['LEFT', 'RIGHT'] as const).flatMap((side) => (c.knee[side] ? [{ side, cycleCount: c.knee[side].cycleCount, median: c.knee[side].median, q1: c.knee[side].q1, q3: c.knee[side].q3 }] : [])) : [];
      return { ...common, cycle: c && sides.length ? { resultId: c.id, measuredAt: c.measuredAt.toISOString(), metric: 'KNEE_FLEXION_PROXY_DEG', sides } : null };
    }
    if (source === 'MOTION') {
      return {
        ...common,
        latestResultId: await this.repo.latestConfirmedId(tx, scope, 'MOTION', period),
        live: await this.repo.liveSessions(tx, scope, period),
        experimental: scope.publishedOnly ? null : await this.repo.classifications(tx, scope, period),
      };
    }
    return common;
  }

  async exercise(ctx: AuthContext, patientId: string, q: PeriodQuery, requestId?: string): Promise<ExerciseAnalytics> {
    const scope = await this.clinical(ctx, patientId, requestId);
    return this.read(scope, q, (tx, base) => this.exerciseIn(tx, scope, base));
  }
  private async exerciseIn(tx: Db, scope: AnalyticsScope, base: Base): Promise<ExerciseAnalytics> {
    const { period } = base;
    const { from, to, timezone } = period;
    const facts = (await this.repo.schedules(tx, scope, from, to)).map((f) => ({ scheduledDate: f.day, status: f.status, count: f.n }));
    const first = from ?? facts.reduce((a, f) => (f.scheduledDate < a ? f.scheduledDate : a), to);
    const today = localDate(this.clock.now(), timezone);
    // 이행률 규칙은 기존 진행 현황(STEP 06)과 같은 함수를 쓴다: 앞으로의 일정·취소는 분모에서 뺀다
    const of = (f: string, t: string) => computeAdherence(facts, f, t, today, timezone);
    const all = of(first, to);
    const bucket = autoBucket(first, to);
    const grouped = new Map<string, typeof facts>();
    for (const f of facts) grouped.set(bucketStart(f.scheduledDate, bucket), [...(grouped.get(bucketStart(f.scheduledDate, bucket)) ?? []), f]);
    return {
      ...base,
      completionRate: all.completionRate,
      counts: { eligible: all.eligibleCount, completed: all.completedCount, partial: all.partialCount, skipped: all.skippedCount, missed: all.missedCount, cancelled: all.cancelledCount, upcoming: all.upcomingCount, pendingToday: all.pendingTodayCount },
      bucket,
      buckets: listBuckets(first, to, bucket).map((b) => {
        const a = computeAdherence(grouped.get(b) ?? [], first, to, today, timezone);
        return { bucket: b, eligible: a.eligibleCount, completed: a.completedCount, partial: a.partialCount, skipped: a.skippedCount, missed: a.missedCount };
      }),
      ...(await this.repo.exerciseActivity(tx, scope, period, timezone)),
    };
  }

  async consultations(ctx: AuthContext, patientId: string, q: PeriodQuery, requestId?: string): Promise<ConsultationAnalytics> {
    const scope = await this.clinical(ctx, patientId, requestId);
    return this.read(scope, q, (tx, base) => this.consultationsIn(tx, scope, base));
  }
  private async consultationsIn(tx: Db, scope: AnalyticsScope, base: Base): Promise<ConsultationAnalytics> {
    const { period } = base;
    const from = period.from ?? (await this.firstDay(tx, scope, period));
    const bucket = autoBucket(from, period.to);
    const c = await this.repo.consultations(tx, scope, period, bucket, period.timezone);
    const by = new Map(c.buckets.map((b) => [b.bucket, b]));
    return { ...base, ...c, bucket, buckets: listBuckets(from, period.to, bucket).map((b) => by.get(b) ?? { bucket: b, consultations: 0, confirmedNotes: 0 }) };
  }

  async agentResults(ctx: AuthContext, patientId: string, q: PeriodQuery, requestId?: string): Promise<AgentResultAnalytics> {
    const scope = await this.clinical(ctx, patientId, requestId);
    return this.read(scope, q, async (tx, base) => ({ ...base, ...(await this.repo.agentResults(tx, scope, base.period)) }));
  }

  async dataQuality(ctx: AuthContext, patientId: string, q: PeriodQuery, requestId?: string): Promise<DataQualityAnalytics> {
    const scope = await this.clinical(ctx, patientId, requestId);
    return this.read(scope, q, async (tx, base) => ({ ...base, sources: await this.qualityIn(tx, scope, base) }));
  }
  private async qualityIn(tx: Db, scope: AnalyticsScope, base: Base): Promise<DataQualityAnalytics['sources']> {
    const out: DataQualityAnalytics['sources'] = [];
    for (const s of await this.repo.quality(tx, scope, base.period)) {
      const metrics = metricsOf(s.source);
      const series = s.counts.confirmed + s.counts.insufficientQuality ? await this.repo.series(tx, scope, s.source, metrics, base.period, false) : [];
      const missing = metrics.map((m) => ({ metricId: m.metricId, label: m.label, sessions: series.filter((x) => x.metricId === m.metricId).reduce((a, x) => a + x.aggregate.missing, 0) }));
      out.push({ ...s, groups: new Set(series.map((x) => x.group.key)).size, missingMetrics: missing.filter((m) => m.sessions > 0) });
    }
    return out;
  }

  async timeline(ctx: AuthContext, patientId: string, q: PeriodQuery & { cursor?: string; limit?: number }, requestId?: string): Promise<AnalyticsTimelinePage> {
    const scope = await this.clinical(ctx, patientId, requestId);
    const limit = q.limit ?? 20;
    const cursor = q.cursor ? decodeCursor(q.cursor) : null;
    return this.read(scope, q, async (tx, base) => {
      const rows = await this.repo.timeline(tx, scope, base.period, cursor, limit + 1);
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      return { ...base, items, nextCursor: rows.length > limit && last ? encodeCursor(last.occurredAt, last.id) : null };
    });
  }

  async metric(ctx: AuthContext, patientId: string, metricId: string, q: PeriodQuery & { includeUnreviewed?: boolean; bucket?: AnalyticsBucket }, requestId?: string): Promise<MetricDetailAnalytics> {
    const scope = await this.clinical(ctx, patientId, requestId);
    const def = analyticsMetric(metricId);
    if (!def) throw AuthErrors.notFound();
    return this.read(scope, q, async (tx, base) => {
      const { period } = base;
      const includesUnreviewed = q.includeUnreviewed ?? false;
      const from = period.from ?? (await this.firstDay(tx, scope, period));
      const bucket = q.bucket ?? autoBucket(from, period.to);
      const days = this.valid(() => listBuckets(from, period.to, bucket));
      const series = await this.repo.series(tx, scope, def.sourceType, [def], period, includesUnreviewed);
      const buckets = await this.repo.metricBuckets(tx, scope, def, period, includesUnreviewed, bucket, period.timezone);
      return {
        ...base, metric: def, includesUnreviewed, bucket,
        series: series.map((s) => {
          const by = new Map((buckets.get(s.group.key) ?? []).map((b) => [b.bucket, b]));
          // 기록이 없는 구간은 이어 붙이거나 0으로 채우지 않고 null로 남긴다
          return { ...s, buckets: days.map((d) => by.get(d) ?? { bucket: d, count: 0, median: null, min: null, max: null }) };
        }),
      };
    });
  }

  /** 고른 기간과 같은 길이의 바로 앞 기간을 비교한다(세션 대표값의 중앙값. 개수 지표는 마지막 값). */
  async compare(ctx: AuthContext, patientId: string, metricId: string, q: PeriodQuery, requestId?: string): Promise<PeriodComparisonAnalytics> {
    const scope = await this.clinical(ctx, patientId, requestId);
    const def = analyticsMetric(metricId);
    if (!def) throw AuthErrors.notFound();
    return this.read(scope, q, async (tx, base) => {
      const before = previousPeriod(base.period);
      const load = (p: AnalyticsPeriod) => this.repo.series(tx, scope, def.sourceType, [def], p, false);
      const current = await load(base.period);
      const previous = before ? await load(before) : [];
      const pick = (list: typeof current, key: string) => list.find((s) => s.group.key === key);
      const value = (s: (typeof current)[number] | undefined): Measured | null => {
        const v = s && (def.supportedAggregation.includes('MEDIAN') ? s.aggregate.median : s.aggregate.latest);
        if (!s || v === null || v === undefined) return null;
        const used = s.points.filter((p) => p.value !== null);
        return { value: v, unit: def.unit, at: s.aggregate.latestAt, quality: used.some((p) => p.quality !== 'OK') ? 'LIMITED' : 'OK', groupKey: s.group.key, engine: [...new Set(used.map((p) => p.algorithmVersion))].toSorted().join(',') };
      };
      const groups = labelGroups([...current, ...previous].map((s) => s.group.key).toSorted());
      return {
        ...base, metric: def, previousPeriod: before,
        groups: [...groups.values()].map((group) => {
          const [p, c] = [pick(previous, group.key), pick(current, group.key)];
          return { group, previous: p?.aggregate ?? emptyAggregate(), current: c?.aggregate ?? emptyAggregate(), comparison: compareValues(def, value(p), value(c)) };
        }),
      };
    });
  }

  // ── 환자 본인 ─────────────────────────────────────────

  async myOverview(ctx: AuthContext, q: PeriodQuery): Promise<MyAnalyticsOverview> {
    const scope = await this.own(ctx);
    return this.read(scope, q, async (tx, base) => {
      const c = await this.repo.counts(tx, scope, base.period);
      const e = await this.exerciseIn(tx, scope, base);
      return { ...base, published: { POSTURE: c.POSTURE.confirmed, MOTION: c.MOTION.confirmed, GAIT: c.GAIT.confirmed }, exercise: { completionRate: e.completionRate, eligible: e.counts.eligible, completed: e.counts.completed, sessions: e.sessions }, lastRecordAt: await this.repo.lastRecordAt(tx, scope) };
    });
  }
  async myMeasurements(ctx: AuthContext, source: MeasurementSource, q: PeriodQuery) {
    const scope = await this.own(ctx);
    return this.read(scope, q, (tx, base) => this.measurementsIn(tx, scope, source, base, false));
  }
  async myExercise(ctx: AuthContext, q: PeriodQuery): Promise<ExerciseAnalytics> {
    const scope = await this.own(ctx);
    return this.read(scope, q, (tx, base) => this.exerciseIn(tx, scope, base));
  }

  // ── STEP 19 ───────────────────────────────────────────

  /**
   * 리포트 입력. 화면과 같은 조회 함수를 쓰므로 같은 시점이면 숫자가 같다.
   * 호출하는 쪽이 REPEATABLE READ 트랜잭션을 열고 권한을 먼저 확인해야 한다(담당 관계는 SQL에서도 다시 확인한다).
   */
  async reportInput(tx: Tx, who: { organizationId: string; patientId: string; therapistId: string; membershipId: string }, period: AnalyticsPeriod, sections: readonly AnalyticsReportSection[]): Promise<AnalyticsReportInput> {
    // 동의는 호출하는 쪽이 근거를 보고 같은 트랜잭션에서 확인해 거부한다(여기서 비우면 동의 없이 빈 리포트가 만들어진다)
    const scope: AnalyticsScope = { ...who, publishedOnly: false, consented: true };
    const base: Base = { period, generatedAt: this.clock.now().toISOString() };
    const has = (s: AnalyticsReportSection) => sections.includes(s);
    const sources = (['POSTURE', 'MOTION', 'GAIT'] as const).filter(has);
    const patient = await tx.patient.findFirstOrThrow({ where: { id: who.patientId, organizationId: who.organizationId }, select: { patientCode: true, organization: { select: { name: true } } } });
    const series: { source: MeasurementSource; s: MeasurementAnalytics['series'][number] }[] = [];
    for (const source of sources) for (const s of await this.repo.series(tx, scope, source, metricsOf(source), period, false)) series.push({ source, s });
    const counts = await this.repo.counts(tx, scope, period);
    const consultation = has('CONSULTATION') ? await this.consultationsIn(tx, scope, base) : null;
    const quality = await this.qualityIn(tx, scope, base);
    const drafts = has('COPILOT') ? await this.repo.approvedDrafts(tx, scope, period) : [];
    const ids = new Map(series.flatMap(({ s }) => s.points.map((p) => [p.sourceId, p] as const)));
    const notes = has('CONSULTATION')
      ? await tx.therapyNote.findMany({
          where: { organizationId: who.organizationId, patientId: who.patientId, status: 'APPROVED', isMock: false, consultation: { OR: [{ startedAt: { ...(period.start ? { gte: period.start } : {}), lt: period.end } }, { startedAt: null, createdAt: { ...(period.start ? { gte: period.start } : {}), lt: period.end } }] } },
          orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }],
          select: { id: true, currentRevision: true, approvedAt: true },
        })
      : [];
    const refs: AnalyticsReportInput['evidenceReferences'] = [
      ...[...ids.values()].map((p) => ({ kind: 'ANALYSIS' as const, sourceId: p.sourceId, version: p.algorithmVersion, occurredAt: p.measuredAt })),
      ...notes.map((n) => ({ kind: 'SOAP' as const, sourceId: n.id, version: String(n.currentRevision), occurredAt: n.approvedAt!.toISOString() })),
      ...drafts.map((d) => ({ kind: 'COPILOT_DRAFT' as const, sourceId: d.runId, version: String(d.version), occurredAt: d.approvedAt })),
    ];
    const flat = <T>(f: (s: MeasurementAnalytics['series'][number]) => T) => series.map(({ source, s }) => ({ source, metricId: s.metricId, groupKey: s.group.key, ...f(s) }));
    const versions = new Map(series.flatMap(({ source, s }) => s.points.map((p) => [`${source}|${p.algorithmVersion}|${s.group.protocolVersion ?? ''}`, { source, algorithmVersion: p.algorithmVersion, protocolVersion: s.group.protocolVersion }] as const)));
    return this.checked({
      contractVersion: ANALYTICS_CONTRACT_VERSION,
      patientReference: { patientId: who.patientId, patientCode: patient.patientCode },
      organizationReference: { organizationId: who.organizationId, name: patient.organization.name },
      reportingPeriod: period,
      selectedSections: [...sections],
      metricDefinitions: ANALYTICS_METRICS.filter((m) => series.some(({ s }) => s.metricId === m.metricId)),
      timeSeries: flat((s) => ({ groupLabel: s.group.label, points: s.points, totalSessions: s.totalSessions })),
      aggregateMetrics: flat((s) => ({ aggregate: s.aggregate })),
      comparisonResults: flat((s) => ({ change: s.change })),
      exercise: has('EXERCISE') ? await this.exerciseIn(tx, scope, base) : null,
      consultation,
      dataQuality: quality.filter((x) => (sources as string[]).includes(x.source)),
      reviewedRecords: { measurementSessions: sources.reduce((a, x) => a + counts[x].confirmed, 0), confirmedNotes: notes.length, approvedCopilotDrafts: drafts.length },
      evidenceReferences: refs,
      limitations: [
        ...(sources.length ? ['VIDEO_ESTIMATE_2D', 'CAMERA_ROLL_UNVERIFIED', 'NOT_A_DIAGNOSIS'] : []),
        ...(has('GAIT') ? ['GAIT_EVENTS_ESTIMATED', 'NO_DISTANCE_OR_SPEED'] : []),
        ...(has('EXERCISE') ? ['EXERCISE_SELF_REPORTED'] : []),
        ...(series.some(({ s }) => s.points.some((p) => p.quality !== 'OK')) ? ['LIMITED_QUALITY_INCLUDED'] : []),
      ],
      sourceVersions: [...versions.values()],
    });
  }

  // ── 공통 ──────────────────────────────────────────────

  private async clinical(ctx: AuthContext, patientId: string, requestId?: string): Promise<AnalyticsScope> {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    if (!ctx.therapistId) throw AuthErrors.forbidden();
    return { organizationId: ctx.organizationId, patientId, therapistId: ctx.therapistId, membershipId: ctx.membershipId, publishedOnly: false, consented: await this.consented(ctx, patientId) };
  }
  private async own(ctx: AuthContext): Promise<AnalyticsScope> {
    if (!ctx.patientId) throw AuthErrors.notFound();
    return { organizationId: ctx.organizationId, patientId: ctx.patientId, therapistId: null, membershipId: ctx.membershipId, publishedOnly: true, consented: await this.consented(ctx, ctx.patientId) };
  }
  private consented(ctx: AuthContext, patientId: string): Promise<boolean> {
    return this.consents.allActive(ctx.organizationId, patientId, LANDMARK_RESULT_CONSENTS);
  }

  private async read<T extends object>(scope: AnalyticsScope, q: PeriodQuery, f: (tx: Tx, base: Base) => Promise<T>): Promise<T> {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: scope.organizationId }, select: { timezone: true } });
    const now = this.clock.now();
    const period = this.valid(() => resolvePeriod({ period: q.period ?? 'LAST_30_DAYS', from: q.from, to: q.to }, now, org.timezone));
    const result = await this.prisma.$transaction((tx) => f(tx, { period, generatedAt: now.toISOString() }), { isolationLevel: 'RepeatableRead', timeout: 15_000 });
    return this.checked(result);
  }
  private valid<T>(f: () => T): T {
    try {
      return f();
    } catch (e) {
      if (e instanceof AnalyticsPeriodError) throw DomainErrors.validation(e.field, e.reason);
      throw e;
    }
  }
  /** 계약을 어긴 값(NaN 등)은 화면에 내보내지 않는다 */
  private checked<T>(v: T): T {
    const errors = analyticsContractErrors(v);
    if (!errors.length) return v;
    this.logger.error({ message: 'analytics_contract_violation', errors: errors.slice(0, 5) });
    throw new Error('ANALYTICS_CONTRACT_VIOLATION');
  }
  /** 전체 기간의 시작 = 가장 오래된 기록이 있는 달의 첫날 */
  private async firstDay(tx: Db, scope: AnalyticsScope, period: AnalyticsPeriod): Promise<string> {
    const [first] = await this.repo.coverage(tx, scope, period, 'MONTH', period.timezone);
    return first?.bucket ?? period.to;
  }
}
interface Base {
  period: AnalyticsPeriod;
  generatedAt: string;
}
