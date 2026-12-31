import { setTestEnv } from '../pose/helpers.js';
import { MOCK_LLM, createKnowledgeApp, docs, hashVector, publish, runJob, world, type KnowledgeApp } from './helpers.js';

setTestEnv({ KNOWLEDGE_ENABLED: 'true', KNOWLEDGE_LLM_MODEL_ID: MOCK_LLM, KNOWLEDGE_REQUESTS_PER_MINUTE: '1000', KNOWLEDGE_ORG_MAX_ACTIVE_JOBS: '50', NOTE_GENERATION_ENABLED: 'true', NOTE_LLM_MODEL_ID: MOCK_LLM });

const TEXT = '첫째 문단은 전신이 화면에 들어오게 촬영하는 방법이다.\n\n둘째 문단은 조명과 배경을 정리하는 방법이다.\n\n셋째 문단은 촬영 거리와 높이를 다룬다.';

describe('지식 문서(STEP 16)', () => {
  let t: KnowledgeApp;
  let w: Awaited<ReturnType<typeof world>>;
  let d: ReturnType<typeof docs>;
  beforeAll(async () => {
    t = await createKnowledgeApp();
    w = await world(t);
    d = docs(t);
  });
  beforeEach(() => t.ai.reset());
  afterAll(() => t.close());

  const version = (id: string) => t.prisma.knowledgeDocumentVersion.findUniqueOrThrow({ where: { id } });
  const vectors = async (versionId: string) => Number((await t.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM knowledge_embeddings e JOIN knowledge_chunks c ON c.id = e.chunk_id WHERE c.document_version_id = ${versionId}::uuid`)[0]!.n);

  it('등록 → 처리 → 검토 대기 → 공개 → 검색. 처리 전용 Queue로 보내고 pgvector에 저장한다', async () => {
    const doc = await d.create(w.c.lead, '촬영 안내', TEXT);
    expect((await version(doc.versionId)).status).toBe('UPLOADED');
    const jobId = await d.ingest(w.c.lead, doc.versionId);
    expect(await publish(t)).toEqual({ main: 0, speech: 0, llm: 0, knowledge: 1 });
    expect(await runJob(t, jobId)).toBe('succeeded');
    const v = await version(doc.versionId);
    expect(v).toMatchObject({ status: 'READY_FOR_REVIEW', progress: 100, chunkCount: 3, errorCode: null });
    expect(await vectors(doc.versionId)).toBe(3);
    // 검토 전에는 검색되지 않는다
    expect((await d.search(w.c.plain, '촬영 거리와 높이')).hits.some((h) => h.documentId === doc.documentId)).toBe(false);
    const pub = await d.publishVersion(w.c.lead, doc.versionId);
    expect(pub.body.data).toMatchObject({ status: 'PUBLISHED', isActive: true });
    const r = await d.search(w.c.plain, '촬영 거리와 높이');
    expect(r.hits[0]).toMatchObject({ documentId: doc.documentId, content: '셋째 문단은 촬영 거리와 높이를 다룬다.' });
    expect(r.debug).toBeNull();
  });

  it('등록 권한과 공개 권한은 따로다', async () => {
    const doc = await d.ready(w.c.editor, '권한 분리 문서', TEXT);
    expect((await d.publishVersion(w.c.editor, doc.versionId)).body.error.code).toBe('KNOWLEDGE_PERMISSION_REQUIRED');
    expect((await d.publishVersion(w.c.approver, doc.versionId)).status).toBe(200);
    // 공개 담당자는 등록할 수 없다
    expect(await d.upload(w.c.approver, 'x')).toMatchObject({ status: 403, code: 'KNOWLEDGE_PERMISSION_REQUIRED' });
  });

  it('본문을 검토했다는 확인과 사용 권한 확인이 없으면 거부한다', async () => {
    const doc = await d.ready(w.c.lead, '확인 문서', TEXT);
    expect((await w.c.lead.post(`/knowledge/versions/${doc.versionId}/publish`, {})).status).toBe(400);
    const f = await d.upload(w.c.lead, '권한 확인 없는 문서');
    expect((await w.c.lead.post('/knowledge/documents', { fileId: f.fileId, title: '무단 문서', category: 'OTHER' })).status).toBe(400);
  });

  it.each(['plain', 'patient', 'admin'] as const)('%s은(는) 파일 올리기·문서 등록을 할 수 없다', async (who) => {
    expect((await d.upload(w.c[who], TEXT)).status).toBe(403);
    expect((await w.c[who].post('/knowledge/documents', { fileId: w.a.id, title: '시도', category: 'OTHER', usageRightsConfirmed: true })).status).toBe(403);
  });

  it('업로드를 마칠 때·처리 직전·저장 직전에 권한을 다시 확인한다', async () => {
    const m = await w.f.member(w.a.id, 'THERAPIST');
    const { as } = await import('../pose/helpers.js');
    const c = await as(t, m.email);
    const p = await w.grant(m.membershipId, { canManage: true });
    const set = (canManage: boolean) => t.prisma.knowledgePermission.update({ where: { membershipId: p.membershipId }, data: { canManage } });

    const before = await d.create(c, '처리 직전 회수', TEXT);
    const j1 = await d.ingest(c, before.versionId);
    await set(false);
    expect(await runJob(t, j1)).toContain('KNOWLEDGE_PERMISSION_REVOKED');
    expect(t.ai.count('documents/process')).toBe(0);
    expect(await version(before.versionId)).toMatchObject({ status: 'FAILED', errorCode: 'KNOWLEDGE_PERMISSION_REVOKED' });

    await set(true);
    const during = await d.create(c, '처리 중 회수', TEXT);
    const j2 = await d.ingest(c, during.versionId);
    t.ai.hooks.embeddings = () => set(false).then(() => undefined);
    expect(await runJob(t, j2)).toContain('KNOWLEDGE_PERMISSION_REVOKED');
    expect((await version(during.versionId)).status).toBe('FAILED');

    await set(true);
    const { sha } = await import('./helpers.js');
    const body = Buffer.from('완료 직전 회수');
    const intent = await c.post('/files/upload-intent', { purpose: 'RAG_DOCUMENT', fileName: 'a.txt', mimeType: 'text/plain', sizeBytes: body.byteLength, sha256: sha(body) });
    t.storage.objects.set((intent.body.data.uploadUrl as string).replace('memory://', ''), body);
    await set(false);
    expect((await c.post(`/files/${intent.body.data.fileId ?? intent.body.data.file.id}/complete`)).status).toBe(403);
  });

  it('다른 기관 문서는 없는 것과 같다(404), 요청 본문의 기관 ID는 받지 않는다', async () => {
    const doc = await d.published(w.c.lead, 'A기관 전용', '에이기관 고유문구 알파브라보 안내문이다.');
    for (const r of [
      await w.c.bLead.get(`/knowledge/documents/${doc.documentId}`),
      await w.c.bLead.get(`/knowledge/versions/${doc.versionId}/status`),
      await w.c.bLead.get(`/knowledge/versions/${doc.versionId}/chunks`),
      await w.c.bLead.post(`/knowledge/versions/${doc.versionId}/revoke`, { reason: '시도' }),
      await w.c.bLead.del(`/knowledge/versions/${doc.versionId}`),
    ])
      expect([400, 404]).toContain(r.status);
    const del = await w.c.bLead.send('delete', `/knowledge/versions/${doc.versionId}`, { reason: '시도' });
    expect(del.status).toBe(404);
    expect((await w.c.bLead.get('/knowledge/documents?pageSize=50')).body.data.items.some((x: { id: string }) => x.id === doc.documentId)).toBe(false);
    expect((await d.search(w.c.bLead, '에이기관 고유문구 알파브라보')).hits).toHaveLength(0);
    expect((await w.c.bLead.post('/knowledge/search', { query: '알파브라보 안내', organizationId: w.a.id })).status).toBe(400);
    expect((await version(doc.versionId)).status).toBe('PUBLISHED');
  });

  it('미공개 문서는 일반 치료사 목록·상세에 나오지 않는다', async () => {
    const doc = await d.ready(w.c.lead, '미공개 초안', TEXT);
    const list = async (c: typeof w.c.plain) => ((await c.get('/knowledge/documents?pageSize=50')).body.data.items as { id: string }[]).map((x) => x.id);
    expect(await list(w.c.plain)).not.toContain(doc.documentId);
    expect(await list(w.c.lead)).toContain(doc.documentId);
    expect((await w.c.plain.get(`/knowledge/documents/${doc.documentId}`)).status).toBe(404);
    expect((await w.c.plain.get(`/knowledge/versions/${doc.versionId}/chunks`)).status).toBe(403);
    expect((await w.c.lead.get(`/knowledge/versions/${doc.versionId}/chunks`)).body.data.total).toBe(3);
  });

  it('새 버전을 공개하면 이전 버전은 SUPERSEDED가 되고 새 내용만 검색된다. 되돌릴 수도 있다', async () => {
    const doc = await d.published(w.c.lead, '개정 문서', '옛날규정 코끼리 항목은 세 번이다.');
    const f = await d.upload(w.c.lead, '새로운규정 코끼리 항목은 다섯 번이다.');
    const r = await w.c.lead.post(`/knowledge/documents/${doc.documentId}/versions`, { fileId: f.fileId, versionLabel: '2판' });
    const v2 = r.body.data.id as string;
    expect(r.body.data.versionNumber).toBe(2);
    await runJob(t, await d.ingest(w.c.lead, v2));
    // 처리가 끝나도 공개 전에는 옛 버전이 검색된다
    expect((await d.search(w.c.plain, '코끼리 항목')).hits[0]!.documentVersionId).toBe(doc.versionId);
    const before = (await d.search(w.c.plain, '코끼리 항목')).corpusVersion;
    expect((await d.publishVersion(w.c.lead, v2)).status).toBe(200);
    const after = await d.search(w.c.plain, '코끼리 항목');
    expect(after.hits.map((h) => h.documentVersionId)).toContain(v2);
    expect(after.hits.map((h) => h.documentVersionId)).not.toContain(doc.versionId);
    expect(after.corpusVersion).not.toBe(before);
    expect((await version(doc.versionId)).status).toBe('SUPERSEDED');
    expect((await d.publishVersion(w.c.lead, doc.versionId)).status).toBe(200);
    expect((await d.search(w.c.plain, '코끼리 항목')).hits[0]!.documentVersionId).toBe(doc.versionId);
    const history = (await w.c.lead.get(`/knowledge/documents/${doc.documentId}`)).body.data.history as { action: string }[];
    expect(history.map((h) => h.action).toSorted()).toEqual(['PUBLISH', 'PUBLISH', 'PUBLISH', 'SUPERSEDE', 'SUPERSEDE']);
  });

  it('같은 파일을 같은 문서에 다시 등록하지 못하고, 한 파일을 두 문서에 쓰지 못한다', async () => {
    const text = '중복 확인용 본문이다.';
    const doc = await d.ready(w.c.lead, '중복 문서', text);
    const f = await d.upload(w.c.lead, text);
    expect((await w.c.lead.post(`/knowledge/documents/${doc.documentId}/versions`, { fileId: f.fileId })).status).toBe(409);
    const v = await version(doc.versionId);
    expect((await w.c.lead.post('/knowledge/documents', { fileId: v.mediaAssetId, title: '재사용', category: 'OTHER', usageRightsConfirmed: true })).status).toBe(409);
    expect((await w.c.editor.post('/knowledge/documents', { fileId: f.fileId, title: '남의 파일', category: 'OTHER', usageRightsConfirmed: true })).status).toBe(404);
  });

  it('철회하면 바로 검색에서 빠지고, 삭제하면 본문·벡터·원본이 지워진다', async () => {
    const doc = await d.published(w.c.lead, '철회 문서', '철회대상 얼룩말 문장이다.');
    expect((await d.search(w.c.plain, '철회대상 얼룩말')).hits.length).toBeGreaterThan(0);
    const early = await w.c.lead.send('delete', `/knowledge/versions/${doc.versionId}`, { reason: '정리' });
    expect(early.body.error.code).toBe('INVALID_STATE_TRANSITION');
    expect((await w.c.lead.post(`/knowledge/versions/${doc.versionId}/revoke`, { reason: '내용 오류' })).status).toBe(200);
    expect((await d.search(w.c.plain, '철회대상 얼룩말')).hits.some((h) => h.documentId === doc.documentId)).toBe(false);
    expect((await d.publishVersion(w.c.lead, doc.versionId)).body.error.code).toBe('KNOWLEDGE_VERSION_NOT_READY');
    expect((await w.c.lead.send('delete', `/knowledge/versions/${doc.versionId}`, { reason: '정리' })).status).toBe(200);
    expect(await t.prisma.knowledgeChunk.count({ where: { documentVersionId: doc.versionId } })).toBe(0);
    const v = await version(doc.versionId);
    expect((await t.prisma.mediaAsset.findUniqueOrThrow({ where: { id: v.mediaAssetId } })).status).toBe('DELETE_PENDING');
    await t.handler.purge();
    expect((await version(doc.versionId)).status).toBe('DELETING');
    await t.prisma.mediaAsset.update({ where: { id: v.mediaAssetId }, data: { status: 'DELETED', deletedAt: new Date() } });
    await t.handler.purge();
    expect((await version(doc.versionId)).status).toBe('DELETED');
    expect((await w.c.lead.get(`/knowledge/documents/${doc.documentId}`)).status).toBe(404);
  });

  it('순위를 매기는 동안 철회된 문서는 결과에서 빠진다', async () => {
    const doc = await d.published(w.c.lead, '경합 문서', '경합확인 하마 문장이다.');
    t.ai.hooks.rank = async () => {
      t.ai.hooks.rank = undefined;
      expect((await w.c.lead.post(`/knowledge/versions/${doc.versionId}/revoke`, { reason: '경합' })).status).toBe(200);
    };
    expect((await d.search(w.c.plain, '경합확인 하마')).hits.some((h) => h.documentId === doc.documentId)).toBe(false);
  });

  it('처리 중 문서를 삭제하면 작업이 취소되고 벡터가 남지 않는다', async () => {
    const doc = await d.create(w.c.lead, '처리 중 삭제', TEXT);
    const jobId = await d.ingest(w.c.lead, doc.versionId);
    t.ai.hooks.embeddings = async () => {
      expect((await w.c.lead.send('delete', `/knowledge/versions/${doc.versionId}`, { reason: '중단' })).status).toBe(200);
    };
    expect(await runJob(t, jobId)).toBe('cancelled');
    expect(await vectors(doc.versionId)).toBe(0);
    expect((await version(doc.versionId)).status).toBe('DELETING');
  });

  it('임베딩이 중간에 끊기면 저장된 묶음은 두고 나머지만 이어서 한다', async () => {
    const long = Array.from({ length: 40 }, (_, i) => `이어하기 ${i}번 문단 본문이다.`).join('\n\n');
    const doc = await d.create(w.c.lead, '이어하기', long);
    const jobId = await d.ingest(w.c.lead, doc.versionId);
    const { AiServerError } = await import('../../src/integrations/ai/ai-integration.types.js');
    let n = 0;
    t.ai.hooks.embeddings = () => {
      if (++n === 2) throw new AiServerError('CONNECTION_FAILED');
    };
    expect(await runJob(t, jobId)).toContain('error');
    expect(await vectors(doc.versionId)).toBe(16);
    t.ai.reset();
    expect(await runJob(t, jobId)).toBe('succeeded');
    expect(t.ai.count('documents/process')).toBe(0);
    expect(t.ai.count('embeddings')).toBe(2);
    expect(await vectors(doc.versionId)).toBe(40);
  });

  it('최종 실패를 버전에 남기고 다시 처리할 수 있다. 공개 중인 버전은 그대로 검색된다', async () => {
    const doc = await d.published(w.c.lead, '실패 문서', '실패확인 기린 본문이다.');
    const f = await d.upload(w.c.lead, '실패확인 기린 새 본문이다.');
    const v2 = (await w.c.lead.post(`/knowledge/documents/${doc.documentId}/versions`, { fileId: f.fileId })).body.data.id as string;
    const { AiServerError } = await import('../../src/integrations/ai/ai-integration.types.js');
    t.ai.hooks.process = () => {
      throw new AiServerError('HTTP_ERROR' as never, 422, 'SCANNED_DOCUMENT_UNSUPPORTED', false);
    };
    expect(await runJob(t, await d.ingest(w.c.lead, v2))).toContain('SCANNED_DOCUMENT_UNSUPPORTED');
    const s = (await w.c.lead.get(`/knowledge/versions/${v2}/status`)).body.data;
    expect(s).toMatchObject({ status: 'FAILED', errorCode: 'SCANNED_DOCUMENT_UNSUPPORTED' });
    expect(s.errorMessage).toContain('스캔');
    expect((await d.search(w.c.plain, '실패확인 기린')).hits[0]!.documentVersionId).toBe(doc.versionId);
    t.ai.reset();
    const retry = await w.c.lead.post(`/knowledge/versions/${v2}/retry`);
    expect(await runJob(t, retry.body.data.activeJobId)).toBe('succeeded');
  });

  it('처리 요청을 거듭 보내도 작업은 하나다', async () => {
    const doc = await d.create(w.c.lead, '중복 요청', TEXT);
    const res = await Promise.all([1, 2, 3].map(() => w.c.lead.post(`/knowledge/versions/${doc.versionId}/ingest`)));
    expect(res.filter((r) => r.status === 202)).toHaveLength(1);
    expect(await t.prisma.aIJob.count({ where: { knowledgeDocumentId: doc.documentId } })).toBe(1);
  });

  it('동시에 공개해도 공개 버전은 하나다', async () => {
    const doc = await d.ready(w.c.lead, '동시 공개', '동시공개 첫 판이다.');
    const f = await d.upload(w.c.lead, '동시공개 둘째 판이다.');
    const v2 = (await w.c.lead.post(`/knowledge/documents/${doc.documentId}/versions`, { fileId: f.fileId })).body.data.id as string;
    await runJob(t, await d.ingest(w.c.lead, v2));
    await Promise.all([d.publishVersion(w.c.lead, doc.versionId), d.publishVersion(w.c.approver, v2)]);
    const versions = await t.prisma.knowledgeDocumentVersion.findMany({ where: { documentId: doc.documentId } });
    expect(versions.filter((v) => v.status === 'PUBLISHED')).toHaveLength(1);
    const active = await t.prisma.knowledgeDocument.findUniqueOrThrow({ where: { id: doc.documentId } });
    expect(active.activeVersionId).toBe(versions.find((v) => v.status === 'PUBLISHED')!.id);
  });

  it('중단돼 남은 처리 상태를 정리한다', async () => {
    const doc = await d.create(w.c.lead, '중단 정리', TEXT);
    const jobId = await d.ingest(w.c.lead, doc.versionId);
    await t.handler.reconcile();
    expect((await version(doc.versionId)).status).toBe('VALIDATING');
    await t.prisma.aIJob.update({ where: { id: jobId }, data: { status: 'CANCELLED', cancelledAt: new Date(), finishedAt: new Date() } });
    await t.handler.reconcile();
    expect(await version(doc.versionId)).toMatchObject({ status: 'FAILED', errorCode: 'PROCESSING_INTERRUPTED' });
  });

  describe('공용 문서', () => {
    it('공용 공개 권한이 있어야 등록·공개할 수 있고, 다른 기관에서도 검색된다. 수정은 소유 기관만', async () => {
      const f = await d.upload(w.c.lead, '공용 본문');
      expect((await w.c.lead.post('/knowledge/documents', { fileId: f.fileId, title: '공용 시도', category: 'OTHER', visibility: 'GLOBAL', usageRightsConfirmed: true })).status).toBe(403);
      await t.prisma.knowledgePermission.update({ where: { membershipId: w.m.lead.membershipId }, data: { canPublishGlobal: true } });
      const doc = await d.published(w.c.lead, '공용 안내', '공용고유 펭귄 문장이다.', { visibility: 'GLOBAL' });
      const r = await d.search(w.c.bLead, '공용고유 펭귄');
      expect(r.hits[0]!.documentId).toBe(doc.documentId);
      const detail = (await w.c.bLead.get(`/knowledge/documents/${doc.documentId}`)).body.data;
      expect(detail).toMatchObject({ owned: false, createdByName: null, history: [], can: { manage: false, publish: false } });
      expect((await w.c.bLead.post(`/knowledge/versions/${doc.versionId}/revoke`, { reason: 'x' })).status).toBe(404);
      const before = r.corpusVersion;
      expect((await w.c.lead.post(`/knowledge/versions/${doc.versionId}/revoke`, { reason: '정리' })).status).toBe(200);
      const later = await d.search(w.c.bLead, '공용고유 펭귄');
      expect(later.hits).toHaveLength(0);
      expect(later.corpusVersion).not.toBe(before);
    });

    it('관리자 화면으로는 공용 공개 권한을 줄 수 없다', async () => {
      const r = await w.c.admin.send('put', `/admin/knowledge/permissions/${w.m.plain.membershipId}`, { canManage: false, canPublish: false, canPublishGlobal: true });
      expect(r.status).toBe(400);
    });
  });

  it('DB 제약: 다른 기관의 파일·문서를 참조하거나 차원이 틀린 벡터를 넣을 수 없다', async () => {
    const doc = await d.ready(w.c.lead, '제약 문서', TEXT);
    const v = await version(doc.versionId);
    await expect(t.prisma.knowledgeDocumentVersion.update({ where: { id: v.id }, data: { organizationId: w.b.id } })).rejects.toThrow();
    const chunk = await t.prisma.knowledgeChunk.findFirstOrThrow({ where: { documentVersionId: v.id } });
    const vec = `[${hashVector('x', 384).join(',')}]`;
    await expect(t.prisma.$executeRaw`INSERT INTO knowledge_embeddings (chunk_id, model_key, dimension, embedding) VALUES (${chunk.id}::uuid, 'multilingual-e5-base@d12875059715', 768, ${vec}::vector)`).rejects.toThrow();
  });
});
