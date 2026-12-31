/**
 * STEP 16 검색 평가용 후보 생성 — 운영 코드의 KnowledgeSearchRepository SQL을 그대로 실행한다.
 *
 *   KNOWLEDGE_EVAL_DATABASE_URL=postgresql://.../remove_rag_eval_test yarn workspace @remove/backend eval:knowledge-candidates <dir>
 *
 * dir 안의 *.build.json(문서·조각·벡터·질문)을 평가 전용 DB에 넣고 질문마다 벡터·키워드 상위 20개를 <run>.cand.json으로 쓴다.
 * DB 이름이 _eval_test로 끝나지 않으면 중단한다(실행할 때마다 비운다).
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaService } from '../../../src/database/prisma.service.js';
import { Prisma, PrismaClient, type KnowledgeCategory, type KnowledgeSourceFormat } from '../../../src/generated/prisma/client.js';
import { KnowledgeSearchRepository, vectorLiteral } from '../../../src/knowledge/knowledge-search.repository.js';
import { DENSE_TOP, LEXICAL_TOP, embeddingModelByKey } from '../../../src/knowledge/knowledge.constants.js';
import { truncateAll } from '../../database/test-db.js';

interface Build {
  runId: string;
  modelKey: string;
  versions: {
    versionId: string; documentId: string; version: string; title: string; category: KnowledgeCategory; format: KnowledgeSourceFormat; scope: 'ORG_A' | 'ORG_B' | 'GLOBAL'; status: 'PUBLISHED' | 'SUPERSEDED' | 'REVOKED';
    chunks: { id: string; index: number; content: string; searchText: string; contentHash: string; sourceStart: number; sourceEnd: number; pageStart: number | null; pageEnd: number | null; sectionPath: string[]; tokenCount: number; vector: number[] }[];
  }[];
  questions: { id: string; text: string; vector: number[] }[];
}

const url = process.env.KNOWLEDGE_EVAL_DATABASE_URL ?? '';
if (!url || !new URL(url).pathname.endsWith('_eval_test')) throw new Error('KNOWLEDGE_EVAL_DATABASE_URL은 이름이 _eval_test로 끝나는 평가 전용 DB여야 합니다.');
const dir = process.argv[2];
if (!dir) throw new Error('사용법: eval:knowledge-candidates <dir> [--force]');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 2 }) });
const repo = new KnowledgeSearchRepository(prisma as unknown as PrismaService);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function load(b: Build): Promise<string> {
  await truncateAll(prisma);
  const model = embeddingModelByKey(b.modelKey)!;
  const user = await prisma.user.create({ data: { email: 'eval@example.test', displayName: '평가', status: 'ACTIVE' } });
  const org = async (name: string) => (await prisma.organization.create({ data: { name, slug: `eval-${randomUUID().slice(0, 8)}`, isDemo: true } })).id;
  const orgs = { ORG_A: await org('A'), ORG_B: await org('B') };
  const documents = new Map<string, string>();
  const numbers = new Map<string, number>();
  for (const v of b.versions) {
    const organizationId = v.scope === 'ORG_B' ? orgs.ORG_B : orgs.ORG_A;
    let documentId = documents.get(v.documentId);
    if (!documentId) {
      const d = await prisma.knowledgeDocument.create({ data: { organizationId, visibility: v.scope === 'GLOBAL' ? 'GLOBAL' : 'ORGANIZATION', title: v.title, category: v.category, createdByUserId: user.id } });
      documents.set(v.documentId, (documentId = d.id));
    }
    const fileSha256 = sha(v.versionId);
    const media = await prisma.mediaAsset.create({
      data: { organizationId, ownerUserId: user.id, mediaType: 'DOCUMENT', bucket: 'eval', storageKey: v.versionId, mimeType: 'text/plain', sizeBytes: 1n, checksum: fileSha256, purpose: 'RAG_DOCUMENT', status: 'READY' },
    });
    const n = (numbers.get(v.documentId) ?? 0) + 1;
    numbers.set(v.documentId, n);
    const now = new Date();
    const row = await prisma.knowledgeDocumentVersion.create({
      data: {
        organizationId, documentId, versionNumber: n, versionLabel: v.version, mediaAssetId: media.id, sourceFormat: v.format, fileSha256, status: v.status, progress: 100, createdByUserId: user.id, reviewedByUserId: user.id, reviewedAt: now,
        publishedAt: now, revokedAt: v.status === 'REVOKED' ? now : null, chunkCount: v.chunks.length,
      },
    });
    if (v.status === 'PUBLISHED') await prisma.knowledgeDocument.update({ where: { id: documentId }, data: { activeVersionId: row.id } });
    await prisma.knowledgeChunk.createMany({
      data: v.chunks.map(({ index, vector: _v, ...c }) => ({ ...c, chunkIndex: index, organizationId, documentVersionId: row.id })),
    });
    for (let i = 0; i < v.chunks.length; i += 100) {
      const rows = v.chunks.slice(i, i + 100).map((c) => Prisma.sql`(${c.id}::uuid, ${model.modelKey}, ${model.dimension}, ${vectorLiteral(c.vector)}::vector)`);
      await prisma.$executeRaw`INSERT INTO knowledge_embeddings (chunk_id, model_key, dimension, embedding) VALUES ${Prisma.join(rows)}`;
    }
  }
  await prisma.$executeRawUnsafe('ANALYZE knowledge_chunks, knowledge_embeddings, knowledge_documents, knowledge_document_versions');
  return orgs.ORG_A;
}

const force = process.argv.includes('--force');
const files = readdirSync(dir);
for (const f of files.filter((x) => x.endsWith('.build.json'))) {
  const out = f.replace('.build.json', '.cand.json');
  if (files.includes(out) && !force) continue;
  const b = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as Build;
  const scope = { organizationId: await load(b) };
  const model = embeddingModelByKey(b.modelKey)!;
  const questions = [];
  for (const q of b.questions) {
    const t0 = performance.now();
    const dense = await repo.dense(scope, model, q.vector, DENSE_TOP);
    const t1 = performance.now();
    const lexical = await repo.lexical(scope, q.text, LEXICAL_TOP);
    const t2 = performance.now();
    questions.push({ id: q.id, dense: dense.map((d) => [d.chunkId, d.score]), lexical: lexical.map((d) => [d.chunkId, d.score]), denseMs: t1 - t0, lexicalMs: t2 - t1 });
  }
  writeFileSync(path.join(dir, out), JSON.stringify({ runId: b.runId, denseTop: DENSE_TOP, lexicalTop: LEXICAL_TOP, questions }));
  console.log(b.runId, 'ok');
}
await prisma.$disconnect();
