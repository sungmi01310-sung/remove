import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type {
  KnowledgeAnswerRequest, KnowledgeAnswerResponse, KnowledgeCandidateIn, KnowledgeEmbeddingRequest, KnowledgeProcessRequest, KnowledgeProcessResponse, KnowledgeRankRequest, KnowledgeRankResponse,
} from '@remove/shared-types';
import { AppConfigService } from '../../src/config/app-config.service.js';
import { ConsentPolicy } from '../../src/consents/consent.policy.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { AiServerError } from '../../src/integrations/ai/ai-integration.types.js';
import { AiIntegrationService } from '../../src/integrations/ai/ai-integration.service.js';
import { KnowledgeJobHandler } from '../../src/knowledge/knowledge-job.handler.js';
import { EMBEDDING_MODELS } from '../../src/knowledge/knowledge.constants.js';
import { MetricsService } from '../../src/metrics/metrics.service.js';
import { StorageObjectMissingError, StorageService } from '../../src/storage/storage.service.js';
import { AnalysisProcessor } from '../../src/worker/analysis.processor.js';
import { publisherWith, recordingQueue } from '../pipeline/helpers.js';
import { as, createApp, fixtures, type Client, type TestApp } from '../pose/helpers.js';

export const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
export const MOCK_LLM = 'mock-rule-extractor';

/** 메모리 저장소(테스트 더블) */
export class MemStorage {
  readonly objects = new Map<string, Buffer>();
  configured = true;
  bucket = 'remove-test';
  async presignPut(key: string) {
    return `memory://${key}`;
  }
  async head(key: string) {
    const b = this.objects.get(key);
    if (!b) throw new StorageObjectMissingError();
    return { size: b.byteLength, contentType: undefined };
  }
  async getStream(key: string) {
    const b = this.objects.get(key)!;
    return { body: Readable.from([b]), size: b.byteLength };
  }
  async copy(src: string, dst: string) {
    this.objects.set(dst, Buffer.from(this.objects.get(src)!));
  }
  async putObject(key: string, body: Buffer) {
    this.objects.set(key, Buffer.from(body));
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}

/** 단어 해시 벡터(결정적). 같은 낱말이 많을수록 코사인 유사도가 높다 — 실제 임베딩 모델이 아니다. */
export function hashVector(text: string, dimension: number): number[] {
  const v = Array.from({ length: dimension }, () => 0);
  v[0] = 0.05;
  for (const w of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const h = createHash('md5').update(w.slice(0, 2)).digest();
    v[h.readUInt32BE(0) % dimension]! += 1;
  }
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map((x) => x / n);
}

const cp = (s: string) => Array.from(s).length;

/** AI 서버 HTTP 호출만 대신한다. 응답은 실제 계약 모양이고, 저장·권한·검색 SQL은 실제 코드와 DB를 쓴다. */
export class FakeKnowledgeAi {
  calls: { path: string; body: unknown }[] = [];
  hooks: Partial<Record<'process' | 'embeddings' | 'rank' | 'answers', (body: unknown) => Promise<void> | void>> = {};
  editAnswer: ((r: KnowledgeAnswerResponse, req: KnowledgeAnswerRequest) => void) | null = null;
  constructor(private readonly storage: MemStorage) {}

  reset() {
    this.calls = [];
    this.hooks = {};
    this.editAnswer = null;
  }
  count(path: string) {
    return this.calls.filter((c) => c.path === path).length;
  }

