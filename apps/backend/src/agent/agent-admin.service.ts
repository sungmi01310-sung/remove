import { Injectable } from '@nestjs/common';
import type { AgentAdminHealth, AgentAdminJob, AgentAdminMetrics, AIJobStatus, Paged } from '@remove/shared-types';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { AiIntegrationService } from '../integrations/ai/ai-integration.service.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import { AGENT_JOB_TYPES } from './agent.constants.js';

const DAY_MS = 86_400_000;
const TIMEOUTS = ['AI_SERVER_TIMEOUT', 'AGENT_TOOL_TIMEOUT', 'AGENT_BUDGET_EXCEEDED'];
interface Quantiles {
  n: bigint;
  p50: number | null;
  p95: number | null;
}
const ms = (x: number | null) => (x === null ? null : Math.round(x));

/** 관리자 운영 정보. 요청·초안·근거·환자·치료사는 조회하지도 돌려주지도 않는다. */
@Injectable()
export class AgentAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly ai: AiIntegrationService,
  ) {}

  async metrics(ctx: AuthContext): Promise<AgentAdminMetrics> {
    const org = ctx.organizationId;
    const since = new Date(Date.now() - DAY_MS);
    const recent = { organizationId: org, createdAt: { gte: since } };
    const [byStatus, byIntent, fastPath24h, waitingForReview, tools, nodes, llm, duration, errors, jobs, timeouts24h] = await Promise.all([
      this.prisma.agentRun.groupBy({ by: ['status'], where: recent, _count: true }),
      this.prisma.agentRun.groupBy({ by: ['intent'], where: { ...recent, intent: { not: null } }, _count: true }),
      this.prisma.agentRun.count({ where: { ...recent, route: 'FAST_PATH' } }),
      this.prisma.agentRun.count({ where: { organizationId: org, status: 'WAITING_FOR_REVIEW' } }),
      this.prisma.$queryRaw<(Quantiles & { name: string; failed: bigint })[]>`
        SELECT t.tool_name AS name, count(*) AS n, count(*) FILTER (WHERE t.status <> 'SUCCEEDED') AS failed,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY t.duration_ms)::float8 AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY t.duration_ms)::float8 AS p95
        FROM agent_tool_executions t JOIN agent_runs r ON r.id = t.run_id WHERE r.organization_id = ${org}::uuid AND t.created_at >= ${since} GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<(Quantiles & { name: string })[]>`
        SELECT s.name, count(*) AS n, percentile_cont(0.5) WITHIN GROUP (ORDER BY s.duration_ms)::float8 AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY s.duration_ms)::float8 AS p95
        FROM agent_trace_spans s JOIN agent_runs r ON r.id = s.run_id
        WHERE r.organization_id = ${org}::uuid AND s.kind = 'NODE' AND s.status IN ('COMPLETED', 'FAILED') AND s.started_at >= ${since} GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<Quantiles[]>`
        SELECT count(*) AS n, percentile_cont(0.5) WITHIN GROUP (ORDER BY s.duration_ms)::float8 AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY s.duration_ms)::float8 AS p95
        FROM agent_trace_spans s JOIN agent_runs r ON r.id = s.run_id
        WHERE r.organization_id = ${org}::uuid AND s.kind = 'LLM' AND s.status IN ('COMPLETED', 'FAILED') AND s.started_at >= ${since}`,
      // 검토를 기다린 시간은 넣지 않는다(작업이 실제로 돈 시간)
      this.prisma.$queryRaw<Quantiles[]>`
        SELECT count(*) AS n, percentile_cont(0.5) WITHIN GROUP (ORDER BY e.latency_ms)::float8 AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY e.latency_ms)::float8 AS p95
        FROM ai_executions e JOIN ai_jobs j ON j.id = e.ai_job_id
        WHERE j.organization_id = ${org}::uuid AND j.agent_run_id IS NOT NULL AND e.status = 'SUCCEEDED' AND e.finished_at >= ${since}`,
      this.prisma.agentRun.groupBy({ by: ['errorCode'], where: { ...recent, status: 'FAILED' }, _count: true }),
      this.prisma.aIJob.groupBy({ by: ['status'], where: { organizationId: org, jobType: { in: [...AGENT_JOB_TYPES] }, status: { in: ['PENDING', 'QUEUED', 'RETRYING', 'RUNNING', 'CANCEL_REQUESTED'] } }, _count: true }),
      this.prisma.aIExecution.count({ where: { aiJob: { organizationId: org, jobType: { in: [...AGENT_JOB_TYPES] } }, errorCode: { in: TIMEOUTS }, finishedAt: { gte: since } } }),
    ]);
    const queued = (...s: AIJobStatus[]) => jobs.filter((j) => s.includes(j.status)).reduce((a, j) => a + j._count, 0);
    return {
      runs: {
        total24h: byStatus.reduce((a, s) => a + s._count, 0),
        byStatus: byStatus.map((s) => ({ status: s.status, count: s._count })),
        byIntent: byIntent.map((i) => ({ intent: i.intent!, count: i._count })),
        fastPath24h,
      },
      waitingForReview,
      tools24h: tools.map((t) => ({ toolName: t.name, count: Number(t.n), failed: Number(t.failed), p50Ms: ms(t.p50), p95Ms: ms(t.p95) })),
      nodes24h: nodes.map((n) => ({ name: n.name, count: Number(n.n), p50Ms: ms(n.p50), p95Ms: ms(n.p95) })),
      duration24h: { p50Ms: ms(duration[0]!.p50), p95Ms: ms(duration[0]!.p95) },
      llm24h: { calls: Number(llm[0]!.n), p50Ms: ms(llm[0]!.p50), p95Ms: ms(llm[0]!.p95) },
      timeouts24h,
      errors24h: errors.map((e) => ({ code: e.errorCode ?? 'UNKNOWN', count: e._count })),
      queue: { waiting: queued('PENDING', 'QUEUED', 'RETRYING'), running: queued('RUNNING', 'CANCEL_REQUESTED') },
    };
  }

  async listJobs(ctx: AuthContext, q: { page?: number; pageSize?: number }): Promise<Paged<AgentAdminJob>> {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const where = { organizationId: ctx.organizationId, jobType: { in: [...AGENT_JOB_TYPES] } };
    const [total, rows] = await Promise.all([
      this.prisma.aIJob.count({ where }),
      this.prisma.aIJob.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize, select: { id: true, jobType: true, status: true, attempts: true, errorCode: true, createdAt: true, finishedAt: true, agentRun: { select: { status: true } } } }),
    ]);
    return {
      items: rows.map(({ agentRun, ...r }) => ({ ...r, runStatus: agentRun!.status, createdAt: r.createdAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null })),
      page,
      pageSize,
      total,
    };
  }

  async health(requestId: string): Promise<AgentAdminHealth> {
    const down = (reason: string): AgentAdminHealth => ({ enabled: this.config.agentEnabled, aiServer: 'DOWN', graphVersion: null, checkpointer: 'UNAVAILABLE', checkpointCount: null, llmAvailable: false, llmModelId: null, reason });
    try {
      const { data } = await this.ai.request<Omit<AgentAdminHealth, 'aiServer'>>('/internal/v1/agent/status', { internal: true, requestId, timeoutMs: 5_000 });
      return {
        enabled: this.config.agentEnabled && data.enabled,
        aiServer: 'UP',
        graphVersion: data.graphVersion,
        checkpointer: data.checkpointer,
        checkpointCount: data.checkpointCount,
        llmAvailable: data.llmAvailable,
        llmModelId: data.llmModelId,
        reason: data.reason,
      };
    } catch (error) {
      if (error instanceof AiServerError) return down(error.code ?? error.reason);
      throw error;
    }
  }
}
