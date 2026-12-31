import { randomUUID } from 'node:crypto';
import { AiServerError } from '../../src/integrations/ai/ai-integration.types.js';
import { createAgentApp, draftContent, publish, response, setAgentEnv, simpleScript, work, world, type AgentApp, type World } from './helpers.js';

setAgentEnv();
let t: AgentApp;
let w: World;
const REVIEW = simpleScript([['get_patient_record_summary'], ['get_confirmed_soap_notes']], { review: true });
const run = (id: string) => t.prisma.agentRun.findUniqueOrThrow({ where: { id } });
const tools = (runId: string) => t.prisma.agentToolExecution.count({ where: { runId } });

beforeAll(async () => {
  t = await createAgentApp();
  w = await world(t);
  await w.records.p1.standard();
});
afterAll(() => t.close());
/** 검토를 기다리는 실행 하나 */
async function waiting() {
  t.ai.script = REVIEW;
  const runId = await w.start();
  expect(await work(t, runId)).toBe('succeeded');
  return runId;
}

describe('요청 → 완료', () => {
  it('전용 Queue로 보내고, 끝나면 확정 결과와 감사 기록이 남는다', async () => {
    t.ai.script = simpleScript([['compare_posture_results']]);
    const runId = await w.start();
    expect((await w.c.lead.get(`/agent/runs/${runId}/result`)).status).toBe(409);
    const q = await publish(t);
    expect([q.agent.added.length, q.main.added.length, q.llm.added.length]).toEqual([1, 0, 0]);
    expect(JSON.stringify(q.agent.added)).not.toContain('자세');
    expect(await work(t, runId)).toBe('succeeded');
    const r = (await w.c.lead.get(`/agent/runs/${runId}/result`)).body.data;
    expect(r.content.sections[0].claims.length).toBeGreaterThan(0);
    expect(r.evidence.every((e: { state: string; scopeRef?: string }) => e.state === 'CURRENT' && e.scopeRef === undefined)).toBe(true);
    const audits = await t.prisma.auditLog.findMany({ where: { resourceId: runId }, orderBy: { createdAt: 'asc' } });
    expect(audits.map((a) => a.action)).toEqual(['AGENT_RUN_REQUESTED', 'AGENT_RUN_STATUS_CHANGED', 'AGENT_RESULT_VIEWED']);
    // 끝난 실행에는 권한 Token 해시도 남지 않는다
    expect(await run(runId)).toMatchObject({ status: 'COMPLETED', capabilityHash: null, capabilityExpiresAt: null });
  });

  it('요청 문장의 환자 이름은 저장하지 않고, 식별정보가 있으면 거부한다', async () => {
    t.ai.script = simpleScript([['get_patient_context']]);
    const threadId = await w.thread(w.c.lead);
    const runId = await w.run(w.c.lead, threadId, '테스트 환자 기록을 정리해 줘.');
    expect((await run(runId)).requestText).toBe('환자 기록을 정리해 줘.');
    await work(t, runId);
    const r = await w.c.lead.post('/agent/runs', { threadId, request: '010-1234-5678 환자 기록 정리' });
    expect([r.status, r.body.error.code]).toEqual([422, 'AGENT_REQUEST_REJECTED']);
    expect(JSON.stringify(r.body)).not.toContain('1234');
  });

  it('같은 Idempotency-Key로 다시 보내면 새로 만들지 않고, 진행 중이면 다른 요청을 받지 않는다', async () => {
    const threadId = await w.thread(w.c.lead);
    const headers = { 'Idempotency-Key': randomUUID() };
    const body = { threadId, request: '자세 측정값을 비교해 줘.' };
    const [a, b] = await Promise.all([w.c.lead.post('/agent/runs', body, { headers }), w.c.lead.post('/agent/runs', body, { headers })]);
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(a.body.data.runId).toBe(b.body.data.runId);
    expect([a.body.data.replayed, b.body.data.replayed].toSorted((x, y) => Number(x) - Number(y))).toEqual([false, true]);
    const other = await w.c.lead.post('/agent/runs', body, { headers: { 'Idempotency-Key': randomUUID() } });
    expect([other.status, other.body.error.code]).toEqual([409, 'AGENT_RUN_IN_PROGRESS']);
    expect(await t.prisma.agentRun.count({ where: { threadId } })).toBe(1);
    await w.c.lead.post(`/agent/runs/${a.body.data.runId}/cancel`);
  });
});

