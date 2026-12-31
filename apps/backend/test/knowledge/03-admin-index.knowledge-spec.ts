import { EMBEDDING_MODELS } from '../../src/knowledge/knowledge.constants.js';
import { setTestEnv } from '../pose/helpers.js';
import { MOCK_LLM, createKnowledgeApp, docs, runJob, world, type KnowledgeApp } from './helpers.js';

setTestEnv({ KNOWLEDGE_ENABLED: 'true', KNOWLEDGE_LLM_MODEL_ID: MOCK_LLM, KNOWLEDGE_REQUESTS_PER_MINUTE: '6', KNOWLEDGE_ORG_MAX_ACTIVE_JOBS: '2', NOTE_GENERATION_ENABLED: 'true', NOTE_LLM_MODEL_ID: MOCK_LLM });
const BASE = EMBEDDING_MODELS['multilingual-e5-base'];
const SMALL = EMBEDDING_MODELS['multilingual-e5-small'];

describe('관리자·재색인·요청 제한(STEP 16)', () => {
  let t: KnowledgeApp;
  let w: Awaited<ReturnType<typeof world>>;
  let d: ReturnType<typeof docs>;
  let doc: { documentId: string; versionId: string };
  beforeAll(async () => {
    t = await createKnowledgeApp();
    w = await world(t);
    d = docs(t);
    doc = await d.published(w.c.lead, '비공개제목 문서', '재색인 수달 문장이다.\n\n둘째 문장이다.');
  });
  beforeEach(() => t.ai.reset());
  afterAll(() => t.close());

  const rebuild = (modelId: string) => w.c.admin.post('/admin/knowledge/indexes', { modelId });
  const jobOf = async (indexId: string) => (await t.prisma.aIJob.findFirstOrThrow({ where: { knowledgeIndexId: indexId }, orderBy: { createdAt: 'desc' } })).id;
  const usedModel = async () => {
    t.ai.reset();
    await d.search(w.c.lead, '재색인 수달');
    return (t.ai.calls.find((c) => c.path === 'embeddings')!.body as { modelId: string }).modelId;
  };

  it('새 모델을 따로 만든 뒤 전환하고 되돌린다. 만드는 동안은 기존 모델로 검색한다', async () => {
    const r = await rebuild(BASE.modelId);
    expect([r.status, r.body.data.status]).toEqual([202, 'BUILDING']);
    const id = r.body.data.id as string;
    expect((await w.c.admin.post(`/admin/knowledge/indexes/${id}/activate`)).status).toBe(409);
    expect(await usedModel()).toBe(SMALL.modelId);
    expect(await runJob(t, await jobOf(id))).toBe('succeeded');
    // 전환 전에 공개된 문서는 다시 색인해야 전환할 수 있다
    const late = await d.create(w.c.lead, '늦은 문서', '늦게 공개된 문장이다.');
    await runJob(t, await d.ingest(w.c.lead, late.versionId));
    await t.prisma.$executeRaw`DELETE FROM knowledge_embeddings WHERE model_key = ${BASE.modelKey} AND chunk_id IN (SELECT id FROM knowledge_chunks WHERE document_version_id = ${late.versionId}::uuid)`;
    await d.publishVersion(w.c.lead, late.versionId);
    const blocked = await w.c.admin.post(`/admin/knowledge/indexes/${id}/activate`);
    expect(blocked.body.error.details?.[0]?.reason ?? JSON.stringify(blocked.body.error)).toContain('EMBEDDING_INCOMPLETE');
    expect(await usedModel()).toBe(SMALL.modelId);
    await rebuild(BASE.modelId);
    expect(await runJob(t, await jobOf(id))).toBe('succeeded');
    expect((await w.c.admin.post(`/admin/knowledge/indexes/${id}/activate`)).body.data.status).toBe('ACTIVE');
    expect(await usedModel()).toBe(BASE.modelId);
    const list = (await w.c.admin.get('/admin/knowledge/indexes')).body.data as { id: string; modelId: string; status: string }[];
    const old = list.find((i) => i.modelId === SMALL.modelId)!;
    expect(old.status).toBe('RETIRED');
    expect((await w.c.admin.post(`/admin/knowledge/indexes/${old.id}/activate`)).status).toBe(200);
    expect(await usedModel()).toBe(SMALL.modelId);
  });

  it('설치되지 않은 모델·지금 쓰는 모델은 다시 색인하지 않는다. 다른 기관 색인은 404', async () => {
    expect((await rebuild('bge-m3')).body.error.code).toBe('INVALID_STATE_TRANSITION');
    expect((await rebuild(SMALL.modelId)).status).toBe(409);
    expect((await rebuild('other-model')).status).toBe(400);
    const mine = (await w.c.admin.get('/admin/knowledge/indexes')).body.data[0].id as string;
    expect((await w.c.bAdmin.post(`/admin/knowledge/indexes/${mine}/activate`)).status).toBe(404);
  });

  it('관리자 화면에는 제목·본문·질문이 나오지 않고 치료사는 접근할 수 없다', async () => {
    const [m, j, p] = [await w.c.admin.get('/admin/knowledge/metrics'), await w.c.admin.get('/admin/knowledge/jobs'), await w.c.admin.get('/admin/knowledge/permissions')];
    expect([m.status, j.status, p.status]).toEqual([200, 200, 200]);
    expect(m.body.data.documents.published).toBeGreaterThan(0);
    expect(m.body.data.search24h.count).toBeGreaterThan(0);
    expect(JSON.stringify([m.body, j.body, p.body])).not.toMatch(/비공개제목|수달|재색인 /);
    expect((await w.c.lead.get('/admin/knowledge/metrics')).status).toBe(403);
    expect((await w.c.admin.get(`/knowledge/documents/${doc.documentId}`)).status).toBe(403);
  });

  it('권한 부여는 같은 기관 치료사에게만', async () => {
    const put = (c: typeof w.c.admin, id: string, body: object) => c.send('put', `/admin/knowledge/permissions/${id}`, body);
    expect((await put(w.c.admin, w.m.plain.membershipId, { canManage: true, canPublish: false })).body.data).toMatchObject({ canManage: true, canPublish: false, canPublishGlobal: false });
    expect((await put(w.c.admin, w.m.bLead.membershipId, { canManage: false, canPublish: false })).status).toBe(404);
    expect((await put(w.c.admin, w.m.patient.membershipId, { canManage: true, canPublish: true })).status).toBe(404);
    expect(await t.prisma.auditLog.count({ where: { action: 'KNOWLEDGE_PERMISSION_CHANGED' } })).toBe(1);
  });

  it('치료사별 요청 수와 기관별 동시 작업 수를 제한한다', async () => {
    const codes: string[] = [];
    for (let i = 0; i < 4; i++) codes.push((await w.c.approver.post('/knowledge/questions', { question: `제한 확인 ${i}` })).body.error?.code ?? 'OK');
    expect(codes).toEqual(['OK', 'OK', 'KNOWLEDGE_BUSY', 'KNOWLEDGE_BUSY']);
    let limited = 0;
    for (let i = 0; i < 6; i++) if ((await w.c.approver.post('/knowledge/search', { query: '제한' })).status === 429) limited++;
    expect(limited).toBe(4);
  });
});