  async request(url: string, o: { body?: unknown; signal?: AbortSignal } = {}) {
    const path = url.replace('/internal/v1/knowledge/', '');
    this.calls.push({ path, body: o.body });
    if (path === 'documents/process') {
      await this.hooks.process?.(o.body);
      return { data: this.process(o.body as KnowledgeProcessRequest) };
    }
    if (path === 'embeddings') {
      await this.hooks.embeddings?.(o.body);
      if (o.signal?.aborted) throw new AiServerError('CANCELLED');
      const b = o.body as KnowledgeEmbeddingRequest;
      const m = EMBEDDING_MODELS[b.modelId as keyof typeof EMBEDDING_MODELS];
      return { data: { schemaVersion: '1.0', ...m, normalized: true, vectors: b.texts.map((t) => hashVector(t, m.dimension)), durationMs: 1 } };
    }
    if (path === 'rank') {
      await this.hooks.rank?.(o.body);
      return { data: this.rank(o.body as KnowledgeRankRequest) };
    }
    if (path === 'answers') {
      await this.hooks.answers?.(o.body);
      const req = o.body as KnowledgeAnswerRequest;
      const res = this.answer(req);
      this.editAnswer?.(res, req);
      return { data: res };
    }
    if (path === 'models') {
      return {
        data: {
          schemaVersion: '1.0', enabled: true, retrievalConfigVersion: 'test', chunking: { strategy: 'SECTION', size: 256, overlap: 32 }, strategy: 'HYBRID_RRF', rerankerEnabled: false, promptVersion: 'rag-answer-v1',
          llmAvailable: true, llmUnavailableReason: null, llmModelId: MOCK_LLM,
          models: Object.values(EMBEDDING_MODELS).map((m) => ({ modelId: m.modelId, modelKey: m.modelKey, kind: 'EMBEDDING', license: 'MIT', dimension: m.dimension, maxSequenceLength: 512, installed: m.modelId !== 'bge-m3', loaded: false, active: false })),
        },
      };
    }
    throw new Error(`unexpected ${path}`);
  }

  /** 빈 줄로 나눈 문단 = 조각 */
  private process(r: KnowledgeProcessRequest): KnowledgeProcessResponse {
    const text = this.storage.objects.get(r.file.key)!.toString('utf8');
    let at = 0;
    const chunks: KnowledgeProcessResponse['chunks'] = [];
    for (const part of text.split('\n\n')) {
      const start = at;
      at += cp(part) + 2;
      if (!part.trim()) continue;
      chunks.push({ index: chunks.length, content: part, searchText: `${r.title}\n${part}`, sourceStart: start, sourceEnd: start + cp(part), pageStart: null, pageEnd: null, sectionPath: ['본문'], tokenCount: Math.max(1, cp(part)), contentHash: sha(part) });
    }
    return {
      schemaVersion: '1.0', documentVersionId: r.documentVersionId, parserName: 'test', parserVersion: '1', normalizerVersion: 'n1', chunkerVersion: 'c1', chunking: { strategy: 'SECTION', size: 256, overlap: 32 }, chunkingConfigHash: sha('cfg'),
      sourceTextSha256: sha(text), characterCount: cp(text), pageCount: null, pages: [], sectionCount: 1, chunks, warnings: [], timings: { parseMs: 1 },
    };
  }

  private rank(r: KnowledgeRankRequest): KnowledgeRankResponse {
    const score = (c: KnowledgeCandidateIn) => (c.denseRank ? 1 / (60 + c.denseRank) : 0) + (c.lexicalRank ? 1 / (60 + c.lexicalRank) : 0);
    const sorted = [...r.candidates].toSorted((a, b) => score(b) - score(a));
    const top = r.finalTop ?? 5;
    return {
      schemaVersion: '1.0',
      items: sorted.map((c, i) => ({
        chunkId: c.chunkId, rank: i + 1, denseRank: c.denseRank ?? null, denseScore: c.denseScore ?? null, lexicalRank: c.lexicalRank ?? null, lexicalScore: c.lexicalScore ?? null, rrfScore: score(c), fusedRank: i + 1, rerankerScore: null,
        sourceId: i < top ? `S${i + 1}` : null, excludedReason: i < top ? null : 'BELOW_FINAL_TOP',
      })),
      retrieval: {
        requestedStrategy: r.strategy ?? 'HYBRID_RRF', retrievalStrategy: r.strategy ?? 'HYBRID_RRF', retrievalConfigVersion: 'test', embeddingModelKey: r.embeddingModelKey ?? null, rerankerModelKey: null,
        denseCandidateCount: r.candidates.filter((c) => c.denseRank).length, lexicalCandidateCount: r.candidates.filter((c) => c.lexicalRank).length, fusedCandidateCount: r.candidates.length, finalContextCount: Math.min(top, sorted.length), contextTokenEstimate: 10,
        fusionMs: 0.1, rerankingMs: 0, evidenceWeak: sorted.length === 0, warnings: [],
      },
    };
  }

