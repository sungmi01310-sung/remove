import { timingSafeEqual } from 'node:crypto';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import {
  AGENT_PERIODS,
  type AgentDraftContent,
  type AgentDraftRef,
  type AgentEvidence,
  type AgentRunContext,
  type AgentSkill,
  type AgentToolName,
  type AgentToolResult,
  type ConsentType,
} from '@remove/shared-types';
import { AuthErrors } from '../common/errors/auth-errors.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { SessionService } from '../auth/services/session.service.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { ClockService } from '../common/time/clock.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { AgentErrors } from './agent-errors.js';
import { AgentEvidenceService, consentRevision, scopeRefOf, type EvidenceScope } from './agent-evidence.service.js';
import { AgentToolsService, type ToolArgs, type ToolContext, type ToolOutput } from './agent-tools.service.js';
import { BASE_CONSENT, CITATION_TOOLS, hashOf, isOpen, isToolName, kstDate, MAX_DRAFT_VERSIONS, MAX_TOOL_CALLS, RUNNING_STATUSES, sha256, TOOL_POLICIES } from './agent.constants.js';
import type { AgentDraftDto, AgentEventsDto, AgentToolRunDto } from './dto/agent-gateway.dto.js';

type Tx = Prisma.TransactionClient;
interface StoredPlan {
  toolCalls: { toolName: AgentToolName; skill: AgentSkill }[];
}
interface StoredSummary {
  evidenceIds: string[];
  missing: AgentToolResult['missing'];
  excluded: Record<string, number>;
  limitations: string[];
}
const RUN_INCLUDE = { thread: true } satisfies Prisma.AgentRunInclude;
type Run = Prisma.AgentRunGetPayload<{ include: typeof RUN_INCLUDE }>;
export interface GatewayCredentials {
  capability: string | undefined;
  attemptId: string | undefined;
}
interface Authorized {
  run: Run;
  auth: AuthContext;
  scope: EvidenceScope;
  consents: Set<ConsentType>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVIDENCE_RE = /^E[0-9]{3,6}$/;
const MAX_CONTENT_BYTES = 256 * 1024;
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** 모델이 만든 인자는 정의된 항목만 형식을 확인해 받는다. 환자·기관·역할을 받는 자리는 없다. */
export function parseToolArguments(name: AgentToolName, raw: Record<string, unknown>): ToolArgs {
  const policy = TOOL_POLICIES[name];
  for (const key of Object.keys(raw)) if (!(policy.args as readonly string[]).includes(key)) throw AgentErrors.argumentInvalid('arguments');
  for (const key of policy.required) if (raw[key] === undefined) throw AgentErrors.argumentInvalid(key);
  const { period = 'LAST_30_DAYS', limit = Math.min(10, policy.maxLimit), query, citationId } = raw;
  if (!(AGENT_PERIODS as readonly unknown[]).includes(period)) throw AgentErrors.argumentInvalid('period');
  if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > policy.maxLimit) throw AgentErrors.argumentInvalid('limit');
  if (query !== undefined && (typeof query !== 'string' || query.trim().length < 2 || query.length > 200)) throw AgentErrors.argumentInvalid('query');
  if (citationId !== undefined && (typeof citationId !== 'string' || !EVIDENCE_RE.test(citationId))) throw AgentErrors.argumentInvalid('citationId');
  return { period: period as ToolArgs['period'], limit: limit as number, query: (query as string | undefined)?.trim(), citationId: citationId as string | undefined };
}

/**
 * AI 서버가 부르는 Clinical Tool Gateway.
 * 서비스 Token(Guard)만으로는 어떤 기록도 볼 수 없다. 매 호출마다 실행 시도 전용 권한 Token, 지금 실행 중인 작업, 로그인 세션,
 * 담당 관계, 동의를 DB에서 다시 확인하고, 환자·기관은 실행에 저장된 값만 쓴다.
 */
