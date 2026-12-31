import { randomUUID } from 'node:crypto';
import type { AgentDraftContent, AgentDraftRef, AgentEvidence, AgentExecuteRequest, AgentExecuteResponse, AgentIntent, AgentToolName, AgentToolResult } from '@remove/shared-types';
import { AGENT_GRAPH_VERSION, AGENT_TOOL_SKILLS } from '@remove/shared-types';
import request from 'supertest';
import { COPILOT_CONSENTS, syntheticRecords } from '../../prisma/synthetic-records.js';
import { AgentJobHandler } from '../../src/agent/agent-job.handler.js';
import { AppConfigService } from '../../src/config/app-config.service.js';
import { ConsentPolicy } from '../../src/consents/consent.policy.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import type { AiIntegrationService } from '../../src/integrations/ai/ai-integration.service.js';
import { AiServerError } from '../../src/integrations/ai/ai-integration.types.js';
import { AiIntegrationService as AiToken } from '../../src/integrations/ai/ai-integration.service.js';
import { KnowledgeJobHandler } from '../../src/knowledge/knowledge-job.handler.js';
import { MetricsService } from '../../src/metrics/metrics.service.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { AnalysisProcessor } from '../../src/worker/analysis.processor.js';
import { FakeKnowledgeAi, MemStorage } from '../knowledge/helpers.js';
import { publisherWith, recordingQueue } from '../pipeline/helpers.js';
import { as, createApp, fixtures, setTestEnv, type Client, type TestApp } from '../pose/helpers.js';

export { daysAgo } from '../../prisma/synthetic-records.js';
export { Client, setTestEnv } from '../pose/helpers.js';

/** 테스트 전용 값(실제 비밀 아님) */
export const GATEWAY_TOKEN = 'test-only-agent-gateway-token-0123456789abcdef';
export const setAgentEnv = (over: Record<string, string> = {}) =>
  setTestEnv({ AGENT_ENABLED: 'true', AGENT_GATEWAY_TOKEN: GATEWAY_TOKEN, KNOWLEDGE_ENABLED: 'true', AGENT_REQUESTS_PER_MINUTE: '1000', AGENT_MAX_ACTIVE_RUNS: '10', ...over });

/** AI 서버 자리에서 실제 Gateway HTTP API를 부르는 클라이언트 */
export class Gateway {
  evidence = new Map<string, AgentEvidence>();
  constructor(
    private readonly t: TestApp,
    readonly req: AgentExecuteRequest,
    private readonly token = GATEWAY_TOKEN,
  ) {}
  async call(method: 'get' | 'post' | 'put', path: string, body?: object, headers: Record<string, string> = {}) {
    let r = request(this.t.app.getHttpServer())
      [method](`/api/v1/internal/agent/runs/${this.req.runId}${path}`)
      .set({ Authorization: `Bearer ${this.token}`, 'x-agent-capability': this.req.capabilityToken, 'x-agent-attempt': this.req.attemptId, ...headers });
    if (body) r = r.send(body);
    return r;
  }
  /** 거부되면 실제 AI 서버처럼 그 코드로 실행을 끝낸다 */
  private async must<T>(method: 'get' | 'post' | 'put', path: string, body?: object): Promise<T> {
    const r = await this.call(method, path, body);
    if (r.status !== 200) throw new AiServerError('UNEXPECTED_RESPONSE', r.status, r.body.error?.code as string, false);
    return r.body.data as T;
  }
  context = () => this.must<Record<string, unknown>>('get', '/context');
  plan = (intent: AgentIntent, tools: AgentToolName[], extra: object = {}) =>
    this.must('post', '/events', { status: 'EXECUTING', spans: [], plan: { intent, intentSource: 'RULE', route: 'FAST_PATH', period: 'LAST_30_DAYS', outputType: 'RECORD_SUMMARY', toolCalls: tools.map((toolName) => ({ toolName, skill: AGENT_TOOL_SKILLS[toolName] })), ...extra } });
  async tool(name: AgentToolName, args: object = {}, toolCallId = `v1.${name}`): Promise<AgentToolResult> {
    const r = await this.must<AgentToolResult>('post', `/tools/${name}`, { toolCallId, arguments: args });
    for (const e of r.evidence) this.evidence.set(e.evidenceId, e);
    return r;
  }
  /** 확정할 초안. 실제 AI 서버는 Checkpoint에 둔 참조를 쓴다 */
  async currentDraft(): Promise<AgentDraftRef> {
    const d = await this.t.prisma.agentDraft.findFirstOrThrow({ where: { runId: this.req.runId }, orderBy: { version: 'desc' } });
    return { draftId: d.id, version: d.version, contentSha256: d.contentSha256, evidenceSnapshotHash: d.evidenceSnapshotHash };
  }
  rawTool = (name: string, args: object = {}, toolCallId = `v1.${name}`) => this.call('post', `/tools/${name}`, { toolCallId, arguments: args });
  draft = (content: AgentDraftContent) => this.must<AgentDraftRef>('post', '/drafts', { content, evidenceIds: [...new Set(content.sections.flatMap((s) => s.claims.flatMap((c) => c.evidenceIds)))] });
}

