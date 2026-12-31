import type { KnowledgeAnswerView } from '@remove/shared-types';
import { KnowledgeSearchRepository } from '../../src/knowledge/knowledge-search.repository.js';
import { EMBEDDING_MODELS } from '../../src/knowledge/knowledge.constants.js';
import { setTestEnv, type Client } from '../pose/helpers.js';
import { MOCK_LLM, createKnowledgeApp, docs, hashVector, publish, runJob, world, type KnowledgeApp } from './helpers.js';

setTestEnv({ KNOWLEDGE_ENABLED: 'true', KNOWLEDGE_LLM_MODEL_ID: MOCK_LLM, KNOWLEDGE_REQUESTS_PER_MINUTE: '1000', KNOWLEDGE_ORG_MAX_ACTIVE_JOBS: '50', KNOWLEDGE_DEBUG_ENABLED: 'true', NOTE_GENERATION_ENABLED: 'true', NOTE_LLM_MODEL_ID: MOCK_LLM });

describe('지식 검색·답변(STEP 16)', () => {
  let t: KnowledgeApp;
  let w: Awaited<ReturnType<typeof world>>;
  let d: ReturnType<typeof docs>;
  let guide: { documentId: string; versionId: string };
  beforeAll(async () => {
    t = await createKnowledgeApp();
    w = await world(t);
    d = docs(t);
    guide = await d.published(w.c.lead, '통증 기록 안내', '통증 점수는 0부터 10까지 정수로 적는다.\n\n측정하지 못한 값은 0이 아니라 빈칸으로 둔다.\n\n운동 영상은 전신이 보이게 촬영한다.');
    await d.published(w.c.lead, '용어 문서', 'NRS-11은 숫자 통증 척도의 다른 이름이다.', { category: 'GLOSSARY' });
    await d.published(w.c.bLead, 'B기관 문서', '통증 점수는 비기관에서만 쓰는 별도 규칙이다.');
  });
  beforeEach(() => t.ai.reset());
  afterAll(() => t.close());

  const result = async (c: Client, id: string) => (await c.get(`/knowledge/questions/${id}/result`)).body.data as KnowledgeAnswerView;
  async function answered(question: string) {
    const q = await d.ask(w.c.plain, question);
    expect(await runJob(t, q.jobId)).toBe('succeeded');
    return { ...q, view: await result(w.c.plain, q.questionId) };
  }

  describe('검색', () => {
    it.each(['DENSE_ONLY', 'LEXICAL_ONLY', 'HYBRID_RRF'])('%s: 우리 기관 문서만 나온다', async (strategy) => {
      const r = await d.search(w.c.plain, '통증 점수는 얼마로 적나', { strategy });
      expect(r.hits.length).toBeGreaterThan(0);
      expect(r.hits.every((h) => h.title !== 'B기관 문서')).toBe(true);
      expect(r.debug).toMatchObject({ strategy, embeddingDimension: 384 });
      if (strategy === 'LEXICAL_ONLY') expect(t.ai.count('embeddings')).toBe(0);
      // 다른 기관 본문은 AI 서버에도 보내지 않는다
      expect(JSON.stringify(t.ai.calls)).not.toContain('비기관');
    });

    it('문서 종류로 거른다', async () => {
      const r = await d.search(w.c.plain, '숫자 통증 척도', { category: 'GLOSSARY' });
      expect(new Set(r.hits.map((h) => h.title))).toEqual(new Set(['용어 문서']));
    });

    it('약어·숫자는 키워드 검색으로 찾는다', async () => {
      expect((await d.search(w.c.plain, 'NRS-11', { strategy: 'LEXICAL_ONLY' })).hits[0]!.title).toBe('용어 문서');
    });

    it("SQL 조각을 넣어도 오류 없이 처리한다", async () => {
      for (const q of ["'; DROP TABLE knowledge_chunks; --", "통증' | '점수:*", '%_\\ <% word', "$1 ::vector ' OR 1=1"]) expect((await w.c.plain.post('/knowledge/search', { query: q })).status).toBe(200);
      expect(await t.prisma.knowledgeChunk.count()).toBeGreaterThan(0);
    });

    it('식별정보가 있는 질문은 거부하고 AI 서버로 보내지 않는다', async () => {
      const r = await w.c.plain.post('/knowledge/search', { query: '900101-1234567 환자 통증 기록' });
      expect(r.body.error.code).toBe('KNOWLEDGE_QUESTION_REJECTED');
      expect((await w.c.plain.post('/knowledge/questions', { question: '010-1234-5678로 연락할까요' })).body.error.code).toBe('KNOWLEDGE_QUESTION_REJECTED');
      expect(t.ai.calls).toHaveLength(0);
    });

    it.each(['patient', 'admin'] as const)('%s은(는) 검색·질문할 수 없다', async (who) => {
      expect((await w.c[who].post('/knowledge/search', { query: '통증 점수' })).status).toBe(403);
      expect((await w.c[who].post('/knowledge/questions', { question: '통증 점수' })).status).toBe(403);
    });

    it('로그인하지 않으면 401', async () => {
      const { Client: C } = await import('../pose/helpers.js');
      expect((await new C(t.app).get('/knowledge/documents')).status).toBe(401);
    });

    it('AI 서버가 응답하지 않으면 503으로 알린다', async () => {
      const { AiServerError } = await import('../../src/integrations/ai/ai-integration.types.js');
      t.ai.hooks.embeddings = () => {
        throw new AiServerError('CONNECTION_FAILED');
      };
      const r = await w.c.plain.post('/knowledge/search', { query: '통증 점수' });
      expect([r.status, r.body.error.code]).toEqual([503, 'KNOWLEDGE_SEARCH_UNAVAILABLE']);
    });

    it('HNSW 방식도 권한 조건을 지키며, 전체 비교와 같은 결과를 낸다', async () => {
      const repo = t.app.get(KnowledgeSearchRepository, { strict: false });
      const m = EMBEDDING_MODELS['multilingual-e5-small'];
      const q = hashVector('통증 점수는 정수로 적는다', 384);
      const scope = { organizationId: w.a.id };
      const exact = await repo.dense(scope, m, q, 5, 'exact');
      const hnsw = await repo.dense(scope, m, q, 5, 'hnsw');
      expect(exact.length).toBeGreaterThan(0);
      expect(new Set(hnsw.map((x) => x.chunkId))).toEqual(new Set(exact.map((x) => x.chunkId)));
      const allowed = await repo.load(scope, exact.map((x) => x.chunkId));
      expect(allowed.size).toBe(exact.length);
      await expect(repo.dense(scope, m, q.slice(1), 5)).rejects.toThrow('INVALID_QUERY_VECTOR');
      await expect(repo.dense(scope, { ...m, modelKey: "x'; --" }, q, 5)).rejects.toThrow('INVALID_QUERY_VECTOR');
    });
  });

  describe('답변', () => {
    it('질문 → LLM Queue → 저장 → 인용 열람', async () => {
      const q = await d.ask(w.c.plain, '통증 점수는 어떻게 적나요');
      expect(await publish(t)).toEqual({ main: 0, speech: 0, llm: 1, knowledge: 0 });
      expect((await w.c.plain.get(`/knowledge/questions/${q.questionId}/result`)).status).toBe(409);
      expect(await runJob(t, q.jobId)).toBe('succeeded');
      const s = (await w.c.plain.get(`/knowledge/questions/${q.questionId}/status`)).body.data;
      expect(s).toMatchObject({ jobStatus: 'SUCCEEDED', answerStatus: 'ANSWERED' });
      const v = await result(w.c.plain, q.questionId);
      expect(v).toMatchObject({ isMock: true, llmModelId: MOCK_LLM, answerStatus: 'ANSWERED' });
      const c = v.claims[0]!.citations[0]!;
      const cite = (await w.c.plain.get(`/knowledge/citations/${c.id}`)).body.data;
      expect(cite).toMatchObject({ availability: 'AVAILABLE', integrity: 'VERIFIED', documentId: guide.documentId, title: '통증 기록 안내' });
      expect(cite.before + cite.quote + cite.after).toContain('통증 점수는 0부터 10까지 정수로 적는다.');
      expect(cite.quote).toBe(v.claims[0]!.text);
    });

    it('질문 본문을 작업 입력·감사 기록·로그·검색 기록에 남기지 않는다', async () => {
      const secret = '통증 점수 비밀단어카멜레온';
      await d.search(w.c.plain, secret);
      const q = await d.ask(w.c.plain, secret);
      await runJob(t, q.jobId);
      const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: q.jobId } });
      const audit = await t.prisma.auditLog.findMany({ where: { resourceId: q.questionId } });
      const logs = await t.prisma.knowledgeRetrievalLog.findMany({ where: { organizationId: w.a.id } });
      expect(audit.length).toBeGreaterThan(0);
      expect(JSON.stringify([job, audit, logs], (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v))).not.toContain('카멜레온');
      expect(t.logs.join('\n')).not.toContain('카멜레온');
    });

    it('다른 치료사·관리자·다른 기관은 질문과 인용을 볼 수 없다', async () => {
      const a = await answered('통증 점수 기록 방법');
      const cid = a.view.claims[0]!.citations[0]!.id;
      for (const who of ['lead', 'bLead'] as const) {
        expect((await w.c[who].get(`/knowledge/questions/${a.questionId}/result`)).status).toBe(404);
        expect((await w.c[who].get(`/knowledge/questions/${a.questionId}/status`)).status).toBe(404);
        expect((await w.c[who].get(`/knowledge/citations/${cid}`)).status).toBe(404);
      }
      expect((await w.c.admin.get(`/knowledge/questions/${a.questionId}/result`)).status).toBe(403);
      expect((await w.c.lead.get(`/analysis/jobs/${a.jobId}`)).status).toBe(404);
    });

    it('근거가 없으면 답변을 만들지 않고 근거 부족으로 끝난다', async () => {
      t.ai.editAnswer = (r) => Object.assign(r, { status: 'INSUFFICIENT_EVIDENCE', statusReason: 'EVIDENCE_WEAK', claims: [], provider: null });
      const a = await answered('화성 탐사선 연료');
      expect(a.view).toMatchObject({ answerStatus: 'INSUFFICIENT_EVIDENCE', claims: [], isMock: false });
    });

    it('AI 서버가 원문과 다른 인용을 돌려주면 저장하지 않는다', async () => {
      t.ai.editAnswer = (r) => (r.claims[0]!.citations[0]!.quote = '지어낸 인용문');
      const q = await d.ask(w.c.plain, '통증 점수');
      expect(await runJob(t, q.jobId)).toContain('AI_OUTPUT_INVALID');
      expect(await t.prisma.knowledgeCitation.count({ where: { questionId: q.questionId } })).toBe(0);
      const s = (await w.c.plain.get(`/knowledge/questions/${q.questionId}/status`)).body.data;
      expect(s).toMatchObject({ jobStatus: 'FAILED', errorCode: 'AI_OUTPUT_INVALID' });
    });

    it('생성하는 동안 근거 문서가 철회되면 답변을 저장하지 않는다', async () => {
      const doc = await d.published(w.c.lead, '생성 중 철회', '생성중철회 기러기 문장이다.');
      const q = await d.ask(w.c.plain, '생성중철회 기러기');
      t.ai.hooks.answers = async () => {
        await w.c.lead.post(`/knowledge/versions/${doc.versionId}/revoke`, { reason: '경합' });
      };
      expect(await runJob(t, q.jobId)).toContain('KNOWLEDGE_SOURCES_CHANGED');
      expect((await t.prisma.knowledgeQuestion.findUniqueOrThrow({ where: { id: q.questionId } })).answerStatus).toBeNull();
    });

    it('답변 뒤에 철회하면 그 문장과 인용이 가려진다. 새 버전이 나온 경우는 인용한 버전을 표시한다', async () => {
      const doc = await d.published(w.c.lead, '답변 후 철회', '답변후철회 두루미 문장이다.');
      const a = await answered('답변후철회 두루미');
      const cid = a.view.claims[0]!.citations[0]!.id;
      const f = await d.upload(w.c.lead, '답변후철회 두루미 새 문장이다.');
      const v2 = (await w.c.lead.post(`/knowledge/documents/${doc.documentId}/versions`, { fileId: f.fileId })).body.data.id as string;
      await runJob(t, await d.ingest(w.c.lead, v2));
      await d.publishVersion(w.c.lead, v2);
      expect((await w.c.plain.get(`/knowledge/citations/${cid}`)).body.data).toMatchObject({ availability: 'SUPERSEDED', versionNumber: 1, quote: a.view.claims[0]!.text });
      await w.c.lead.post(`/knowledge/versions/${doc.versionId}/revoke`, { reason: '오류' });
      const view = await result(w.c.plain, a.questionId);
      expect(view.claims[0]).toMatchObject({ text: null });
      expect(JSON.stringify(view.claims)).not.toContain('두루미');
      expect((await w.c.plain.get(`/knowledge/citations/${cid}`)).body.data).toMatchObject({ availability: 'UNAVAILABLE', quote: null, title: null });
    });

    it('문서를 삭제하면 인용도 열 수 없다', async () => {
      const doc = await d.published(w.c.lead, '답변 후 삭제', '답변후삭제 부엉이 문장이다.');
      const a = await answered('답변후삭제 부엉이');
      await w.c.lead.post(`/knowledge/versions/${doc.versionId}/revoke`, { reason: 'x' });
      await w.c.lead.send('delete', `/knowledge/versions/${doc.versionId}`, { reason: 'x' });
      expect((await w.c.plain.get(`/knowledge/citations/${a.view.claims[0]!.citations[0]!.id}`)).body.data).toMatchObject({ availability: 'UNAVAILABLE', quote: null });
    });

    it('치료사 계정이 비활성화되면 대기 중이던 답변을 만들지 않는다', async () => {
      const m = await w.f.member(w.a.id, 'THERAPIST');
      const { as } = await import('../pose/helpers.js');
      const c = await as(t, m.email);
      const q = await d.ask(c, '통증 점수');
      await t.prisma.membership.update({ where: { id: m.membershipId }, data: { status: 'INACTIVE' } });
      expect(await runJob(t, q.jobId)).toContain('REQUESTER_NOT_AUTHORIZED');
      expect(t.ai.calls).toHaveLength(0);
    });

    it('보관 기간이 지나면 질문·답변·인용을 지우고 상태만 남긴다', async () => {
      const a = await answered('통증 점수 보관');
      await t.prisma.knowledgeQuestion.update({ where: { id: a.questionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await t.handler.purge();
      const row = await t.prisma.knowledgeQuestion.findUniqueOrThrow({ where: { id: a.questionId } });
      expect(row).toMatchObject({ questionText: null, claims: null, retrieval: null, answerStatus: 'ANSWERED' });
      expect(await t.prisma.knowledgeCitation.count({ where: { questionId: a.questionId } })).toBe(0);
      expect((await w.c.plain.get(`/knowledge/questions/${a.questionId}/result`)).status).toBe(404);
    });

    it('같은 Idempotency-Key로 다시 보내면 같은 질문을 돌려준다', async () => {
      const h = { headers: { 'Idempotency-Key': 'knowledge-idem-0001' } };
      const r1 = await w.c.plain.post('/knowledge/questions', { question: '통증 점수 중복' }, h);
      const r2 = await w.c.plain.post('/knowledge/questions', { question: '통증 점수 중복' }, h);
      expect(r2.body.data.questionId).toBe(r1.body.data.questionId);
    });
  });
});