describe('사람 검토', () => {
  it('검토를 기다리는 동안 Worker를 잡지 않고, 승인하면 본 초안 그대로 확정한다', async () => {
    const runId = await waiting();
    expect(await run(runId)).toMatchObject({ status: 'WAITING_FOR_REVIEW', resultDraftId: null });
    expect(await t.prisma.aIJob.count({ where: { agentRunId: runId, status: 'SUCCEEDED' } })).toBe(1);
    expect((await w.c.lead.get(`/agent/runs/${runId}/result`)).status).toBe(409);
    const before = await tools(runId);
    const approve = await w.c.lead.post(`/agent/runs/${runId}/review/approve`, await w.seen(w.c.lead, runId));
    expect([approve.status, approve.body.data.status]).toEqual([202, 'APPROVED']);
    expect(await work(t, runId)).toBe('succeeded');
    expect(t.ai.executed.at(-1)).toMatchObject({ mode: 'RESUME', resume: { decision: 'APPROVE', draftVersion: 1 } });
    expect(await run(runId)).toMatchObject({ status: 'COMPLETED' });
    expect(await tools(runId)).toBe(before);
    expect((await w.c.lead.get(`/agent/runs/${runId}/result`)).status).toBe(200);
  });

  it('수정 요청은 새 초안을 만들고 이전 초안을 보존한다', async () => {
    const runId = await waiting();
    const seen = await w.seen(w.c.lead, runId);
    expect((await w.c.lead.post(`/agent/runs/${runId}/review/request-changes`, seen)).status).toBe(400);
    let change: unknown;
    t.ai.script = async (gw, req) => {
      change = (await gw.context()).changeRequest;
      return REVIEW(gw, req);
    };
    const r = await w.c.lead.post(`/agent/runs/${runId}/review/request-changes`, { ...seen, comment: '최근 일지만 넣어 줘.' });
    expect([r.status, r.body.data.status]).toEqual([202, 'QUEUED']);
    expect(await work(t, runId)).toBe('succeeded');
    expect(change).toBe('최근 일지만 넣어 줘.');
    expect(await run(runId)).toMatchObject({ status: 'WAITING_FOR_REVIEW', currentDraftVersion: 2 });
    expect(await t.prisma.agentDraft.count({ where: { runId } })).toBe(2);
    // 이전 화면에서 누른 승인은 새 초안을 확정하지 못한다
    const stale = await w.c.lead.post(`/agent/runs/${runId}/review/approve`, seen);
    expect([stale.status, stale.body.error.code]).toEqual([409, 'AGENT_REVIEW_CONFLICT']);
    // 세 번째 초안까지만 만든다
    await w.c.lead.post(`/agent/runs/${runId}/review/request-changes`, { ...(await w.seen(w.c.lead, runId)), comment: '다시 정리해 줘.' });
    expect(await work(t, runId)).toBe('succeeded');
    const last = await w.c.lead.post(`/agent/runs/${runId}/review/request-changes`, { ...(await w.seen(w.c.lead, runId)), comment: '또 다시.' });
    expect([last.status, last.body.error.code]).toEqual([409, 'AGENT_INVALID_STATE']);
    const detail = (await w.c.lead.get(`/agent/runs/${runId}`)).body.data;
    expect(detail.reviews.map((x: { decision: string; draftVersion: number }) => [x.decision, x.draftVersion])).toEqual([['REQUEST_CHANGES', 1], ['REQUEST_CHANGES', 2]]);
  });

  it('반려하면 작업 없이 끝나고 다시 열 수 없다', async () => {
    const runId = await waiting();
    const seen = await w.seen(w.c.lead, runId);
    const r = await w.c.lead.post(`/agent/runs/${runId}/review/reject`, seen);
    expect([r.status, r.body.data.status]).toEqual([200, 'REJECTED']);
    expect(await t.prisma.aIJob.count({ where: { agentRunId: runId } })).toBe(1);
    expect((await w.c.lead.post(`/agent/runs/${runId}/review/approve`, seen)).status).toBe(409);
    expect((await w.c.lead.get(`/agent/runs/${runId}/result`)).status).toBe(409);
  });

  it('검토 기한이 지나면 만료되고 승인할 수 없다', async () => {
    const runId = await waiting();
    const seen = await w.seen(w.c.lead, runId);
    await t.prisma.agentRun.update({ where: { id: runId }, data: { reviewExpiresAt: new Date(Date.now() - 1000) } });
    expect((await w.c.lead.get(`/agent/runs/${runId}/review`)).body.data).toMatchObject({ approvable: false, blockedReason: 'AGENT_REVIEW_EXPIRED' });
    expect((await w.c.lead.post(`/agent/runs/${runId}/review/approve`, seen)).status).toBe(409);
    expect((await t.handler.reconcile()).expired).toBe(1);
    expect(await run(runId)).toMatchObject({ status: 'EXPIRED', errorCode: 'AGENT_REVIEW_EXPIRED' });
  });

  it('AI 서버가 승인 없이 확정했다고 답해도 저장하지 않는다', async () => {
    t.ai.script = async (gw, req) => {
      await gw.plan('SOAP_SUMMARY', ['get_confirmed_soap_notes']);
      await gw.tool('get_confirmed_soap_notes');
      return response(req, { intent: 'SOAP_SUMMARY', draft: await gw.draft(draftContent([...gw.evidence.values()], { reviewRequired: true })) });
    };
    const runId = await w.start();
    expect(await work(t, runId)).toBe('error:AGENT_REVIEW_CONFLICT');
    expect(await run(runId)).toMatchObject({ status: 'FAILED', resultDraftId: null });
  });
});

