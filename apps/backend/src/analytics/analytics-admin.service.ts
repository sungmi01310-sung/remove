import { Injectable } from '@nestjs/common';
import { type AdminAiJobAnalytics, type AdminModelStatusAnalytics, type AdminOperationsAnalytics, type AnalyticsDurationStats, type AnalyticsPeriod, AnalyticsPeriodError, autoBucket, listBuckets, localDate, resolvePeriod } from '@remove/shared-types';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PeriodQuery } from './analytics.service.js';
import { during } from './analytics.sql.js';

const { sql } = Prisma;
interface JobRow {
  key: string;
  total: number;
  succeeded: number;
  failed: number;
  cancelled: number;
}
interface TimeRow {
  key: string;
  n: number;
  p50: number | null;
  p95: number | null;
}
const JOB_COLUMNS = sql`count(*)::int AS total, count(*) FILTER (WHERE status = 'SUCCEEDED')::int AS succeeded, count(*) FILTER (WHERE status = 'FAILED')::int AS failed, count(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled`;
const quantiles = (x: Prisma.Sql) => sql`count(${x})::int AS n, percentile_cont(0.5) WITHIN GROUP (ORDER BY ${x})::float8 AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY ${x})::float8 AS p95`;
const stats = (r?: TimeRow): AnalyticsDurationStats => ({ samples: r?.n ?? 0, p50Ms: r?.p50 == null ? null : Math.round(r.p50), p95Ms: r?.p95 == null ? null : Math.round(r.p95) });
/** 실패율의 분모는 끝까지 실행된 작업(성공 + 실패)이다 */
const failureRate = (r: { succeeded: number; failed: number }) => (r.succeeded + r.failed ? Math.round((r.failed / (r.succeeded + r.failed)) * 1000) / 10 : null);

