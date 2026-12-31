import { Injectable } from '@nestjs/common';
import { type AdminReportOperations, AnalyticsPeriodError, REPORT_KINDS, REPORT_VERSION_STATUSES, resolvePeriod } from '@remove/shared-types';
import type { PeriodQuery } from '../analytics/analytics.service.js';
import { during } from '../analytics/analytics.sql.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';

const { sql } = Prisma;
interface Totals {
  n: number;
  bytes: number;
  median_bytes: number | null;
  median_pages: number | null;
  max_pages: number | null;
  p50: number | null;
  p95: number | null;
  e50: number | null;
  e95: number | null;
}
const round = (v: number | null) => (v === null ? null : Math.round(v));

/** 관리자 운영 수치. 환자·치료사·리포트 번호·본문은 조회하지도 돌려주지도 않는다. */
@Injectable()
export class ReportsAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async operations(ctx: AuthContext, q: PeriodQuery): Promise<AdminReportOperations> {
    const org = ctx.organizationId;
    const { timezone } = await this.prisma.organization.findUniqueOrThrow({ where: { id: org }, select: { timezone: true } });
    const now = this.clock.now();
    let period;
    try {
      period = resolvePeriod({ period: q.period ?? 'LAST_30_DAYS', from: q.from, to: q.to }, now, timezone);
    } catch (e) {
      if (e instanceof AnalyticsPeriodError) throw DomainErrors.validation(e.field, e.reason);
      throw e;
    }
    const at = (c: Prisma.Sql) => during(c, period);
    const [status, kind, jobs, failures, [t], [pub]] = await Promise.all([
      this.prisma.$queryRaw<{ k: string; n: number }[]>`SELECT status::text AS k, count(*)::int AS n FROM report_versions WHERE organization_id = ${org}::uuid AND ${at(sql`created_at`)} GROUP BY 1`,
      this.prisma.$queryRaw<{ k: string; n: number }[]>`SELECT kind::text AS k, count(*)::int AS n FROM reports WHERE organization_id = ${org}::uuid AND ${at(sql`created_at`)} GROUP BY 1`,
      this.prisma.$queryRaw<{ k: string; n: number }[]>`SELECT status::text AS k, count(*)::int AS n FROM ai_jobs WHERE organization_id = ${org}::uuid AND report_version_id IS NOT NULL AND ${at(sql`created_at`)} GROUP BY 1`,
      this.prisma.$queryRaw<{ k: string; n: number }[]>`SELECT coalesce(error_code, 'UNKNOWN') AS k, count(*)::int AS n FROM ai_jobs WHERE organization_id = ${org}::uuid AND report_version_id IS NOT NULL AND status = 'FAILED' AND ${at(sql`created_at`)} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`,
      this.prisma.$queryRaw<Totals[]>`
        SELECT count(*)::int AS n, coalesce(sum(a.size_bytes), 0)::float8 AS bytes, percentile_cont(0.5) WITHIN GROUP (ORDER BY a.size_bytes) AS median_bytes, percentile_cont(0.5) WITHIN GROUP (ORDER BY a.page_count) AS median_pages, max(a.page_count) AS max_pages,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY a.render_ms) AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY a.render_ms) AS p95,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY j.ms) AS e50, percentile_cont(0.95) WITHIN GROUP (ORDER BY j.ms) AS e95
        FROM report_artifacts a JOIN LATERAL (SELECT (extract(epoch FROM x.finished_at - x.created_at) * 1000)::float8 AS ms FROM ai_jobs x WHERE x.report_version_id = a.report_version_id AND x.status = 'SUCCEEDED' ORDER BY x.created_at DESC LIMIT 1) j ON true
        WHERE a.organization_id = ${org}::uuid AND ${at(sql`a.created_at`)}`,
      this.prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM reports WHERE organization_id = ${org}::uuid AND publication_status = 'PUBLISHED'`,
    ]);
    const n = (rows: { k: string; n: number }[], k: string) => rows.find((r) => r.k === k)?.n ?? 0;
    const total = jobs.reduce((a, r) => a + r.n, 0);
    return {
      from: period.from, to: period.to, generatedAt: now.toISOString(),
      byStatus: REPORT_VERSION_STATUSES.map((s) => ({ status: s, count: n(status, s) })).filter((r) => r.count > 0),
      byKind: REPORT_KINDS.map((k) => ({ kind: k, count: n(kind, k) })).filter((r) => r.count > 0),
      jobs: { succeeded: n(jobs, 'SUCCEEDED'), failed: n(jobs, 'FAILED'), open: total - n(jobs, 'SUCCEEDED') - n(jobs, 'FAILED') - n(jobs, 'CANCELLED') },
      failures: failures.map((f) => ({ code: f.k, count: f.n })),
      render: { samples: t!.n, p50Ms: round(t!.p50), p95Ms: round(t!.p95) },
      endToEnd: { samples: t!.n, p50Ms: round(t!.e50), p95Ms: round(t!.e95) },
      files: { count: t!.n, totalBytes: t!.bytes, medianBytes: round(t!.median_bytes), medianPages: t!.median_pages, maxPages: t!.max_pages },
      published: pub!.n,
    };
  }
}