@Injectable()
export class AgentGatewayService {
  private readonly logger = new Logger('AgentGateway');

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly policy: PatientAccessPolicy,
    private readonly evidence: AgentEvidenceService,
    private readonly tools: AgentToolsService,
    private readonly clock: ClockService,
    private readonly metrics: MetricsService,
  ) {}

  /** 거부는 코드만 기록한다(Token·요청 내용 없음) */
  private deny(runId: string, error: AppException): AppException {
    this.metrics.agentAccessDenied.inc({ code: error.code });
    this.logger.warn({ message: 'agent_gateway_denied', runId, code: error.code });
    return error;
  }

  async authorize(runId: string, c: GatewayCredentials): Promise<Authorized> {
    const run = await this.prisma.agentRun.findUnique({ where: { id: runId }, include: RUN_INCLUDE });
    if (!run || !c.capability || c.capability.length > 128 || !run.capabilityHash || !run.capabilityExpiresAt) throw this.deny(runId, AgentErrors.contextInvalid());
    if (!sameHash(sha256(c.capability), run.capabilityHash) || run.capabilityExpiresAt.getTime() <= Date.now()) throw this.deny(runId, AgentErrors.contextInvalid());
    if (!c.attemptId || !UUID_RE.test(c.attemptId)) throw this.deny(runId, AgentErrors.contextInvalid());
    const job = await this.prisma.aIJob.findFirst({ where: { agentRunId: run.id, currentAttemptId: c.attemptId }, select: { status: true } });
    if (!job) throw this.deny(runId, AgentErrors.contextInvalid());
    if (!isOpen(run.status)) throw run.errorCode === 'AGENT_CONSENT_REVOKED' ? this.deny(runId, AgentErrors.consentRevoked()) : AgentErrors.cancelled();
    if (job.status !== 'RUNNING') throw AgentErrors.cancelled();

    const { thread } = run;
    let auth: AuthContext;
    try {
      auth = await this.sessions.resolveContext({ sid: run.authSessionId, sub: thread.userId, membershipId: thread.membershipId, organizationId: thread.organizationId, role: 'THERAPIST' });
    } catch (error) {
      if (error instanceof HttpException) throw this.deny(runId, AgentErrors.contextInvalid());
      throw error;
    }
    if (auth.role !== 'THERAPIST' || thread.status !== 'ACTIVE') throw this.deny(runId, AgentErrors.contextInvalid());
    let consents = new Set<ConsentType>();
    if (thread.patientId) {
      if (!(await this.policy.can(auth, thread.patientId, 'VIEW_CLINICAL'))) throw this.deny(runId, AgentErrors.contextInvalid());
      consents = await this.evidence.activeConsents(thread.organizationId, thread.patientId);
      if (!consents.has(BASE_CONSENT) || run.consentRevision !== consentRevision(consents)) throw this.deny(runId, AgentErrors.consentRevoked());
    }
    return { run, auth, consents, scope: { runId: run.id, organizationId: run.organizationId, patientId: thread.patientId, scopeRef: scopeRefOf(thread) } };
  }

  async context(runId: string, c: GatewayCredentials): Promise<AgentRunContext> {
    const { run, scope } = await this.authorize(runId, c);
    const change = await this.prisma.agentReview.findFirst({ where: { runId, decision: 'REQUEST_CHANGES' }, orderBy: { draftVersion: 'desc' }, select: { comment: true } });
    if (!run.requestText) throw this.deny(runId, AgentErrors.contextInvalid());
    return {
      runId: run.id,
      threadId: run.threadId,
      request: run.requestText,
      hasPatient: scope.patientId !== null,
      scopeRef: scope.scopeRef,
      today: kstDate(this.clock.now()),
      includeExperimental: run.includeExperimental,
      allowedSkills: scope.patientId ? ['PATIENT_RECORD', 'MOTION_ANALYSIS', 'CONSULTATION', 'KNOWLEDGE_RAG'] : ['KNOWLEDGE_RAG'],
      changeRequest: change?.comment ?? null,
      draftVersion: run.currentDraftVersion,
    };
  }

  /** 실행 행을 잠그고 아직 열려 있는지 확인한다. 취소된 뒤 늦게 온 기록은 남기지 않는다. */
  private async lockOpen(tx: Tx, runId: string): Promise<{ status: string; current_draft_version: number }> {
    const [row] = await tx.$queryRaw<{ status: string; current_draft_version: number }[]>`
      SELECT status::text AS status, current_draft_version FROM agent_runs WHERE id = ${runId}::uuid FOR UPDATE`;
    if (!row || !isOpen(row.status)) throw AgentErrors.cancelled();
    return row;
  }

  async events(runId: string, c: GatewayCredentials, dto: AgentEventsDto): Promise<{ accepted: number }> {
    const { scope } = await this.authorize(runId, c);
    const { plan } = dto;
    if (plan) {
      const allowed = (t: { toolName: string; skill: string }) => isToolName(t.toolName) && TOOL_POLICIES[t.toolName].skill === t.skill && (scope.patientId !== null || t.skill === 'KNOWLEDGE_RAG');
      if (plan.toolCalls.length > MAX_TOOL_CALLS || !plan.toolCalls.every(allowed)) throw this.deny(runId, AgentErrors.toolDenied());
    }
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockOpen(tx, runId);
      const data: Prisma.AgentRunUpdateInput = {};
      if (dto.status && (RUNNING_STATUSES as readonly string[]).includes(row.status)) data.status = dto.status;
      if (plan) {
        Object.assign(data, { intent: plan.intent, intentSource: plan.intentSource, route: plan.route });
        data.plan = JSON.parse(JSON.stringify(plan)) as Prisma.InputJsonValue;
      }
      if (Object.keys(data).length) await tx.agentRun.update({ where: { id: runId }, data });
      for (const s of dto.spans) {
        const { spanKey, ...rest } = s;
        const values = { ...rest, parentKey: s.parentKey ?? null };
        await tx.agentTraceSpan.upsert({ where: { runId_spanKey: { runId, spanKey } }, create: { runId, spanKey, ...values }, update: values });
      }
    });
    return { accepted: dto.spans.length };
  }

  // ── 조회 ─────────────────────────────────────────────

  async runTool(runId: string, c: GatewayCredentials, name: string, dto: AgentToolRunDto, requestId: string): Promise<AgentToolResult> {
    const a = await this.authorize(runId, c);
    if (!isToolName(name)) throw this.deny(runId, AgentErrors.toolNotFound());
    const planned = (a.run.plan as unknown as StoredPlan | null)?.toolCalls.some((t) => t.toolName === name) ?? false;
    if (!planned && !CITATION_TOOLS.has(name)) throw this.deny(runId, AgentErrors.toolDenied());
    if (!a.scope.patientId && TOOL_POLICIES[name].skill !== 'KNOWLEDGE_RAG') throw this.deny(runId, AgentErrors.toolDenied());
    const args = parseToolArguments(name, dto.arguments);
    const argumentsHash = hashOf(dto.arguments);
    const key = { runId_toolCallId: { runId, toolCallId: dto.toolCallId } };
    const prior = await this.prisma.agentToolExecution.findUnique({ where: key });
    if (prior && (prior.toolName !== name || prior.argumentsHash !== argumentsHash)) throw AgentErrors.argumentInvalid('toolCallId');
    if (prior?.status === 'SUCCEEDED') return this.replay(a.scope, dto.toolCallId, name, prior.resultSummary as unknown as StoredSummary);
    if (!prior && (await this.prisma.agentToolExecution.count({ where: { runId } })) >= MAX_TOOL_CALLS * (a.run.currentDraftVersion + 1)) throw this.deny(runId, AgentErrors.toolDenied());

    const startedAt = new Date();
    const t0 = performance.now();
    const record = async (tx: Tx, status: 'SUCCEEDED' | 'FAILED', extra: { errorCode?: string; resultCount?: number; resultSummary?: StoredSummary }) => {
      const data = {
        status,
        startedAt,
        durationMs: Math.round(performance.now() - t0),
        errorCode: extra.errorCode ?? null,
        resultCount: extra.resultCount ?? null,
        resultSummary: extra.resultSummary ? (extra.resultSummary as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      };
      await tx.agentToolExecution.upsert({
        where: key,
        create: { runId, toolCallId: dto.toolCallId, toolName: name, skill: TOOL_POLICIES[name].skill, argumentsHash, ...data },
        update: { ...data, attemptCount: { increment: 1 } },
      });
    };
    try {
      const { output, states, reused } = await this.query(name, a, args, requestId);
      const result = await this.prisma.$transaction(async (tx) => {
        await this.lockOpen(tx, runId);
        const items = reused ?? (await this.evidence.register(tx, a.scope, output.seeds, states));
        const summary: StoredSummary = { evidenceIds: items.map((e) => e.evidenceId), missing: output.missing, excluded: output.excluded, limitations: output.limitations };
        await record(tx, 'SUCCEEDED', { resultCount: items.length, resultSummary: summary });
        return { toolCallId: dto.toolCallId, toolName: name, evidence: items, missing: summary.missing, excluded: summary.excluded, limitations: summary.limitations, replayed: false };
      });
      this.metrics.agentToolCalls.inc({ tool: name, status: 'success' });
      return result;
    } catch (error) {
      const known = error instanceof AppException ? error : null;
      if (known?.code === 'AGENT_RUN_CANCELLED') throw known;
      this.metrics.agentToolCalls.inc({ tool: name, status: 'error' });
      await this.prisma.$transaction((tx) => record(tx, 'FAILED', { errorCode: known?.code ?? 'AGENT_TOOL_FAILED' })).catch(() => undefined);
      if (known) throw known;
      this.logger.error({ message: 'agent_tool_failed', runId, tool: name, error: error instanceof Error ? error.name : 'unknown' });
      throw AgentErrors.toolUnavailable();
    } finally {
      this.metrics.agentToolDuration.observe({ tool: name }, (performance.now() - t0) / 1000);
    }
  }

  private async query(name: AgentToolName, a: Authorized, args: ToolArgs, requestId: string): Promise<{ output: ToolOutput; states: (string | null)[]; reused: AgentEvidence[] | null }> {
    const none = (limitations: string[]): ToolOutput => ({ seeds: [], missing: [], excluded: {}, limitations });
    const lacking = TOOL_POLICIES[name].consents.filter((x) => !a.consents.has(x));
    if (lacking.length) return { output: none(lacking.map((x) => `CONSENT_NOT_GRANTED_${x}`)), states: [], reused: null };
    const ctx: ToolContext = { ...a.scope, threadId: a.run.threadId, now: this.clock.now(), includeExperimental: a.run.includeExperimental, requestId };
    if (name === 'get_consultation_record_evidence' || name === 'get_knowledge_citation') {
      const [found] = await this.evidence.resolve(a.scope, [args.citationId!]);
      const types = name === 'get_knowledge_citation' ? ['KNOWLEDGE_DOCUMENT'] : ['REVIEWED_TRANSCRIPT', 'CONFIRMED_SOAP'];
      const ok = found?.evidence && types.includes(found.evidence.type);
      return { output: none(ok ? [] : ['CITATION_UNAVAILABLE']), states: [], reused: ok ? [found.evidence!] : [] };
    }
    if (name === 'search_knowledge') {
      const output = await this.tools.searchKnowledge(ctx, args);
      return { output, states: await this.evidence.statesOf(output.seeds, a.scope, this.prisma), reused: null };
    }
    return this.prisma.$transaction(
      async (tx) => {
        const output = await this.tools.read(name, tx, ctx, args);
        return { output, states: await this.evidence.statesOf(output.seeds, a.scope, tx), reused: null };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 12_000 },
    );
  }

  /** 같은 호출이 다시 오면 저장된 결과를 돌려준다. 그사이 바뀌거나 볼 수 없게 된 근거는 뺀다. */
  private async replay(scope: EvidenceScope, toolCallId: string, toolName: AgentToolName, s: StoredSummary): Promise<AgentToolResult> {
    const states = await this.evidence.resolve(scope, s.evidenceIds);
    const usable = states.flatMap((x) => (x.evidence ? [x.evidence] : []));
    const gone = s.evidenceIds.length - usable.length;
    this.metrics.agentToolCalls.inc({ tool: toolName, status: 'replayed' });
    return { toolCallId, toolName, evidence: usable, missing: s.missing, excluded: gone ? { ...s.excluded, SOURCE_CHANGED: gone } : s.excluded, limitations: s.limitations, replayed: true };
  }

  async resolveEvidence(runId: string, c: GatewayCredentials, ids: string[]): Promise<{ evidence: AgentEvidence[]; unavailable: Record<string, 'STALE' | 'REVOKED'> }> {
    const { scope } = await this.authorize(runId, c);
    const states = await this.evidence.resolve(scope, ids);
    const known = new Map(states.map((s) => [s.row.evidenceId, s]));
    const unavailable: Record<string, 'STALE' | 'REVOKED'> = {};
    for (const id of ids) {
      const s = known.get(id)?.state;
      if (s !== 'CURRENT') unavailable[id] = s ?? 'REVOKED';
    }
    return { evidence: states.flatMap((s) => (s.evidence ? [s.evidence] : [])), unavailable };
  }

  // ── 중간 산출물·초안 ─────────────────────────────────

  async putArtifact(runId: string, c: GatewayCredentials, key: string, content: Record<string, unknown>): Promise<{ sha256: string }> {
    await this.authorize(runId, c);
    if (JSON.stringify(content).length > MAX_CONTENT_BYTES) throw AgentErrors.argumentInvalid('content');
    const data = { sha256: hashOf(content), content: content as Prisma.InputJsonValue };
    await this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, runId);
      await tx.agentRunArtifact.upsert({ where: { runId_key: { runId, key } }, create: { runId, key, ...data }, update: data });
    });
    return { sha256: data.sha256 };
  }

  async getArtifact(runId: string, c: GatewayCredentials, key: string): Promise<{ content: unknown; sha256: string }> {
    await this.authorize(runId, c);
    const row = await this.prisma.agentRunArtifact.findUnique({ where: { runId_key: { runId, key } }, select: { content: true, sha256: true } });
    if (!row) throw AuthErrors.notFound();
    return row;
  }

  async createDraft(runId: string, c: GatewayCredentials, dto: AgentDraftDto): Promise<AgentDraftRef> {
    await this.authorize(runId, c);
    const content = JSON.parse(JSON.stringify(dto.content)) as AgentDraftContent;
    if (JSON.stringify(content).length > MAX_CONTENT_BYTES) throw AgentErrors.argumentInvalid('content');
    const cited = content.sections.flatMap((s) => s.claims.flatMap((x) => x.evidenceIds));
    const ids = [...new Set(dto.evidenceIds)].toSorted();
    // 인용한 근거와 신고한 근거가 정확히 같아야 한다
    if ([...new Set(cited)].toSorted().join() !== ids.join()) throw AgentErrors.argumentInvalid('evidenceIds');
    const ref = (d: { id: string; version: number; contentSha256: string; evidenceSnapshotHash: string }): AgentDraftRef => ({ draftId: d.id, version: d.version, contentSha256: d.contentSha256, evidenceSnapshotHash: d.evidenceSnapshotHash });
    const { draft, created } = await this.prisma.$transaction(async (tx) => {
      const row = await this.lockOpen(tx, runId);
      if (row.current_draft_version > 0) {
        const current = await tx.agentDraft.findUniqueOrThrow({ where: { runId_version: { runId, version: row.current_draft_version } }, include: { reviews: { select: { id: true } } } });
        // 저장 직후 중단돼 다시 온 요청: 아직 검토하지 않은 초안을 그대로 쓴다
        if (!current.reviews.length) return { draft: current, created: false };
      }
      const version = row.current_draft_version + 1;
      if (version > MAX_DRAFT_VERSIONS) throw AgentErrors.toolDenied();
      const evidence = await tx.agentEvidenceReference.findMany({ where: { runId, evidenceId: { in: ids } }, select: { evidenceId: true, contentHash: true, sourceState: true } });
      if (evidence.length !== ids.length) throw AgentErrors.argumentInvalid('evidenceIds');
      const made = await tx.agentDraft.create({
        data: {
          runId,
          version,
          schemaVersion: content.schemaVersion,
          outputType: content.outputType,
          content: content as unknown as Prisma.InputJsonValue,
          contentSha256: hashOf(content),
          evidenceSnapshotHash: this.evidence.snapshotHash(evidence),
        },
      });
      await tx.agentRun.update({ where: { id: runId }, data: { currentDraftVersion: version } });
      return { draft: made, created: true };
    });
    if (created) for (const r of content.removedClaims) for (const reason of r.reasons) this.metrics.agentRemovedClaims.inc({ reason: /^[A-Z_]{2,40}$/.test(reason) ? reason : 'OTHER' });
    return ref(draft);
  }
}