export function draftContent(evidence: AgentEvidence[], over: Partial<AgentDraftContent> = {}): AgentDraftContent {
  return {
    schemaVersion: '1.0', outputType: 'RECORD_SUMMARY', title: '기록 정리', period: null,
    sections: [{ type: 'RECORD_OVERVIEW', claims: evidence.map((e, i) => ({ claimId: `c${i + 1}`, text: `${e.label} ${e.value ?? e.quote ?? ''}`.trim(), evidenceIds: [e.evidenceId], origin: 'RULE', verification: 'SUPPORTED_BY_REFERENCE', flags: [] })) }],
    missingRecords: [], measurementLimitations: [], conflicts: [], toolFailures: [], excluded: {}, removedClaims: [], notice: null, reviewRequired: false, ...over,
  };
}

export function response(req: AgentExecuteRequest, over: Partial<AgentExecuteResponse> = {}): AgentExecuteResponse {
  return {
    schemaVersion: '1.0', runId: req.runId, threadId: req.threadId, graphVersion: AGENT_GRAPH_VERSION, status: 'COMPLETED', outcome: 'ANSWERED', errorCode: null, intent: 'POSTURE_COMPARISON', intentSource: 'RULE', route: 'FAST_PATH',
    draft: null, usage: { graphSteps: 8, toolCalls: 1, llmCalls: 0, schemaRetries: 0, repairs: 0, promptTokens: null, completionTokens: null, llmMs: 0 }, promptHashes: {}, provider: null, ...over,
  };
}

type Script = (gw: Gateway, req: AgentExecuteRequest) => Promise<unknown>;

/**
 * AI 서버 호출만 대신한다. 정해 둔 순서(script)로 실제 Gateway HTTP API를 부르므로 권한·조회·저장은 모두 실제 코드와 DB다.
 * 실제 LangGraph와의 연결은 Playwright(copilot)와 evaluation/agent에서 확인한다.
 */
export class FakeAi extends FakeKnowledgeAi {
  t!: TestApp;
  script: Script = async (_gw, req) => response(req, { status: 'FAILED', outcome: null, errorCode: 'AGENT_PLAN_INVALID', intent: null, intentSource: null, route: null });
  executed: AgentExecuteRequest[] = [];
  deletedThreads: string[][] = [];
  deleteFails = false;
  override async request(url: string, o: { body?: unknown; signal?: AbortSignal } = {}): Promise<never> {
    if (url === '/internal/v1/agent/execute') {
      const req = o.body as AgentExecuteRequest;
      this.executed.push(req);
      return { data: await this.script(new Gateway(this.t, req), req) } as never;
    }
    if (url === '/internal/v1/agent/threads/delete') {
      if (this.deleteFails) throw new AiServerError('CONNECTION_FAILED');
      this.deletedThreads.push((o.body as { threadIds: string[] }).threadIds);
      return { data: { deleted: 1 } } as never;
    }
    if (url === '/internal/v1/agent/status') throw new AiServerError('CONNECTION_FAILED');
    return (await super.request(url, o)) as never;
  }
}

export type AgentApp = TestApp & { ai: FakeAi; storage: MemStorage; processor: () => AnalysisProcessor; handler: AgentJobHandler };

export async function createAgentApp(): Promise<AgentApp> {
  const storage = new MemStorage();
  const ai = new FakeAi(storage);
  const t = await createApp((b) => b.overrideProvider(StorageService).useValue(storage).overrideProvider(AiToken).useValue(ai));
  ai.t = t;
  // supertest가 요청마다 임시 포트를 열고 닫지 않게 한 번만 연다
  await t.app.listen(0, '127.0.0.1');
  const get = <T>(token: new (...a: never[]) => T) => t.app.get<T>(token as never, { strict: false });
  const db = get(PrismaService);
  const handler = get(AgentJobHandler);
  return Object.assign(t, {
    storage,
    ai,
    handler,
    processor: () => new AnalysisProcessor(db, ai as unknown as AiIntegrationService, new ConsentPolicy(db), get(AppConfigService), new MetricsService(), storage as unknown as StorageService, get(KnowledgeJobHandler), handler),
  });
}

export async function publish(t: AgentApp) {
  const q = { main: recordingQueue(), speech: recordingQueue(), llm: recordingQueue(), knowledge: recordingQueue(), agent: recordingQueue() };
  await publisherWith(t.prisma).publishBatch(q.main.queue, q.speech.queue, q.llm.queue, q.knowledge.queue, q.agent.queue);
  return q;
}