describe('장애·재시도', () => {
  it('일시 오류는 다시 시도하고, 이미 성공한 조회와 초안은 중복되지 않는다', async () => {
    const ok = simpleScript([['get_posture_results']]);
    let first = true;
    let replayed: boolean | undefined;
    t.ai.script = async (gw, req) => {
      if (first) {
        first = false;
        await ok(gw, req);
        throw new AiServerError('CONNECTION_FAILED');
      }
      await gw.plan('POSTURE_COMPARISON', ['get_posture_results']);
      replayed = (await gw.tool('get_posture_results')).replayed;
      return response(req, { draft: await gw.draft(draftContent([...gw.evidence.values()])) });
    };
    const runId = await w.start();
    expect(await work(t, runId)).toMatch(/^error:/);
    expect((await run(runId)).status).toBe('EXECUTING');
    expect(await work(t, runId)).toBe('succeeded');
    expect(replayed).toBe(true);
    expect([await tools(runId), await t.prisma.agentDraft.count({ where: { runId } })]).toEqual([1, 1]);
    // 시도마다 새 권한 Token을 쓴다
    const [x, y] = t.ai.executed.slice(-2);
    expect(x!.capabilityToken).not.toBe(y!.capabilityToken);
    expect(x!.attemptId).not.toBe(y!.attemptId);
  });

  it('실패 코드는 고정 문구로 보여 주고 초안을 확정하지 않는다', async () => {
    t.ai.script = async (_gw, req) => response(req, { status: 'FAILED', outcome: null, errorCode: 'AGENT_BUDGET_EXCEEDED' });
    const runId = await w.start();
    expect(await work(t, runId)).toBe('error:AGENT_BUDGET_EXCEEDED');
    expect((await w.c.lead.get(`/agent/runs/${runId}/status`)).body.data).toMatchObject({ status: 'FAILED', errorCode: 'AGENT_BUDGET_EXCEEDED', errorMessage: expect.stringContaining('처리 한도') });
  });

  it('계약과 다른 응답·다른 실행의 응답은 저장하지 않는다', async () => {
    for (const bad of [(r: object) => ({ ...r, extra: 1 }), (r: object) => ({ ...r, runId: randomUUID() }), (r: object) => ({ ...r, graphVersion: '9.9.9' })]) {
      t.ai.script = async (gw, req) => bad((await simpleScript([['get_patient_context']])(gw, req)) as object);
      const runId = await w.start();
      for (let i = 0; i < 3; i += 1) await work(t, runId);
      expect(await run(runId)).toMatchObject({ status: 'FAILED', resultDraftId: null });
    }
  });

  it('작업이 끝났는데 열려 있는 실행을 정리한다', async () => {
    const runId = await w.start();
    const at = new Date(Date.now() - 120_000);
    await t.prisma.aIJob.updateMany({ where: { agentRunId: runId }, data: { status: 'CANCELLED', cancelledAt: at, finishedAt: at } });
    expect((await t.handler.reconcile()).interrupted).toBe(1);
    expect(await run(runId)).toMatchObject({ status: 'CANCELLED' });
  });
});