  /** 1순위 조각의 첫 문장을 그대로 인용하는 Mock 답변 */
  private answer(r: KnowledgeAnswerRequest): KnowledgeAnswerResponse {
    const ranked = this.rank(r);
    const first = r.candidates.find((c) => c.chunkId === ranked.items[0]?.chunkId);
    const quote = first ? Array.from(first.content).slice(0, 20).join('') : '';
    return {
      schemaVersion: '1.0', questionId: r.questionId, pipelineName: 'knowledge-answer-generation', pipelineVersion: '1.0.0', status: first ? 'ANSWERED' : 'INSUFFICIENT_EVIDENCE', statusReason: first ? null : 'NO_CANDIDATES',
      claims: first
        ? [{ claimId: 'claim-1', text: quote, textOverlap: 1, reviewFlags: [], citations: [{ sourceId: 'S1', chunkId: first.chunkId, documentId: first.documentId, documentVersionId: first.documentVersionId, integrity: 'VERIFIED', quote, sourceStart: first.sourceStart, sourceEnd: first.sourceStart + cp(quote) }] }]
        : [],
      conflicts: [], limitations: [], rejectedClaims: [], retrieval: ranked.retrieval, items: ranked.items,
      provider: first ? { providerType: 'MOCK', modelId: MOCK_LLM, upstreamModel: null, modelDigest: null, runtimeVersion: null, isMock: true } : null,
      promptVersion: r.promptVersion, promptHash: sha('prompt'), generationConfig: {}, schemaRetryCount: 0, tokenUsage: null, timings: { llmMs: 3 },
    };
  }
}

export type KnowledgeApp = TestApp & { storage: MemStorage; ai: FakeKnowledgeAi; processor: () => AnalysisProcessor; handler: KnowledgeJobHandler };

export async function createKnowledgeApp(): Promise<KnowledgeApp> {
  const storage = new MemStorage();
  const ai = new FakeKnowledgeAi(storage);
  const t = await createApp((b) => b.overrideProvider(StorageService).useValue(storage).overrideProvider(AiIntegrationService).useValue(ai));
  const get = <T>(token: new (...a: never[]) => T) => t.app.get<T>(token as never, { strict: false });
  const db = get(PrismaService);
  const handler = get(KnowledgeJobHandler);
  return Object.assign(t, {
    storage,
    ai,
    handler,
    processor: () => new AnalysisProcessor(db, ai as unknown as AiIntegrationService, new ConsentPolicy(db), get(AppConfigService), new MetricsService(), storage as unknown as StorageService, handler),
  });
}

export async function runJob(t: KnowledgeApp, jobId: string): Promise<string> {
  await publish(t);
  const row = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: jobId } });
  return t
    .processor()
    .process({ aiJobId: jobId, organizationId: row.organizationId, requestId: null, schemaVersion: '1.0' })
    .catch((e: Error) => `error:${e.message}`);
}

export async function publish(t: KnowledgeApp) {
  const queues = { main: recordingQueue(), speech: recordingQueue(), llm: recordingQueue(), knowledge: recordingQueue() };
  await publisherWith(t.prisma).publishBatch(queues.main.queue, queues.speech.queue, queues.llm.queue, queues.knowledge.queue);
  return { main: queues.main.added.length, speech: queues.speech.added.length, llm: queues.llm.added.length, knowledge: queues.knowledge.added.length };
}

