import { readFileSync } from 'node:fs';
import path from 'node:path';
import { KnowledgeSearchRepository } from '../../src/knowledge/knowledge-search.repository.js';
import { EMBEDDING_MODELS } from '../../src/knowledge/knowledge.constants.js';
import { setTestEnv } from '../pose/helpers.js';
import { MOCK_LLM, createKnowledgeApp, docs, sha, world, type KnowledgeApp } from './helpers.js';

setTestEnv({ KNOWLEDGE_ENABLED: 'true', KNOWLEDGE_LLM_MODEL_ID: MOCK_LLM, KNOWLEDGE_REQUESTS_PER_MINUTE: '1000', KNOWLEDGE_ORG_MAX_ACTIVE_JOBS: '50' });

const fixture = JSON.parse(readFileSync(path.join(import.meta.dirname, 'cosine-fixture.json'), 'utf8')) as {
  vectors: number[][];
  queries: { vector: number[]; order: number[]; scores: number[] }[];
};
const model = EMBEDDING_MODELS['multilingual-e5-small'];
const pad = (v: number[]) => [...v, ...Array.from({ length: model.dimension - v.length }, () => 0)];

describe('벡터 계산과 입력 보안(STEP 16)', () => {
  let t: KnowledgeApp;
  let w: Awaited<ReturnType<typeof world>>;
  let d: ReturnType<typeof docs>;
  beforeAll(async () => {
    t = await createKnowledgeApp();
    w = await world(t);
    d = docs(t);
  });
  afterAll(() => t.close());

  it('pgvector 전체 비교·HNSW의 점수와 순서가 NumPy 계산값과 같다', async () => {
    const doc = await d.published(w.c.lead, '계산 대조 문서', fixture.vectors.map((_, i) => `대조용 문단 ${i}`).join('\n\n'));
    const chunks = await t.prisma.knowledgeChunk.findMany({ where: { documentVersionId: doc.versionId }, orderBy: { chunkIndex: 'asc' } });
    expect(chunks).toHaveLength(fixture.vectors.length);
    for (const [i, c] of chunks.entries()) {
      await t.prisma.$executeRaw`UPDATE knowledge_embeddings SET embedding = ${`[${pad(fixture.vectors[i]!).join(',')}]`}::vector WHERE chunk_id = ${c.id}::uuid AND model_key = ${model.modelKey}`;
    }
    const repo = t.app.get(KnowledgeSearchRepository, { strict: false });
    for (const q of fixture.queries) {
      for (const mode of ['exact', 'hnsw'] as const) {
        const rows = await repo.dense({ organizationId: w.a.id }, model, pad(q.vector), chunks.length, mode);
        expect(rows.map((r) => chunks.findIndex((c) => c.id === r.chunkId))).toEqual(q.order);
        rows.forEach((r, rank) => expect(r.score).toBeCloseTo(q.scores[q.order[rank]!]!, 5));
      }
    }
  });

  it('차원이 다르거나 유효하지 않은 질문 벡터는 SQL로 보내지 않는다', async () => {
    const repo = t.app.get(KnowledgeSearchRepository, { strict: false });
    await expect(repo.dense({ organizationId: w.a.id }, model, [1, 2], 5)).rejects.toThrow('INVALID_QUERY_VECTOR');
    await expect(repo.dense({ organizationId: w.a.id }, model, pad([Number.NaN]), 5)).rejects.toThrow('INVALID_QUERY_VECTOR');
    await expect(repo.dense({ organizationId: w.a.id }, { ...model, modelKey: "x' OR '1'='1" } as unknown as typeof model, pad([1]), 5)).rejects.toThrow('INVALID_QUERY_VECTOR');
  });

  it('파일 이름의 경로 조작은 저장 위치에 영향을 주지 않는다', async () => {
    const body = Buffer.from('경로 시험 문서', 'utf8');
    const r = await w.c.lead.post('/files/upload-intent', { purpose: 'RAG_DOCUMENT', fileName: '../../etc/passwd.txt', mimeType: 'text/plain', sizeBytes: body.byteLength, sha256: sha(body) });
    if (r.status === 201) expect(decodeURIComponent(r.body.data.uploadUrl as string)).not.toMatch(/\.\.|passwd/);
    else expect(r.status).toBe(400);
  });

  it('제목의 HTML은 글자로만 다루고, 출처 주소는 http(s)만 받는다', async () => {
    const f = await d.upload(w.c.lead, '메타데이터 시험 문서');
    const base = { fileId: f.fileId, category: 'OTHER', usageRightsConfirmed: true };
    for (const sourceUrl of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,<script>1</script>']) {
      expect((await w.c.lead.post('/knowledge/documents', { ...base, title: '주소 시험', sourceUrl })).status).toBe(400);
    }
    const title = '<img src=x onerror=alert(1)>';
    const r = await w.c.lead.post('/knowledge/documents', { ...base, title });
    expect(r.status).toBe(201);
    expect(r.body.data.title).toBe(title);
    expect(r.headers['content-type']).toMatch(/application\/json/);
  });

  it('너무 긴 질문과 계약에 없는 필드는 거부한다', async () => {
    expect((await w.c.plain.post('/knowledge/search', { query: '가'.repeat(5000) })).status).toBe(400);
    for (const extra of [{ organizationId: w.b.id }, { role: 'ADMIN' }, { documentIds: [w.b.id] }]) {
      expect((await w.c.plain.post('/knowledge/search', { query: '통증 점수', ...extra })).status).toBe(400);
    }
  });
});
