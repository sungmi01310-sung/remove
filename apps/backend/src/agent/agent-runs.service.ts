import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  AGENT_GRAPH_VERSION,
  type AgentAccessView,
  type AgentDraftContent,
  type AgentDraftView,
  type AgentEvidenceView,
  type AgentOutcome,
  type AgentIntent,
  type AgentReviewDecision,
  type AgentReviewRequestView,
  type AgentReviewView,
  type AgentRunAccepted,
  type AgentRunDetail,
  type AgentRunSummary,
  type AgentThreadDetail,
  type AgentThreadView,
  type AgentUsage,
  type Paged,
} from '@remove/shared-types';
import { AiJobErrors } from '../ai-jobs/ai-job-errors.js';
import { AiJobsService } from '../ai-jobs/ai-jobs.service.js';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';

import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { AgentDraft, Prisma } from '../generated/prisma/client.js';
import { personalDataReason } from '../knowledge/question-privacy.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { RateLimitService } from '../rate-limit/rate-limit.service.js';
import { cancelAgentRuns } from './agent-cancel.js';
import { AgentErrors } from './agent-errors.js';
import { AgentEvidenceService, scopeRefOf } from './agent-evidence.service.js';
import { agentErrorMessage, BASE_CONSENT, MAX_DRAFT_VERSIONS, RUNNING_STATUSES, sha256 } from './agent.constants.js';
import type { CreateAgentRunDto, CreateAgentThreadDto, ListAgentThreadsDto, ReviewAgentDraftDto } from './dto/agent.dto.js';

const PATIENT_NAME = { select: { displayName: true } } as const;
const RUN_INCLUDE = { thread: { include: { patient: PATIENT_NAME } }, reviews: { orderBy: { draftVersion: 'asc' } }, aiJobs: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true } } } satisfies Prisma.AgentRunInclude;
type Run = Prisma.AgentRunGetPayload<{ include: typeof RUN_INCLUDE }>;
const THREAD_INCLUDE = { patient: PATIENT_NAME } satisfies Prisma.AgentThreadInclude;
type Thread = Prisma.AgentThreadGetPayload<{ include: typeof THREAD_INCLUDE }>;
const MAX_ACTIVE_THREADS = 50;
const FINAL = ['COMPLETED', 'PARTIAL'];