/** 문서 작업 도우미: 업로드 → 등록 → 처리 → 공개 */
export function docs(t: KnowledgeApp) {
  async function upload(c: Client, text: string, mimeType = 'text/plain') {
    const body = Buffer.from(text, 'utf8');
    const intent = await c.post('/files/upload-intent', { purpose: 'RAG_DOCUMENT', fileName: 'guide.txt', mimeType, sizeBytes: body.byteLength, sha256: sha(body) });
    if (intent.status !== 201) return { status: intent.status, code: intent.body.error?.code as string, fileId: '' };
    t.storage.objects.set((intent.body.data.uploadUrl as string).replace('memory://', ''), body);
    const fileId = (intent.body.data.fileId ?? intent.body.data.file?.id) as string;
    const done = await c.post(`/files/${fileId}/complete`);
    return { status: done.status, code: done.body.error?.code as string, fileId };
  }
  async function create(c: Client, title: string, text: string, over: Record<string, unknown> = {}) {
    const f = await upload(c, text);
    const r = await c.post('/knowledge/documents', { fileId: f.fileId, title, category: 'CAPTURE', usageRightsConfirmed: true, ...over });
    if (r.status !== 201) throw new Error(`create ${r.status} ${JSON.stringify(r.body)}`);
    return { documentId: r.body.data.id as string, versionId: r.body.data.versions[0].id as string };
  }
  async function ingest(c: Client, versionId: string) {
    const r = await c.post(`/knowledge/versions/${versionId}/ingest`);
    if (r.status !== 202) throw new Error(`ingest ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data.activeJobId as string;
  }
  async function ready(c: Client, title: string, text: string, over: Record<string, unknown> = {}) {
    const d = await create(c, title, text, over);
    const outcome = await runJob(t, await ingest(c, d.versionId));
    if (outcome !== 'succeeded') throw new Error(`job ${outcome}`);
    return d;
  }
  const publishVersion = (c: Client, versionId: string) => c.post(`/knowledge/versions/${versionId}/publish`, { contentReviewed: true });
  async function published(c: Client, title: string, text: string, over: Record<string, unknown> = {}) {
    const d = await ready(c, title, text, over);
    const r = await publishVersion(c, d.versionId);
    if (r.status !== 200) throw new Error(`publish ${r.status} ${JSON.stringify(r.body)}`);
    return d;
  }
  async function ask(c: Client, question: string) {
    const r = await c.post('/knowledge/questions', { question });
    if (r.status !== 202) throw new Error(`ask ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data as { questionId: string; jobId: string };
  }
  const search = async (c: Client, query: string, over: Record<string, unknown> = {}) => {
    const r = await c.post('/knowledge/search', { query, limit: 10, ...over });
    if (r.status !== 200) throw new Error(`search ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data as { hits: { documentId: string; documentVersionId: string; content: string; title: string }[]; corpusVersion: string; debug: unknown };
  };
  return { upload, create, ingest, ready, published, publishVersion, ask, search };
}

/** 기관 A(관리자, 담당자 전권, 등록만, 공개만, 권한 없음, 환자) / 기관 B(담당자) */
export async function world(t: KnowledgeApp) {
  const f = fixtures(t.prisma);
  const a = await f.org();
  const b = await f.org();
  const grant = (membershipId: string, g: { canManage?: boolean; canPublish?: boolean; canPublishGlobal?: boolean }) => t.prisma.knowledgePermission.create({ data: { membershipId, ...g } });
  const m = {
    admin: await f.member(a.id, 'ADMIN'),
    lead: await f.member(a.id, 'THERAPIST'),
    editor: await f.member(a.id, 'THERAPIST'),
    approver: await f.member(a.id, 'THERAPIST'),
    plain: await f.member(a.id, 'THERAPIST'),
    patient: await f.member(a.id, 'PATIENT'),
    bLead: await f.member(b.id, 'THERAPIST'),
    bAdmin: await f.member(b.id, 'ADMIN'),
  };
  await grant(m.lead.membershipId, { canManage: true, canPublish: true });
  await grant(m.editor.membershipId, { canManage: true });
  await grant(m.approver.membershipId, { canPublish: true });
  await grant(m.bLead.membershipId, { canManage: true, canPublish: true });
  const c = {} as Record<keyof typeof m, Client>;
  for (const k of Object.keys(m) as (keyof typeof m)[]) c[k] = await as(t, m[k].email);
  return { f, a, b, m, c, grant };
}
