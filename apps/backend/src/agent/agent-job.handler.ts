import { randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { AGENT_CONTRACT_KEYS, AGENT_GRAPH_VERSION, AGENT_INTENTS, type AgentDraftContent, type AgentExecuteRequest, type AgentExecuteResponse } from '@remove/shared-types';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma, type AgentReview, type AIJob } from '../generated/prisma/client.js';
import { AiIntegrationService } from '../integrations/ai/ai-integration.service.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import type { SaveFn } from '../knowledge/knowledge-job.handler.js';
import type { CallOptions } from '../knowledge/knowledge-ai.client.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { cancelAgentRuns } from './agent-cancel.js';
import { AgentEvidenceService, consentRevision, scopeRefOf } from './agent-evidence.service.js';
import { BASE_CONSENT, isOpen, RUNNING_STATUSES, sha256 } from './agent.constants.js';

type Tx = Prisma.TransactionClient;
const RUN_INCLUDE = { thread: true, reviews: { orderBy: { draftVersion: 'desc' }, take: 1 } } satisfies Prisma.AgentRunInclude;
type Run = Prisma.AgentRunGetPayload<{ include: typeof RUN_INCLUDE }>;
const ACTIVE_JOB = ['PENDING', 'QUEUED', 'RUNNING', 'RETRYING', 'CANCEL_REQUESTED'] as const;
const PURGE_BATCH = 50;