/** 관리자 운영 통계. 환자·치료사·측정값·일지·요청 내용은 조회하지도 돌려주지도 않는다. */
@Injectable()
export class AnalyticsAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async operations(ctx: AuthContext, q: PeriodQuery): Promise<AdminOperationsAnalytics> {
    const base = await this.base(ctx, q);
    const { period } = base;
    const org = ctx.organizationId;
    const inPeriod = sql`organization_id = ${org}::uuid AND ${during(sql`created_at`, period)}`;
    const oldest = period.from ? null : await this.prisma.aIJob.findFirst({ where: { organizationId: org }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    const first: string = period.from ?? (oldest ? localDate(oldest.createdAt, period.timezone) : period.to);
    const bucket = autoBucket(first, period.to);
    const [rows, [processing], [wait]] = await Promise.all([
      this.prisma.$queryRaw<JobRow[]>`SELECT key, ${JOB_COLUMNS} FROM (SELECT status, to_char(date_trunc(${bucket.toLowerCase()}, created_at AT TIME ZONE ${period.timezone}), 'YYYY-MM-DD') AS key FROM ai_jobs WHERE ${inPeriod}) j GROUP BY 1`,
      this.prisma.$queryRaw<TimeRow[]>`SELECT '' AS key, ${quantiles(sql`latency_ms`)} FROM ai_executions WHERE ${inPeriod} AND status = 'SUCCEEDED'`,
      this.prisma.$queryRaw<TimeRow[]>`SELECT '' AS key, ${quantiles(sql`wait_ms`)} FROM (
        SELECT extract(epoch FROM e.started_at - j.created_at) * 1000 AS wait_ms FROM ai_jobs j JOIN ai_executions e ON e.organization_id = j.organization_id AND e.ai_job_id = j.id AND e.attempt_number = 1
        WHERE j.organization_id = ${org}::uuid AND ${during(sql`j.created_at`, period)} AND e.started_at >= j.created_at) w`,
    ]);
    const by = new Map(rows.map((r) => [r.key, r]));
    const sum = (k: 'total' | 'succeeded' | 'failed' | 'cancelled') => rows.reduce((a, r) => a + r[k], 0);
    const jobs = { total: sum('total'), succeeded: sum('succeeded'), failed: sum('failed'), cancelled: sum('cancelled') };
    return {
      ...base, bucket,
      buckets: listBuckets(first, period.to, bucket).map((b) => ({ bucket: b, total: by.get(b)?.total ?? 0, succeeded: by.get(b)?.succeeded ?? 0, failed: by.get(b)?.failed ?? 0 })),
      jobs: { ...jobs, open: jobs.total - jobs.succeeded - jobs.failed - jobs.cancelled },
      failureRate: failureRate(jobs),
      processing: stats(processing),
      queueWait: stats(wait),
    };
  }

  async aiJobs(ctx: AuthContext, q: PeriodQuery): Promise<AdminAiJobAnalytics> {
    const base = await this.base(ctx, q);
    const org = ctx.organizationId;
    const at = during(sql`j.created_at`, base.period);
    const [jobs, times, errors] = await Promise.all([
      this.prisma.$queryRaw<JobRow[]>`SELECT j.job_type::text AS key, ${JOB_COLUMNS} FROM ai_jobs j WHERE j.organization_id = ${org}::uuid AND ${at} GROUP BY 1 ORDER BY 2 DESC, 1`,
      this.prisma.$queryRaw<TimeRow[]>`SELECT j.job_type::text AS key, ${quantiles(sql`e.latency_ms`)} FROM ai_jobs j JOIN ai_executions e ON e.organization_id = j.organization_id AND e.ai_job_id = j.id AND e.status = 'SUCCEEDED' WHERE j.organization_id = ${org}::uuid AND ${at} GROUP BY 1`,
      this.prisma.$queryRaw<{ jobType: string; code: string; count: number }[]>`SELECT j.job_type::text AS "jobType", COALESCE(j.error_code, 'UNKNOWN') AS code, count(*)::int AS count FROM ai_jobs j WHERE j.organization_id = ${org}::uuid AND ${at} AND j.status = 'FAILED' GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT 20`,
    ]);
    return { ...base, types: jobs.map(({ key, ...r }) => ({ jobType: key, ...r, open: r.total - r.succeeded - r.failed - r.cancelled, failureRate: failureRate(r), processing: stats(times.find((t) => t.key === key)) })), errors };
  }

  async modelStatus(ctx: AuthContext, q: PeriodQuery): Promise<AdminModelStatusAnalytics> {
    const base = await this.base(ctx, q);
    const org = ctx.organizationId;
    const [engines, models] = await Promise.all([
      this.prisma.$queryRaw<(Omit<AdminModelStatusAnalytics['engines'][number], 'lastUsedAt'> & { at: Date })[]>`
        SELECT analysis_type::text AS "analysisType", engine_name AS "engineName", engine_version AS "engineVersion", engine_kind AS "engineKind", model_version AS "modelVersion", count(*)::int AS results, max(created_at) AS at
        FROM analysis_results WHERE organization_id = ${org}::uuid AND ${during(sql`created_at`, base.period)} GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 7 DESC LIMIT 100`,
      this.prisma.$queryRaw<{ feature: 'KNOWLEDGE' | 'COPILOT'; modelId: string; isMock: boolean; runs: number; at: Date }[]>`
        SELECT 'COPILOT' AS feature, llm_model_id AS "modelId", is_mock AS "isMock", count(*)::int AS runs, max(created_at) AS at FROM agent_runs WHERE organization_id = ${org}::uuid AND llm_model_id IS NOT NULL AND ${during(sql`created_at`, base.period)} GROUP BY 1, 2, 3
        UNION ALL SELECT 'KNOWLEDGE', llm_model_id, is_mock, count(*)::int, max(created_at) FROM knowledge_questions WHERE organization_id = ${org}::uuid AND llm_model_id IS NOT NULL AND ${during(sql`created_at`, base.period)} GROUP BY 1, 2, 3
        ORDER BY 1, 5 DESC`,
    ]);
    return { ...base, engines: engines.map(({ at, ...e }) => ({ ...e, lastUsedAt: at.toISOString() })), languageModels: models.map(({ at, ...m }) => ({ ...m, lastUsedAt: at.toISOString() })) };
  }

  private async base(ctx: AuthContext, q: PeriodQuery): Promise<{ period: AnalyticsPeriod; generatedAt: string }> {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { timezone: true } });
    const now = this.clock.now();
    try {
      return { period: resolvePeriod({ period: q.period ?? 'LAST_7_DAYS', from: q.from, to: q.to }, now, org.timezone), generatedAt: now.toISOString() };
    } catch (e) {
      if (e instanceof AnalyticsPeriodError) throw DomainErrors.validation(e.field, e.reason);
      throw e;
    }
  }
}