/** 이 실행의 가장 최근 작업을 Worker 코드로 처리한다 */
export async function work(t: AgentApp, runId: string): Promise<string> {
  await publish(t);
  const row = await t.prisma.aIJob.findFirstOrThrow({ where: { agentRunId: runId }, orderBy: { createdAt: 'desc' } });
  return t
    .processor()
    .process({ aiJobId: row.id, organizationId: row.organizationId, requestId: null, schemaVersion: '1.0' })
    .catch((e: Error) => `error:${e.message}`);
}

export const idem = () => ({ headers: { 'Idempotency-Key': randomUUID() } });

/** 조회 하나 → 초안 → 완료(또는 검토 대기). 재개하면 승인은 확정, 수정 요청은 다시 조회해 새 초안을 만든다 */
export function simpleScript(tools: [AgentToolName, object?][], o: { review?: boolean; intent?: AgentIntent } = {}): Script {
  const intent = o.intent ?? (o.review ? 'PREPARE_CONSULTATION' : 'POSTURE_COMPARISON');
  return async (gw, req) => {
    const ctx = await gw.context();
    const version = (ctx.draftVersion as number) + 1;
    if (req.resume?.decision === 'APPROVE') {
      const d = await gw.currentDraft();
      return response(req, { intent, draft: d });
    }
    await gw.plan(intent, tools.map(([n]) => n));
    for (const [n, a] of tools) await gw.tool(n, a ?? {}, `v${version}.${n}`);
    const draft = await gw.draft(draftContent([...gw.evidence.values()], { reviewRequired: o.review ?? false }));
    return response(req, { intent, status: o.review ? 'WAITING_FOR_REVIEW' : 'COMPLETED', draft });
  };
}

/** 기관 A(치료사 2, 환자 2, 관리자) / 기관 B(치료사·환자). lead가 p1 담당, 표준 기록과 동의가 있다 */
export async function world(t: AgentApp) {
  const f = fixtures(t.prisma);
  const a = await f.org();
  const b = await f.org();
  const m = {
    admin: await f.member(a.id, 'ADMIN'),
    lead: await f.member(a.id, 'THERAPIST'),
    other: await f.member(a.id, 'THERAPIST'),
    p1: await f.member(a.id, 'PATIENT'),
    p2: await f.member(a.id, 'PATIENT'),
    bLead: await f.member(b.id, 'THERAPIST'),
    bPatient: await f.member(b.id, 'PATIENT'),
  };
  await f.assign(a.id, m.lead.therapistId!, m.p1.patientId!);
  await f.assign(a.id, m.other.therapistId!, m.p2.patientId!);
  await f.assign(b.id, m.bLead.therapistId!, m.bPatient.patientId!);
  const recordsOf = (p: keyof typeof m, th: keyof typeof m) =>
    syntheticRecords(t.prisma, { organizationId: m[p].organizationId, patientId: m[p].patientId!, therapist: { membershipId: m[th].membershipId, therapistId: m[th].therapistId!, userId: m[th].user.id } });
  const records = { p1: recordsOf('p1', 'lead'), p2: recordsOf('p2', 'other'), b: recordsOf('bPatient', 'bLead') };
  for (const r of Object.values(records)) await r.consent(...COPILOT_CONSENTS);
  const c = {} as Record<keyof typeof m, Client>;
  for (const k of Object.keys(m) as (keyof typeof m)[]) c[k] = await as(t, m[k].email);

  const thread = async (who: Client, patientId: string | null = m.p1.patientId) => {
    const r = await who.post('/agent/threads', { patientId });
    if (r.status !== 201) throw new Error(`thread ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data.id as string;
  };
  const run = async (who: Client, threadId: string, text = '최근 두 번의 자세 측정값을 비교해 줘.') => {
    const r = await who.post('/agent/runs', { threadId, request: text }, idem());
    if (r.status !== 202) throw new Error(`run ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data.runId as string;
  };
  /** 새 대화에서 실행까지 */
  const start = async (who: Client = c.lead, patientId: string | null = m.p1.patientId, text?: string) => run(who, await thread(who, patientId), text);
  const revoke = (patient: 'p1' | 'p2', consentType: string) => t.prisma.consent.updateMany({ where: { patientId: m[patient].patientId!, consentType: consentType as never, status: 'GRANTED' }, data: { status: 'REVOKED', revokedAt: new Date() } });
  /** 검토 화면에서 본 초안의 식별값 */
  const seen = async (who: Client, runId: string) => {
    const r = await who.get(`/agent/runs/${runId}/review`);
    if (r.status !== 200) throw new Error(`review ${r.status} ${JSON.stringify(r.body)}`);
    const d = r.body.data.draft;
    return { draftVersion: d.version as number, draftContentHash: d.contentSha256 as string, evidenceSnapshotHash: d.evidenceSnapshotHash as string };
  };
  return { f, a, b, m, c, records, thread, run, start, revoke, seen };
}
export type World = Awaited<ReturnType<typeof world>>;