describe('취소·삭제(시나리오 G)', () => {
  it('실행 중 취소하면 다음 조회부터 막히고 늦게 온 결과를 저장하지 않는다', async () => {
    let codes: unknown[] = [];
    t.ai.script = async (gw, req) => {
      await gw.plan('COMBINED_REVIEW', ['get_posture_results', 'get_gait_results']);
      await gw.tool('get_posture_results');
      expect((await w.c.lead.post(`/agent/runs/${req.runId}/cancel`)).body.data.status).toBe('CANCELLED');
      const late = await gw.rawTool('get_gait_results');
      const draft = await gw.call('post', '/drafts', { content: draftContent([...gw.evidence.values()]), evidenceIds: [...gw.evidence.keys()] });
      codes = [late.body.error.code, draft.body.error.code];
      return response(req, { draft: { draftId: randomUUID(), version: 1, contentSha256: 'a'.repeat(64), evidenceSnapshotHash: 'b'.repeat(64) } });
    };
    const runId = await w.start();
    expect(await work(t, runId)).toBe('cancelled');
    expect(codes).toEqual(['AGENT_RUN_CANCELLED', 'AGENT_RUN_CANCELLED']);
    expect(await run(runId)).toMatchObject({ status: 'CANCELLED', resultDraftId: null });
    expect([await tools(runId), await t.prisma.agentDraft.count({ where: { runId } })]).toEqual([1, 0]);
    // 다시 눌러도 같은 결과
    expect((await w.c.lead.post(`/agent/runs/${runId}/cancel`)).status).toBe(200);
  });

  it('시작 전 취소하면 실행하지 않고, 끝난 실행은 취소할 수 없다', async () => {
    const runId = await w.start();
    const n = t.ai.executed.length;
    await w.c.lead.post(`/agent/runs/${runId}/cancel`);
    await work(t, runId);
    expect(t.ai.executed).toHaveLength(n);
    t.ai.script = simpleScript([['get_patient_context']]);
    const done = await w.start();
    await work(t, done);
    const r = await w.c.lead.post(`/agent/runs/${done}/cancel`);
    expect([r.status, r.body.error.code]).toEqual([409, 'AGENT_INVALID_STATE']);
  });

  it('대화를 지우면 바로 보이지 않고, 정리 작업이 Checkpoint와 본문을 지운다', async () => {
    const runId = await waiting();
    const { threadId } = await run(runId);
    expect((await w.c.other.del(`/agent/threads/${threadId}`)).status).toBe(404);
    expect((await w.c.lead.del(`/agent/threads/${threadId}`)).status).toBe(200);
    expect((await w.c.lead.get(`/agent/runs/${runId}`)).status).toBe(404);
    // AI 서버가 Checkpoint를 지우지 못하면 끝난 것으로 표시하지 않는다
    t.ai.deleteFails = true;
    expect(await t.handler.purge()).toEqual({ threads: 0 });
    expect((await run(runId)).requestText).not.toBeNull();
    t.ai.deleteFails = false;
    expect((await t.handler.purge()).threads).toBeGreaterThan(0);
    expect(t.ai.deletedThreads.flat()).toContain(threadId);
    expect(await run(runId)).toMatchObject({ requestText: null, status: 'CANCELLED' });
    const draft = await t.prisma.agentDraft.findFirstOrThrow({ where: { runId } });
    expect(draft.content).toBeNull();
    expect(draft.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await t.prisma.agentEvidenceReference.findMany({ where: { runId } })).every((e) => e.payload === null)).toBe(true);
  });
});

describe('목록·관리자', () => {
  it('내 대화 목록에는 최근 실행이 하나씩 보인다', async () => {
    const r = (await w.c.lead.get('/agent/threads?pageSize=5')).body.data;
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.items[0].runs.length).toBeLessThanOrEqual(1);
    expect((await w.c.other.get('/agent/threads')).body.data.total).toBe(0);
  });

  it('관리자 화면은 건수·시간·오류 코드만 준다', async () => {
    const all = await Promise.all(['metrics', 'jobs', 'health'].map((p) => w.c.admin.get(`/admin/agent/${p}`)));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    const text = JSON.stringify(all.map((r) => r.body.data));
    for (const secret of ['테스트 환자', '뻐근', '정리해', w.m.p1.patientId!, w.m.lead.membershipId]) expect(text).not.toContain(secret);
    expect(all[0]!.body.data.runs.total24h).toBeGreaterThan(5);
    expect(all[2]!.body.data).toMatchObject({ enabled: true, aiServer: 'DOWN' });
  });
});
