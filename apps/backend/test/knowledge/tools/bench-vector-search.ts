/**
 * STEP 16 벡터 검색 확장성 측정 — 운영 KnowledgeSearchRepository SQL로 exact와 HNSW를 비교한다.
 *
 *   KNOWLEDGE_EVAL_DATABASE_URL=postgresql://.../remove_rag_eval_test yarn workspace @remove/backend bench:knowledge-vectors <out.json> [1000,10000,50000]
 *
 * 벡터는 합성 값(384차원, 군집 200개 + 잡음)이다. 검색 품질이 아니라 지연·재현율 손실·크기만 잰다.
 * 기관 A가 98%, 기관 B가 2%를 가진다. B로 검색하면 권한 조건이 결과 대부분을 걸러 내는 상황이 된다.
 * DB 이름이 _eval_test로 끝나지 않으면 중단한다(실행할 때마다 비운다).
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaService } from '../../../src/database/prisma.service.js';
import { PrismaClient } from '../../../src/generated/prisma/client.js';
import { KnowledgeSearchRepository, vectorLiteral } from '../../../src/knowledge/knowledge-search.repository.js';
import { DENSE_TOP, HNSW_EF_SEARCH, embeddingModelByKey } from '../../../src/knowledge/knowledge.constants.js';
import { truncateAll } from '../../database/test-db.js';

const url = process.env.KNOWLEDGE_EVAL_DATABASE_URL ?? '';
if (!url || !new URL(url).pathname.endsWith('_eval_test')) throw new Error('KNOWLEDGE_EVAL_DATABASE_URL은 이름이 _eval_test로 끝나는 평가 전용 DB여야 합니다.');
const out = process.argv[2];
if (!out) throw new Error('사용법: bench:knowledge-vectors <out.json> [sizes]');
const SIZES = (process.argv[3] ?? '1000,10000,50000').split(',').map(Number);
const QUERIES = 100;
const EF_SWEEP = [20, 40, 100, 200, 400];
const INDEX = 'knowledge_embeddings_hnsw_e5_small_idx';

const queries: string[] = [];
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 1 }) });
const repo = new KnowledgeSearchRepository(prisma as unknown as PrismaService);
const modelKey = (await prisma.$queryRaw<{ def: string }[]>`SELECT indexdef AS def FROM pg_indexes WHERE indexname = ${INDEX}`)[0]!.def.match(/model_key[^']*'([^']+)'/)![1]!;
const model = embeddingModelByKey(modelKey)!;

// 고정 Seed 난수(mulberry32) + Box–Muller
let seed = 42;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const unit = (v: number[]) => {
  const n = Math.hypot(...v);
  return v.map((x) => Number((x / n).toFixed(6)));
};
const centers = Array.from({ length: 200 }, () => unit(Array.from({ length: model.dimension }, gauss)));
const sample = () => {
  const c = centers[Math.floor(rand() * centers.length)]!;
  return unit(c.map((x) => x + (gauss() * 0.7) / Math.sqrt(model.dimension)));
};
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Number(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!.toFixed(2));
};

async function version(organizationId: string, userId: string, count: number): Promise<string> {
  const d = await prisma.knowledgeDocument.create({ data: { organizationId, visibility: 'ORGANIZATION', title: '합성', category: 'OTHER', createdByUserId: userId } });
  const sha = randomUUID().replaceAll('-', '').repeat(2);
  const m = await prisma.mediaAsset.create({ data: { organizationId, ownerUserId: userId, mediaType: 'DOCUMENT', bucket: 'eval', storageKey: randomUUID(), mimeType: 'text/plain', sizeBytes: 1n, checksum: sha, purpose: 'RAG_DOCUMENT', status: 'READY' } });
  const now = new Date();
  const v = await prisma.knowledgeDocumentVersion.create({
    data: { organizationId, documentId: d.id, versionNumber: 1, mediaAssetId: m.id, sourceFormat: 'TXT', fileSha256: sha, status: 'PUBLISHED', progress: 100, createdByUserId: userId, reviewedByUserId: userId, reviewedAt: now, publishedAt: now, chunkCount: count },
  });
  await prisma.knowledgeDocument.update({ where: { id: d.id }, data: { activeVersionId: v.id } });
  return v.id;
}

async function measure(organizationId: string, qs: number[][], sweep: boolean) {
  const run = async (mode: 'exact' | 'hnsw', ef = HNSW_EF_SEARCH) => {
    const ms: number[] = [];
    const ids: string[][] = [];
    for (const q of qs.slice(0, 5)) await repo.dense({ organizationId }, model, q, DENSE_TOP, mode, ef); // 예열
    for (const q of qs) {
      const t = performance.now();
      const r = await repo.dense({ organizationId }, model, q, DENSE_TOP, mode, ef);
      ms.push(performance.now() - t);
      ids.push(r.map((x) => x.chunkId));
    }
    return { ms, ids };
  };
  const exact = await run('exact');
  const before = await scans();
  const hnsw = await run('hnsw');
  const indexScans = (await scans()) - before;
  const recalls = (ids: string[][]) => exact.ids.map((e, i) => e.filter((x) => ids[i]!.includes(x)).length / Math.max(1, e.length));
  const avg = (xs: number[]) => Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(4));
  const recall = recalls(hnsw.ids);
  const efSweep = [];
  for (const ef of sweep ? EF_SWEEP : []) {
    const r = await run('hnsw', ef);
    efSweep.push({ ef, p50Ms: pct(r.ms, 50), p95Ms: pct(r.ms, 95), recallAt20: avg(recalls(r.ids)) });
  }
  return {
    exact: { p50Ms: pct(exact.ms, 50), p95Ms: pct(exact.ms, 95) },
    hnsw: { p50Ms: pct(hnsw.ms, 50), p95Ms: pct(hnsw.ms, 95), recallAt20: avg(recall), minRecallAt20: Math.min(...recall), fewerThan20: hnsw.ids.filter((x, i) => x.length < exact.ids[i]!.length).length, indexScans, expectedScans: qs.length + 5 },
    ...(sweep ? { efSweep } : {}),
  };
}
/** 색인이 실제로 쓰였는지 PostgreSQL 통계로 확인한다 */
async function scans(): Promise<number> {
  await prisma.$executeRawUnsafe('SELECT pg_stat_force_next_flush()');
  await new Promise((r) => setTimeout(r, 200));
  return Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT idx_scan AS n FROM pg_stat_user_indexes WHERE indexrelname = ${INDEX}`)[0]?.n ?? 0);
}
const size = async (rel: string) => Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT pg_relation_size('${rel}') AS n`))[0]!.n);