/** 치료사용 Copilot API. 본인이 만든 대화만, 지금도 담당하는 환자에 한해 볼 수 있다. */
@Injectable()
export class AgentRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly policy: PatientAccessPolicy,
    private readonly jobs: AiJobsService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
    private readonly evidence: AgentEvidenceService,
    private readonly metrics: MetricsService,
  ) {}

  access(): AgentAccessView {
    return { enabled: this.config.agentEnabled, requestsPerMinute: this.config.agentRequestsPerMinute };
  }

  private assertEnabled(): void {
    if (!this.config.agentEnabled) throw AuthErrors.notFound();
  }

  /** 환자 업무는 담당 관계와 기록 종합 동의를 매번 확인한다 */
  private async assertPatient(ctx: AuthContext, patientId: string | null, requestId?: string): Promise<void> {
    if (!patientId) return;
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    if (!(await this.evidence.activeConsents(ctx.organizationId, patientId)).has(BASE_CONSENT)) throw DomainErrors.consentRequired(BASE_CONSENT);
  }

  // ── 대화 ─────────────────────────────────────────────

  private threadView(t: Thread): AgentThreadView {
    return { id: t.id, patientId: t.patientId, patientName: t.patient?.displayName ?? null, status: t.status, createdAt: t.createdAt.toISOString(), lastActivityAt: t.lastActivityAt.toISOString(), expiresAt: t.expiresAt.toISOString() };
  }

  async createThread(ctx: AuthContext, dto: CreateAgentThreadDto, requestId?: string): Promise<AgentThreadView> {
    this.assertEnabled();
    const patientId = dto.patientId ?? null;
    await this.assertPatient(ctx, patientId, requestId);
    const mine = { membershipId: ctx.membershipId, status: 'ACTIVE' as const, expiresAt: { gt: new Date() } };
    if ((await this.prisma.agentThread.count({ where: mine })) >= MAX_ACTIVE_THREADS) throw AgentErrors.busy();
    const t = await this.prisma.agentThread.create({
      data: { organizationId: ctx.organizationId, membershipId: ctx.membershipId, userId: ctx.userId, patientId, expiresAt: new Date(Date.now() + this.config.agentThreadRetentionMs) },
      include: THREAD_INCLUDE,
    });
    return this.threadView(t);
  }

  async listThreads(ctx: AuthContext, q: ListAgentThreadsDto): Promise<Paged<AgentThreadDetail>> {
    this.assertEnabled();
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const assigned = { careAssignments: { some: { status: 'ACTIVE' as const, therapist: { membershipId: ctx.membershipId } } }, deletedAt: null };
    const where: Prisma.AgentThreadWhereInput = {
      organizationId: ctx.organizationId,
      membershipId: ctx.membershipId,
      purgedAt: null,
      status: { not: 'DELETED' },
      ...(q.patientId ? { patientId: q.patientId } : {}),
      // 담당이 끝난 환자의 대화는 목록에도 나오지 않는다
      OR: [{ patientId: null }, { patient: assigned }],
    };
    const [total, rows] = await Promise.all([
      this.prisma.agentThread.count({ where }),
      this.prisma.agentThread.findMany({ where, orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize, include: { ...THREAD_INCLUDE, runs: { orderBy: { createdAt: 'desc' }, take: 1, include: RUN_INCLUDE } } }),
    ]);
    return { items: rows.map((t) => ({ ...this.threadView(t), runs: t.runs.map((r) => this.summary(r)) })), page, pageSize, total };
  }

  private async ownThread(ctx: AuthContext, id: string, requestId?: string): Promise<Thread> {
    this.assertEnabled();
    const t = await this.prisma.agentThread.findFirst({ where: { id, organizationId: ctx.organizationId, membershipId: ctx.membershipId, status: { not: 'DELETED' } }, include: THREAD_INCLUDE });
    if (!t) {
      await this.policy.deny(ctx, id, 'VIEW_AGENT_THREAD', requestId, 'AgentThread');
      throw AuthErrors.notFound();
    }
    if (t.patientId) await this.policy.assert(ctx, t.patientId, 'VIEW_CLINICAL', requestId);
    return t;
  }

  async getThread(ctx: AuthContext, id: string, requestId?: string): Promise<AgentThreadDetail> {
    const t = await this.ownThread(ctx, id, requestId);
    const runs = await this.prisma.agentRun.findMany({ where: { threadId: t.id }, orderBy: { createdAt: 'desc' }, take: 50, include: RUN_INCLUDE });
    return { ...this.threadView(t), runs: runs.map((r) => this.summary(r)) };
  }

  /** 진행 중 실행을 취소하고 대화를 숨긴다. 본문·Checkpoint는 Worker 정리 작업이 지운다. 담당이 끝났어도 지울 수 있다. */
  async deleteThread(ctx: AuthContext, id: string, requestId?: string): Promise<{ id: string }> {
    this.assertEnabled();
    await this.prisma.$transaction(async (tx) => {
      await cancelAgentRuns(tx, { threadId: id, thread: { membershipId: ctx.membershipId } }, 'AGENT_THREAD_DELETED');
      const { count } = await tx.agentThread.updateMany({ where: { id, organizationId: ctx.organizationId, membershipId: ctx.membershipId, status: { not: 'DELETED' } }, data: { status: 'DELETED' } });
      if (!count) throw AuthErrors.notFound();
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'AGENT_THREAD_DELETED', resourceType: 'AgentThread', resourceId: id });
    });
    return { id };
  }

  // ── 실행 ─────────────────────────────────────────────

  private summary(r: Run): AgentRunSummary {
    return {
      id: r.id,
      threadId: r.threadId,
      patientId: r.thread.patientId,
      patientName: r.thread.patient?.displayName ?? null,
      status: r.status,
      outcome: r.outcome as AgentOutcome | null,
      intent: r.intent as AgentIntent | null,
      request: r.requestText,
      errorCode: r.errorCode,
      errorMessage: agentErrorMessage(r.errorCode),
      createdAt: r.createdAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
    };
  }

  private async own(ctx: AuthContext, runId: string, requestId?: string): Promise<Run> {
    this.assertEnabled();
    const run = await this.prisma.agentRun.findFirst({ where: { id: runId, organizationId: ctx.organizationId, thread: { membershipId: ctx.membershipId, status: { not: 'DELETED' } } }, include: RUN_INCLUDE });
    if (!run) {
      await this.policy.deny(ctx, runId, 'VIEW_AGENT_RUN', requestId, 'AgentRun');
      throw AuthErrors.notFound();
    }
    if (run.thread.patientId) await this.policy.assert(ctx, run.thread.patientId, 'VIEW_CLINICAL', requestId);
    return run;
  }

  async createRun(ctx: AuthContext, dto: CreateAgentRunDto, idempotencyKey: string | undefined, requestId: string): Promise<AgentRunAccepted> {
    const thread = await this.ownThread(ctx, dto.threadId, requestId);
    await this.assertPatient(ctx, thread.patientId, requestId);
    const reason = personalDataReason(dto.request);
    if (reason) throw AgentErrors.requestRejected(reason);
    if (!(await this.rateLimit.consumeMember('agent', ctx.membershipId, this.config.agentRequestsPerMinute, 60_000))) throw AgentErrors.rateLimited();
    // 환자는 대화에 이미 정해져 있으므로 요청 문장의 이름은 저장하지 않는다
    const name = thread.patient?.displayName.trim();
    const text = name && name.length >= 2 ? dto.request.replaceAll(name, '환자') : dto.request;
    const runId = randomUUID();
    try {
      const accepted = await this.jobs.createAgentJob(ctx, {
        jobType: 'AGENT_WORKFLOW_RUN',
        agentRunId: runId,
        patientId: thread.patientId,
        // 작업 입력에는 요청 문장 대신 해시만 둔다
        inputPayload: { threadId: thread.id, requestSha256: sha256(dto.request), includeExperimental: dto.includeExperimental ?? false },
        idempotencyKey,
        requestId,
        prepare: async (tx) => {
          const [t] = await tx.$queryRaw<{ open: boolean }[]>`SELECT status = 'ACTIVE' AND expires_at > now() AS open FROM agent_threads WHERE id = ${thread.id}::uuid FOR UPDATE`;
          if (!t?.open) throw AgentErrors.threadClosed();
          const active = await tx.agentRun.count({ where: { thread: { membershipId: ctx.membershipId }, status: { in: [...RUNNING_STATUSES, 'CREATED', 'APPROVED'] }, threadId: { not: thread.id } } });
          if (active >= this.config.agentMaxActiveRuns) throw AgentErrors.busy();
          await tx.agentRun.create({
            data: { id: runId, organizationId: ctx.organizationId, threadId: thread.id, status: 'QUEUED', requestText: text.slice(0, 500), requestSha256: sha256(dto.request), includeExperimental: dto.includeExperimental ?? false, authSessionId: ctx.sessionId, graphVersion: AGENT_GRAPH_VERSION },
          });
          await tx.agentThread.update({ where: { id: thread.id }, data: { lastActivityAt: new Date(), expiresAt: new Date(Date.now() + this.config.agentThreadRetentionMs) } });
          await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'AGENT_RUN_REQUESTED', resourceType: 'AgentRun', resourceId: runId, metadata: { hasPatient: thread.patientId !== null, length: dto.request.length } });
        },
      });
      return await this.accepted(accepted.job.id, accepted.replayed);
    } catch (error) {
      if (isUniqueViolation(error)) throw AgentErrors.runInProgress();
      throw error;
    }
  }

  private async accepted(jobId: string, replayed: boolean): Promise<AgentRunAccepted> {
    const job = await this.prisma.aIJob.findUniqueOrThrow({ where: { id: jobId }, select: { agentRun: { select: { id: true, status: true } } } });
    return { runId: job.agentRun!.id, jobId, status: job.agentRun!.status, replayed };
  }

  private reviewView = (r: Run['reviews'][number]): AgentReviewView => ({ id: r.id, draftVersion: r.draftVersion, decision: r.decision, comment: r.comment, createdAt: r.createdAt.toISOString() });

  async getRun(ctx: AuthContext, runId: string, requestId?: string): Promise<AgentRunDetail> {
    const r = await this.own(ctx, runId, requestId);
    return {
      ...this.summary(r),
      intentSource: r.intentSource as AgentRunDetail['intentSource'],
      route: r.route as AgentRunDetail['route'],
      includeExperimental: r.includeExperimental,
      graphVersion: r.graphVersion,
      jobStatus: r.aiJobs[0]?.status ?? null,
      llmModelId: r.llmModelId,
      isMock: r.isMock,
      usage: r.usage as unknown as AgentUsage | null,
      reviewExpiresAt: r.reviewExpiresAt?.toISOString() ?? null,
      currentDraftVersion: r.currentDraftVersion,
      reviews: r.reviews.map(this.reviewView),
    };
  }

  async getStatus(ctx: AuthContext, runId: string, requestId?: string): Promise<AgentRunSummary> {
    return this.summary(await this.own(ctx, runId, requestId));
  }

  /** 여러 번 눌러도 결과가 같다. 이미 끝난 실행이면 409 */
  async cancel(ctx: AuthContext, runId: string, requestId?: string): Promise<AgentRunSummary> {
    const run = await this.own(ctx, runId, requestId);
    if (run.status !== 'CANCELLED') {
      await this.prisma.$transaction(async (tx) => {
        const n = await cancelAgentRuns(tx, { id: run.id }, 'AGENT_RUN_CANCELLED');
        if (!n) throw AgentErrors.invalidState((await tx.agentRun.findUniqueOrThrow({ where: { id: run.id }, select: { status: true } })).status);
        await tx.agentRunArtifact.deleteMany({ where: { runId: run.id } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'AGENT_RUN_CANCELLED', resourceType: 'AgentRun', resourceId: run.id });
      });
      this.metrics.agentRunOutcomes.inc({ status: 'CANCELLED', intent: run.intent ?? 'NONE' });
    }
    return this.getStatus(ctx, runId, requestId);
  }

  // ── 초안·결과 ────────────────────────────────────────

  /**
   * 볼 때마다 근거의 지금 상태를 확인한다. 볼 수 없게 된 근거를 쓴 문장은 내용을 비우고,
   * 원본이 바뀐 문장은 그 사실을 표시한다(저장된 초안은 바꾸지 않는다).
   */
  private async draftView(run: Run, draft: AgentDraft): Promise<{ view: AgentDraftView; stale: number }> {
    const content = structuredClone(draft.content) as unknown as AgentDraftContent;
    const ids = [...new Set([...content.sections.flatMap((s) => s.claims.flatMap((c) => c.evidenceIds)), ...content.conflicts.flatMap((c) => c.evidenceIds)])];
    const states = await this.evidence.resolve({ runId: run.id, organizationId: run.organizationId, patientId: run.thread.patientId, scopeRef: scopeRefOf(run.thread) }, ids);
    const by = new Map(states.map((s) => [s.row.evidenceId, s]));
    for (const s of content.sections) {
      for (const c of s.claims) {
        const st = c.evidenceIds.map((id) => by.get(id)?.state ?? 'REVOKED');
        if (st.includes('REVOKED')) Object.assign(c, { text: '', verification: 'SOURCE_ACCESS_REVOKED' });
        else if (st.includes('STALE')) c.verification = 'STALE_SOURCE';
      }
    }
    const evidence = states.map((s): AgentEvidenceView => {
      if (s.evidence) {
        const { scopeRef: _scope, contentHash: _hash, ...rest } = s.evidence;
        return { ...rest, state: s.state };
      }
      return {
        evidenceId: s.row.evidenceId, type: s.row.evidenceType as AgentEvidenceView['type'], sourceId: s.row.sourceId, sourceVersion: s.row.sourceVersion, recordedAt: null, qualityStatus: null, reviewStatus: null,
        attribution: 'UNKNOWN_SOURCE', metricId: null, label: '', value: null, unit: null, calculation: null, quote: null, speaker: null, segmentIndex: null, startMs: null, endMs: null, documentId: null,
        documentVersionId: null, chunkId: null, page: null, sectionPath: [], experimental: false, limitations: [], state: s.state,
      };
    });
    const view = { runId: run.id, draftId: draft.id, version: draft.version, contentSha256: draft.contentSha256, evidenceSnapshotHash: draft.evidenceSnapshotHash, createdAt: draft.createdAt.toISOString(), content, evidence, isMock: run.isMock };
    return { view, stale: evidence.filter((e) => e.state !== 'CURRENT').length };
  }

  private async viewed(ctx: AuthContext, run: Run, kind: 'RESULT' | 'DRAFT', requestId?: string): Promise<void> {
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'AGENT_RESULT_VIEWED', resourceType: 'AgentRun', resourceId: run.id, metadata: { kind, version: run.currentDraftVersion } });
  }

  /** 확정된 결과(검토가 필요 없는 업무는 바로, 필요한 업무는 승인 뒤) */
  async result(ctx: AuthContext, runId: string, requestId?: string): Promise<AgentDraftView> {
    const run = await this.own(ctx, runId, requestId);
    await this.assertPatient(ctx, run.thread.patientId, requestId);
    if (!FINAL.includes(run.status) || !run.resultDraftId) throw AiJobErrors.resultNotReady();
    const draft = await this.prisma.agentDraft.findUniqueOrThrow({ where: { id: run.resultDraftId } });
    if (draft.purgedAt) throw AuthErrors.notFound();
    await this.viewed(ctx, run, 'RESULT', requestId);
    return (await this.draftView(run, draft)).view;
  }

  async reviewRequest(ctx: AuthContext, runId: string, requestId?: string): Promise<AgentReviewRequestView> {
    const run = await this.own(ctx, runId, requestId);
    await this.assertPatient(ctx, run.thread.patientId, requestId);
    if (run.status !== 'WAITING_FOR_REVIEW') throw AgentErrors.invalidState(run.status);
    const draft = await this.prisma.agentDraft.findUniqueOrThrow({ where: { runId_version: { runId: run.id, version: run.currentDraftVersion } } });
    const { view, stale } = await this.draftView(run, draft);
    await this.viewed(ctx, run, 'DRAFT', requestId);
    const expired = run.reviewExpiresAt !== null && run.reviewExpiresAt.getTime() <= Date.now();
    return { draft: view, reviewExpiresAt: run.reviewExpiresAt?.toISOString() ?? null, approvable: !expired && stale === 0, blockedReason: expired ? 'AGENT_REVIEW_EXPIRED' : stale ? 'AGENT_EVIDENCE_STALE' : null };
  }

  // ── 검토 결정 ────────────────────────────────────────

  /** 화면에서 본 초안과 지금 초안이 같을 때만 결정을 기록한다. 초안마다 결정은 한 번뿐이다(DB 고유 제약). */
  private async decide(tx: Prisma.TransactionClient, ctx: AuthContext, run: Run, decision: AgentReviewDecision, dto: ReviewAgentDraftDto, requestId: string): Promise<void> {
    const [row] = await tx.$queryRaw<{ status: string; expired: boolean; current_draft_version: number }[]>`
      SELECT status::text AS status, review_expires_at <= now() AS expired, current_draft_version FROM agent_runs WHERE id = ${run.id}::uuid FOR UPDATE`;
    if (row!.status !== 'WAITING_FOR_REVIEW') throw AgentErrors.invalidState(row!.status);
    if (row!.expired) throw AgentErrors.invalidState('EXPIRED');
    const draft = await tx.agentDraft.findUniqueOrThrow({ where: { runId_version: { runId: run.id, version: row!.current_draft_version } } });
    if (draft.version !== dto.draftVersion || draft.contentSha256 !== dto.draftContentHash || draft.evidenceSnapshotHash !== dto.evidenceSnapshotHash) throw AgentErrors.reviewConflict();
    if (decision === 'REQUEST_CHANGES' && draft.version >= MAX_DRAFT_VERSIONS) throw AgentErrors.invalidState('MAX_DRAFT_VERSIONS');
    if (decision === 'APPROVE') {
      const content = draft.content as unknown as AgentDraftContent;
      const cited = [...new Set(content.sections.flatMap((s) => s.claims.flatMap((c) => c.evidenceIds)))];
      const states = await this.evidence.resolve({ runId: run.id, organizationId: run.organizationId, patientId: run.thread.patientId, scopeRef: scopeRefOf(run.thread) }, cited, tx);
      const bad = cited.length - states.filter((s) => s.state === 'CURRENT').length;
      if (bad) throw AgentErrors.evidenceStale(bad);
    }
    await tx.agentReview.create({
      data: { runId: run.id, draftId: draft.id, draftVersion: draft.version, draftContentHash: draft.contentSha256, evidenceSnapshotHash: draft.evidenceSnapshotHash, reviewerMembershipId: ctx.membershipId, decision, comment: dto.comment || null },
    });
    const next = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'QUEUED', REJECT: 'REJECTED' } as const;
    await tx.agentRun.update({
      where: { id: run.id },
      data: { status: next[decision], authSessionId: ctx.sessionId, reviewExpiresAt: null, ...(decision === 'REJECT' ? { completedAt: new Date() } : {}) },
    });
    await tx.agentThread.update({ where: { id: run.threadId }, data: { lastActivityAt: new Date() } });
    await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'AGENT_DRAFT_REVIEWED', resourceType: 'AgentRun', resourceId: run.id, metadata: { decision, draftVersion: draft.version } });
  }

  async review(ctx: AuthContext, runId: string, decision: AgentReviewDecision, dto: ReviewAgentDraftDto, idempotencyKey: string | undefined, requestId: string): Promise<AgentRunSummary> {
    const run = await this.own(ctx, runId, requestId);
    await this.assertPatient(ctx, run.thread.patientId, requestId);
    const reason = dto.comment ? personalDataReason(dto.comment) : null;
    if (reason) throw AgentErrors.requestRejected(reason);
    try {
      if (decision === 'REJECT') {
        // Graph를 다시 실행할 일이 없다. Checkpoint는 대화와 함께 지워진다
        await this.prisma.$transaction(async (tx) => {
          await this.decide(tx, ctx, run, decision, dto, requestId);
          await tx.agentRunArtifact.deleteMany({ where: { runId: run.id } });
        });
        this.metrics.agentReviews.inc({ decision });
        this.metrics.agentRunOutcomes.inc({ status: 'REJECTED', intent: run.intent ?? 'NONE' });
      } else {
        const { replayed } = await this.jobs.createAgentJob(ctx, {
          jobType: 'AGENT_WORKFLOW_RESUME',
          agentRunId: run.id,
          patientId: run.thread.patientId,
          inputPayload: { runId: run.id, decision, draftVersion: dto.draftVersion },
          idempotencyKey,
          requestId,
          prepare: (tx) => this.decide(tx, ctx, run, decision, dto, requestId),
        });
        if (!replayed) this.metrics.agentReviews.inc({ decision });
      }
    } catch (error) {
      if (isUniqueViolation(error)) throw AgentErrors.reviewConflict();
      throw error;
    }
    return this.getStatus(ctx, runId, requestId);
  }
}