/** 응답 항목이 계약과 정확히 같고 이 실행의 것인지. 하나라도 다르면 저장하지 않는다. */
export function validAgentResponse(r: unknown, run: { id: string; threadId: string }): r is AgentExecuteResponse {
  if (!r || typeof r !== 'object') return false;
  const x = r as AgentExecuteResponse;
  const exact = (v: object, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every((k) => k in v);
  if (!exact(x, AGENT_CONTRACT_KEYS.AgentExecuteResponse)) return false;
  if (x.runId !== run.id || x.threadId !== run.threadId || x.graphVersion !== AGENT_GRAPH_VERSION) return false;
  if (!['WAITING_FOR_REVIEW', 'COMPLETED', 'PARTIAL', 'FAILED'].includes(x.status)) return false;
  if ((x.status === 'FAILED') !== (typeof x.errorCode === 'string')) return false;
  if (x.status !== 'FAILED' && (!x.draft || !exact(x.draft, AGENT_CONTRACT_KEYS.AgentDraftRef))) return false;
  if (x.intent !== null && !(AGENT_INTENTS as readonly string[]).includes(x.intent)) return false;
  return Boolean(x.usage) && exact(x.usage, AGENT_CONTRACT_KEYS.AgentUsage);
}

/**
 * STEP 17 Copilot 작업 처리(점유·임대·재시도·취소는 AnalysisProcessor가 맡는다).
 * 시도마다 새 권한 Token을 만들어 AI 서버에 주고 해시만 저장한다. 검토 대기는 작업의 정상 종료이며 Worker를 잡고 있지 않는다.
 * 잠금 순서는 항상 작업(ai_jobs) → 실행(agent_runs)이다.
 */
@Injectable()
export class AgentJobHandler {
  private readonly logger = new Logger('AgentJob');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly ai: AiIntegrationService,
    private readonly evidence: AgentEvidenceService,
    private readonly metrics: MetricsService,
  ) {}

  /** 실행 직전 재검증. 대기하는 동안 바뀐 역할·세션·담당 관계·동의를 반영한다. */
  async precheck(row: AIJob, role: string): Promise<string | null> {
    if (!this.config.agentEnabled) return 'AGENT_DISABLED';
    if (role !== 'THERAPIST') return 'AGENT_CONTEXT_INVALID';
    const run = await this.prisma.agentRun.findUnique({ where: { id: row.agentRunId! }, include: RUN_INCLUDE });
    if (!run || run.thread.membershipId !== row.requestedByMembershipId || !isOpen(run.status) || run.status === 'WAITING_FOR_REVIEW') return 'AGENT_RUN_NOT_AVAILABLE';
    return this.scopeProblem(run, this.prisma);
  }

  private async scopeProblem(run: Run, db: Tx | PrismaService): Promise<string | null> {
    const { thread } = run;
    if (thread.status !== 'ACTIVE') return 'AGENT_CONTEXT_INVALID';
    const session = await db.authSession.findFirst({ where: { id: run.authSessionId, userId: thread.userId, membershipId: thread.membershipId, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } });
    if (!session) return 'AGENT_CONTEXT_INVALID';
    if (!thread.patientId) return null;
    const assigned = await db.careAssignment.findFirst({
      where: { organizationId: run.organizationId, patientId: thread.patientId, status: 'ACTIVE', therapist: { membershipId: thread.membershipId }, patient: { deletedAt: null } },
      select: { id: true },
    });
    if (!assigned) return 'AGENT_CONTEXT_INVALID';
    return (await this.evidence.activeConsents(run.organizationId, thread.patientId, db)).has(BASE_CONSENT) ? null : 'AGENT_CONSENT_REVOKED';
  }

  async execute(row: AIJob, attemptId: string, o: CallOptions): Promise<SaveFn> {
    const resume = row.jobType === 'AGENT_WORKFLOW_RESUME';
    const run = await this.prisma.agentRun.findUniqueOrThrow({ where: { id: row.agentRunId! }, include: RUN_INCLUDE });
    const review = run.reviews[0] ?? null;
    if (resume && !review) return () => Promise.resolve('AGENT_CHECKPOINT_FAILED');
    const token = randomBytes(32).toString('base64url');
    const consents = run.thread.patientId ? await this.evidence.activeConsents(run.organizationId, run.thread.patientId) : null;
    const armed = await this.prisma.$transaction(async (tx) => {
      const [job] = await tx.$queryRaw<unknown[]>`SELECT 1 FROM ai_jobs WHERE id = ${row.id}::uuid AND current_attempt_id = ${attemptId}::uuid AND status = 'RUNNING' FOR SHARE`;
      if (!job) return false;
      const { count } = await tx.agentRun.updateMany({
        where: { id: run.id, status: { in: [...RUNNING_STATUSES, 'APPROVED'] } },
        data: {
          capabilityHash: sha256(token),
          capabilityExpiresAt: new Date(Date.now() + this.config.agentTimeoutMs + 60_000),
          consentRevision: consents ? consentRevision(consents) : null,
          startedAt: run.startedAt ?? new Date(),
        },
      });
      return count > 0;
    });
    if (!armed) throw new AiServerError('CANCELLED');
    const reason = resume ? 'review' : row.attempts > 0 ? 'retry' : null;
    if (reason) this.metrics.agentResumes.inc({ reason });
    const body: AgentExecuteRequest = {
      schemaVersion: '1.0',
      requestId: o.requestId,
      mode: resume ? 'RESUME' : 'RUN',
      runId: run.id,
      threadId: run.threadId,
      attemptId,
      capabilityToken: token,
      graphVersion: run.graphVersion,
      resume: resume && review ? { reviewId: review.id, decision: review.decision, draftVersion: review.draftVersion, draftContentHash: review.draftContentHash } : null,
    };
    let data: unknown;
    try {
      ({ data } = await this.ai.request<unknown>('/internal/v1/agent/execute', { method: 'POST', body, internal: true, timeoutMs: this.config.agentTimeoutMs, requestId: o.requestId, signal: o.signal }));
    } catch (error) {
      if (error instanceof AiServerError && error.detail) throw new AiServerError(error.reason, error.httpStatus, error.detail, error.retryable);
      throw error;
    }
    if (!validAgentResponse(data, run)) throw new AiServerError('INVALID_OUTPUT');
    const response = data;
    return (tx) => this.save(tx, run.id, resume ? review : null, response);
  }

  /** 작업 행을 잠근 트랜잭션 안에서 실행된다 */
  private async save(tx: Tx, runId: string, review: AgentReview | null, r: AgentExecuteResponse): Promise<string | null> {
    await tx.$queryRaw`SELECT 1 FROM agent_runs WHERE id = ${runId}::uuid FOR UPDATE`;
    const run = await tx.agentRun.findUniqueOrThrow({ where: { id: runId }, include: RUN_INCLUDE });
    if (!isOpen(run.status)) return run.errorCode ?? 'AGENT_RUN_CANCELLED';
    const now = new Date();
    const meta: Prisma.AgentRunUpdateInput = {
      capabilityHash: null,
      capabilityExpiresAt: null,
      intent: r.intent,
      intentSource: r.intentSource,
      route: r.route,
      outcome: r.outcome,
      usage: r.usage as unknown as Prisma.InputJsonValue,
      promptHashes: r.promptHashes as Prisma.InputJsonValue,
      ...(r.provider ? { llmModelId: r.provider.modelId, llmModelDigest: r.provider.isMock ? null : r.provider.modelDigest, isMock: r.provider.isMock } : {}),
    };
    if (r.status === 'FAILED') {
      await tx.agentRun.update({ where: { id: runId }, data: meta });
      return r.errorCode;
    }
    const problem = await this.scopeProblem(run, tx);
    if (problem) return problem;
    const draft = await tx.agentDraft.findUnique({ where: { runId_version: { runId, version: run.currentDraftVersion } } });
    if (!draft || draft.id !== r.draft!.draftId || draft.contentSha256 !== r.draft!.contentSha256) return 'AGENT_REVIEW_CONFLICT';
    const content = draft.content as unknown as AgentDraftContent;
    if (r.status === 'WAITING_FOR_REVIEW') {
      if (!content.reviewRequired) return 'AGENT_VALIDATION_FAILED';
      await tx.agentRun.update({ where: { id: runId }, data: { ...meta, status: 'WAITING_FOR_REVIEW', reviewRequestedAt: now, reviewExpiresAt: new Date(now.getTime() + this.config.agentReviewTtlMs) } });
      this.metrics.agentRunOutcomes.inc({ status: 'WAITING_FOR_REVIEW', intent: r.intent ?? 'NONE' });
      return null;
    }
    // 검토가 필요한 초안은 바로 그 초안을 승인한 기록이 있어야만 확정한다(AI 서버 판단만으로 확정하지 않는다)
    if (content.reviewRequired) {
      if (review?.decision !== 'APPROVE' || review.draftId !== draft.id || run.status !== 'APPROVED') return 'AGENT_REVIEW_CONFLICT';
      const cited = [...new Set(content.sections.flatMap((s) => s.claims.flatMap((c) => c.evidenceIds)))];
      const scope = { runId, organizationId: run.organizationId, patientId: run.thread.patientId, scopeRef: scopeRefOf(run.thread) };
      const states = await this.evidence.resolve(scope, cited, tx);
      if (states.length !== cited.length || states.some((s) => s.state !== 'CURRENT') || this.evidence.snapshotHash(states.map((s) => s.row)) !== review.evidenceSnapshotHash) return 'AGENT_EVIDENCE_STALE';
    }
    await tx.agentRun.update({ where: { id: runId }, data: { ...meta, status: r.status === 'PARTIAL' ? 'PARTIAL' : 'COMPLETED', resultDraft: { connect: { id: draft.id } }, completedAt: now, reviewExpiresAt: null } });
    await tx.agentRunArtifact.deleteMany({ where: { runId } });
    await tx.auditLog.create({ data: { action: 'AGENT_RUN_STATUS_CHANGED', result: 'SUCCESS', actorMembershipId: run.thread.membershipId, actorUserId: run.thread.userId, organizationId: run.organizationId, resourceType: 'AgentRun', resourceId: runId, metadata: { status: r.status, draftVersion: draft.version } } });
    this.metrics.agentRunOutcomes.inc({ status: r.status, intent: r.intent ?? 'NONE' });
    return null;
  }

  /** 재시도까지 끝나 실패로 확정된 작업 */
  async onFinalFailure(tx: Tx, row: AIJob, code: string): Promise<void> {
    if (!row.agentRunId) return;
    const { count } = await tx.agentRun.updateMany({
      where: { id: row.agentRunId, status: { in: [...RUNNING_STATUSES, 'APPROVED'] } },
      data: { status: 'FAILED', errorCode: code.slice(0, 64), completedAt: new Date(), capabilityHash: null, capabilityExpiresAt: null },
    });
    await tx.agentRunArtifact.deleteMany({ where: { runId: row.agentRunId } });
    if (count) this.metrics.agentRunOutcomes.inc({ status: 'FAILED', intent: 'NONE' });
  }

  /** 작업이 끝났는데 열려 있는 실행을 정리하고, 검토 기한이 지난 초안을 만료시킨다 */
  async reconcile(): Promise<{ interrupted: number; expired: number }> {
    const interrupted = await this.prisma.$executeRaw`
      UPDATE agent_runs r SET
        status = (CASE WHEN j.status = 'CANCELLED' THEN 'CANCELLED' ELSE 'FAILED' END)::agent_run_status,
        error_code = CASE WHEN j.status = 'CANCELLED' THEN 'AGENT_RUN_CANCELLED' ELSE coalesce(j.error_code, 'AGENT_INTERRUPTED') END,
        completed_at = now(), capability_hash = NULL, capability_expires_at = NULL
      FROM (SELECT DISTINCT ON (agent_run_id) agent_run_id, status::text AS status, error_code, finished_at FROM ai_jobs WHERE agent_run_id IS NOT NULL ORDER BY agent_run_id, created_at DESC) j
      WHERE j.agent_run_id = r.id AND r.status::text = ANY(${[...RUNNING_STATUSES, 'APPROVED']}::text[])
        AND j.status IN ('SUCCEEDED', 'FAILED', 'CANCELLED') AND j.finished_at < now() - interval '1 minute'`;
    const { count: expired } = await this.prisma.agentRun.updateMany({
      where: { status: 'WAITING_FOR_REVIEW', reviewExpiresAt: { lt: new Date() } },
      data: { status: 'EXPIRED', errorCode: 'AGENT_REVIEW_EXPIRED', completedAt: new Date() },
    });
    this.metrics.agentReviewWaiting.set(await this.prisma.agentRun.count({ where: { status: 'WAITING_FOR_REVIEW' } }));
    if (interrupted + expired > 0) this.logger.warn({ message: 'agent_runs_reconciled', interrupted, expired });
    return { interrupted, expired };
  }

  /**
   * 삭제했거나 보관 기간이 지난 대화의 Checkpoint와 본문을 지운다. 상태·건수·해시·검토 결정은 남긴다.
   * Checkpoint를 지우지 못하면 아무것도 끝난 것으로 표시하지 않고 다음 주기에 다시 한다.
   */
  async purge(): Promise<{ threads: number }> {
    const now = new Date();
    const due = await this.prisma.agentThread.findMany({ where: { purgedAt: null, OR: [{ status: 'DELETED' }, { expiresAt: { lt: now } }] }, take: PURGE_BATCH, select: { id: true } });
    if (!due.length) return { threads: 0 };
    const ids = due.map((t) => t.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.agentThread.updateMany({ where: { id: { in: ids }, status: 'ACTIVE' }, data: { status: 'CLOSED' } });
      await cancelAgentRuns(tx, { threadId: { in: ids } }, 'AGENT_REVIEW_EXPIRED');
    });
    const busy = await this.prisma.aIJob.findMany({ where: { agentRun: { threadId: { in: ids } }, status: { in: [...ACTIVE_JOB] } }, select: { agentRun: { select: { threadId: true } } } });
    const skip = new Set(busy.map((b) => b.agentRun!.threadId));
    const ready = ids.filter((id) => !skip.has(id));
    if (!ready.length) return { threads: 0 };
    try {
      await this.ai.request('/internal/v1/agent/threads/delete', { method: 'POST', body: { threadIds: ready }, internal: true, requestId: 'agent-purge', timeoutMs: 30_000 });
    } catch (error) {
      this.logger.warn({ message: 'agent_purge_deferred', reason: error instanceof AiServerError ? (error.code ?? error.reason) : 'unknown' });
      return { threads: 0 };
    }
    const run = { threadId: { in: ready } };
    await this.prisma.$transaction([
      this.prisma.agentRunArtifact.deleteMany({ where: { run } }),
      this.prisma.agentEvidenceReference.updateMany({ where: { run }, data: { payload: Prisma.DbNull } }),
      this.prisma.agentDraft.updateMany({ where: { run, purgedAt: null }, data: { content: Prisma.DbNull, purgedAt: now } }),
      this.prisma.agentReview.updateMany({ where: { run, comment: { not: null } }, data: { comment: null } }),
      this.prisma.agentRun.updateMany({ where: run, data: { requestText: null } }),
      this.prisma.agentThread.updateMany({ where: { id: { in: ready } }, data: { purgedAt: now } }),
    ]);
    this.logger.log({ message: 'agent_threads_purged', threads: ready.length });
    return { threads: ready.length };
  }
}