// Docker 기본 공유 메모리(64 MB)에서는 병렬 색인 생성이 실패한다(docs/130). 측정은 단일 작업으로 만든다
await prisma.$executeRawUnsafe('SET max_parallel_maintenance_workers = 0');
await prisma.$executeRawUnsafe("SET maintenance_work_mem = '256MB'");
const indexDef = (await prisma.$queryRaw<{ def: string }[]>`SELECT indexdef AS def FROM pg_indexes WHERE indexname = ${INDEX}`)[0]!.def;
const results: unknown[] = [];
try {
  for (const n of SIZES) {
    await truncateAll(prisma);
    await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS ${INDEX}`);
    const user = await prisma.user.create({ data: { email: 'bench@example.test', displayName: '측정', status: 'ACTIVE' } });
    const org = async () => (await prisma.organization.create({ data: { name: '측정', slug: `bench-${randomUUID().slice(0, 8)}`, isDemo: true } })).id;
    const [a, b] = [await org(), await org()];
    const nb = Math.round(n * 0.02);
    for (const [o, count] of [[a, n - nb], [b, nb]] as const) {
      const vid = await version(o, user.id, count);
      await prisma.$executeRaw`INSERT INTO knowledge_chunks (id, organization_id, document_version_id, chunk_index, content, search_text, content_hash, source_start, source_end, section_path, token_count)
        SELECT gen_random_uuid(), ${o}::uuid, ${vid}::uuid, i, 'chunk ' || i, 'chunk ' || i, encode(sha256(i::text::bytea), 'hex'), i * 10, i * 10 + 9, '{}', 3 FROM generate_series(0, ${count - 1}::int) i`;
      for (let s = 0; s < count; s += 500) {
        const vs = Array.from({ length: Math.min(500, count - s) }, () => vectorLiteral(sample()));
        await prisma.$executeRaw`INSERT INTO knowledge_embeddings (chunk_id, model_key, dimension, embedding)
          SELECT c.id, ${model.modelKey}, ${model.dimension}, t.v::vector FROM unnest(${vs}::text[]) WITH ORDINALITY t(v, i) JOIN knowledge_chunks c ON c.document_version_id = ${vid}::uuid AND c.chunk_index = ${s}::int + t.i - 1`;
      }
    }
    const t = performance.now();
    await prisma.$executeRawUnsafe(indexDef);
    const buildMs = Math.round(performance.now() - t);
    await prisma.$executeRawUnsafe('ANALYZE knowledge_chunks, knowledge_embeddings, knowledge_documents, knowledge_document_versions');
    const qs = Array.from({ length: QUERIES }, sample);
    const row = {
      vectors: n,
      indexBuildMs: buildMs,
      embeddingTableBytes: Number((await prisma.$queryRaw<{ n: bigint }[]>`SELECT pg_table_size('knowledge_embeddings') AS n`)[0]!.n),
      hnswIndexBytes: await size(INDEX),
      broadScope: { visibleVectors: n - nb, ...(await measure(a, qs, true)) },
      narrowScope: { visibleVectors: nb, ...(await measure(b, qs, false)) },
    };
    results.push(row);
    console.log(JSON.stringify(row));
  }
  // 실제로 어떤 계획이 쓰이는지 남긴다(마지막 규모)
  const vec = vectorLiteral(sample());
  for (const [name, sql] of [
    ['exact', `SELECT c.id FROM knowledge_embeddings e JOIN knowledge_chunks c ON c.id = e.chunk_id JOIN knowledge_document_versions v ON v.id = c.document_version_id JOIN knowledge_documents d ON d.id = v.document_id WHERE e.model_key = '${model.modelKey}' AND d.active_version_id = v.id AND v.status = 'PUBLISHED' ORDER BY e.embedding <=> '${vec}'::vector, c.id LIMIT 20`],
    ['hnsw', `SELECT c.id FROM knowledge_embeddings e JOIN knowledge_chunks c ON c.id = e.chunk_id JOIN knowledge_document_versions v ON v.id = c.document_version_id JOIN knowledge_documents d ON d.id = v.document_id WHERE e.model_key = '${model.modelKey}' AND d.active_version_id = v.id AND v.status = 'PUBLISHED' ORDER BY (e.embedding::vector(${model.dimension})) <=> '${vec}'::vector(${model.dimension}) LIMIT 20`],
  ] as const) {
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT set_config('hnsw.iterative_scan', 'strict_order', true), set_config('hnsw.ef_search', '${HNSW_EF_SEARCH}', true)`);
      return tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`);
    });
    queries.push(`-- ${name}`, ...plan.map((p) => p['QUERY PLAN'].replace(/'\[[^']*\]'/g, "'[…]'")));
  }
} finally {
  await truncateAll(prisma);
  await prisma.$executeRawUnsafe(indexDef.replace('CREATE INDEX', 'CREATE INDEX IF NOT EXISTS'));
}
const [pg] = await prisma.$queryRaw<{ v: string; ext: string }[]>`SELECT version() AS v, (SELECT extversion FROM pg_extension WHERE extname = 'vector') AS ext`;
writeFileSync(out, `${JSON.stringify({ synthetic: true, dimension: model.dimension, top: DENSE_TOP, queries: QUERIES, efSearch: HNSW_EF_SEARCH, postgres: pg!.v, pgvector: pg!.ext, results, plans: queries }, null, 1)}\n`);
await prisma.$disconnect();
