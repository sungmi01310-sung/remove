import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { ChunkingOptions, KnowledgeCitationOut, KnowledgeProcessResponse, KnowledgeVersionStatus } from '@remove/shared-types';
import { KNOWLEDGE_PROCESSING_STATUSES } from '@remove/shared-types';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma, type AIJob } from '../generated/prisma/client.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { KnowledgeAiClient, type CallOptions } from './knowledge-ai.client.js';
import { KnowledgeCorpusService } from './knowledge-corpus.service.js';
import type { StoredClaim } from './knowledge-questions.service.js';
import { KnowledgeRetrievalService } from './knowledge-retrieval.service.js';
import { retrievalDebug } from './knowledge-search.service.js';
import { vectorLiteral } from './knowledge-search.repository.js';
import { EMBED_BATCH, embeddingModelByKey, type EmbeddingModel } from './knowledge.constants.js';

type Tx = Prisma.TransactionClient;
/** 작업 행을 잠근 트랜잭션 안에서 결과를 저장한다. 오류 코드를 돌려주면 저장하지 않고 실패로 끝낸다. */
export type SaveFn = (tx: Tx) => Promise<string | null>;
interface JobPayload {
  versionId?: string;
  fileSha256?: string;
  modelKey?: string;
  llmModelId?: string;
  promptVersion?: string;
}
const payload = (row: AIJob) => (row.inputPayload ?? {}) as JobPayload;
const PROCESSING = [...KNOWLEDGE_PROCESSING_STATUSES];
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * STEP 16 작업 처리(AnalysisProcessor가 점유·임대·재시도·취소를 맡고, 여기서는 작업 내용만 다룬다).
 * 저장은 항상 이 시도가 아직 유효한지 확인한 뒤 한다. 임베딩은 묶음마다 저장하므로 중단돼도 남은 것만 이어서 한다.
 */
@Injectable()
export class KnowledgeJobHandler {
  private readonly logger = new Logger('KnowledgeJob');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly ai: KnowledgeAiClient,
    private readonly corpus: KnowledgeCorpusService,
    private readonly retrieval: KnowledgeRetrievalService,
    private readonly access: KnowledgeAccessPolicy,
    private readonly metrics: MetricsService,
  ) {}

  /** 실행 직전 재확인(요청자의 활성 Membership은 AnalysisProcessor가 먼저 확인) */
  async precheck(row: AIJob, role: string): Promise<string | null> {
    if (!this.config.knowledgeEnabled) return 'KNOWLEDGE_DISABLED';
    if (row.jobType === 'KNOWLEDGE_EMBEDDING_REBUILD') return role === 'ADMIN' ? null : 'REQUESTER_NOT_AUTHORIZED';
    if (role !== 'THERAPIST') return 'REQUESTER_NOT_AUTHORIZED';
    if (row.jobType === 'KNOWLEDGE_INDEXING') return this.versionStillValid(row, this.prisma);
    const q = await this.prisma.knowledgeQuestion.findFirst({ where: { id: row.knowledgeQuestionId!, organizationId: row.organizationId, purgedAt: null }, select: { id: true } });
    return q ? null : 'KNOWLEDGE_QUESTION_EXPIRED';
  }

  private async versionStillValid(row: AIJob, db: Tx | PrismaService): Promise<string | null> {
    const g = await this.access.grantsOf(row.requestedByMembershipId!, row.organizationId, db);
    if (!g.canManage) return 'KNOWLEDGE_PERMISSION_REVOKED';
    const v = await db.knowledgeDocumentVersion.findFirst({
      where: { id: payload(row).versionId, organizationId: row.organizationId, documentId: row.knowledgeDocumentId!, status: { in: PROCESSING }, document: { deletedAt: null } },
      select: { fileSha256: true },
    });
    return v?.fileSha256 === payload(row).fileSha256 ? null : 'KNOWLEDGE_VERSION_CHANGED';
  }

  async execute(row: AIJob, attemptId: string, o: CallOptions): Promise<SaveFn> {
    try {
      if (row.jobType === 'KNOWLEDGE_INDEXING') return await this.index(row, attemptId, o);
      if (row.jobType === 'KNOWLEDGE_EMBEDDING_REBUILD') return await this.rebuild(row, attemptId, o);
      return await this.answer(row, attemptId, o);
    } catch (error) {
      // 문서 거부 사유 등 세부 코드를 작업 오류 코드로 쓴다
      if (error instanceof AiServerError && error.detail) throw new AiServerError(error.reason, error.httpStatus, error.detail, error.retryable);
      throw error;
    }
  }

  /** 이 시도가 아직 유효할 때만 쓴다. 취소·교체됐으면 중단한다. */
  private async fenced<T>(row: AIJob, attemptId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        const ok = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM ai_jobs WHERE id = ${row.id}::uuid AND current_attempt_id = ${attemptId}::uuid AND status = 'RUNNING' FOR SHARE`;
        if (!ok.length) throw new AiServerError('CANCELLED');
        return fn(tx);
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }

  private async progress(row: AIJob, attemptId: string, value: number): Promise<void> {
    await this.prisma.aIJob.updateMany({ where: { id: row.id, currentAttemptId: attemptId, status: 'RUNNING' }, data: { progress: value } });
  }

  // ── 문서 처리 ────────────────────────────────────────

  private async index(row: AIJob, attemptId: string, o: CallOptions): Promise<SaveFn> {
    const versionId = payload(row).versionId!;
    const stage = async (status: KnowledgeVersionStatus, value: number) => {
      const moved = await this.fenced(row, attemptId, (tx) =>
        tx.knowledgeDocumentVersion.updateMany({ where: { id: versionId, status: { in: PROCESSING } }, data: { status, progress: value, errorCode: null } }),
      );
      if (moved.count === 0) throw new AiServerError('CANCELLED');
      await this.progress(row, attemptId, value);
    };
    const v = await this.prisma.knowledgeDocumentVersion.findUniqueOrThrow({ where: { id: versionId }, include: { document: true, mediaAsset: true } });
    const models = await this.corpus.requiredModels(v.document);
    const stored = await this.prisma.knowledgeChunk.count({ where: { documentVersionId: versionId } });
    if (stored === 0 || stored !== v.chunkCount) {
      await stage('PARSING', 10);
      const res = await this.ai.process(
        {
          schemaVersion: '1.0',
          requestId: o.requestId,
          organizationId: row.organizationId,
          documentVersionId: versionId,
          title: v.document.title,
          sourceFormat: v.sourceFormat,
          file: { bucket: v.mediaAsset.bucket, key: v.mediaAsset.storageKey, sizeBytes: Number(v.mediaAsset.sizeBytes), sha256: v.fileSha256, mimeType: v.mediaAsset.mimeType },
          embeddingModelId: models[0]!.modelId,
        },
        o,
      );
      await stage('CHUNKING', 30);
      await this.fenced(row, attemptId, (tx) => this.storeChunks(tx, row.organizationId, versionId, res));
      this.metrics.ragDocumentsProcessed.inc({ source_format: v.sourceFormat });
    }
    await stage('EMBEDDING', 40);
    for (const [i, m] of models.entries()) {
      const from = 40 + (50 * i) / models.length;
      await this.embedMissing(row, attemptId, o, m, Prisma.sql`FROM knowledge_chunks c WHERE c.document_version_id = ${versionId}::uuid`, async (done, total) => {
        const value = Math.round(from + ((50 / models.length) * done) / total);
        await this.prisma.knowledgeDocumentVersion.updateMany({ where: { id: versionId, status: 'EMBEDDING' }, data: { progress: value } });
        await this.progress(row, attemptId, value);
      });
    }
    await stage('INDEXING', 95);
    return async (tx) => {
      const problem = await this.versionStillValid(row, tx);
      if (problem) return problem;
      for (const m of models) if ((await this.corpus.missingEmbeddings(versionId, m.modelKey, tx)) > 0) return 'EMBEDDING_INCOMPLETE';
      await tx.knowledgeDocumentVersion.update({ where: { id: versionId }, data: { status: 'READY_FOR_REVIEW', progress: 100, errorCode: null } });
      return null;
    };
  }

  private async storeChunks(tx: Tx, organizationId: string, versionId: string, r: KnowledgeProcessResponse): Promise<void> {
    await tx.knowledgeChunk.deleteMany({ where: { documentVersionId: versionId } });
    await tx.knowledgeChunk.createMany({
      data: r.chunks.map((c) => ({
        organizationId,
        documentVersionId: versionId,
        chunkIndex: c.index,
        content: c.content,
        searchText: c.searchText,
        contentHash: c.contentHash,
        sourceStart: c.sourceStart,
        sourceEnd: c.sourceEnd,
        pageStart: c.pageStart,
        pageEnd: c.pageEnd,
        sectionPath: c.sectionPath,
        tokenCount: c.tokenCount,
      })),
    });
    await tx.knowledgeDocumentVersion.update({
      where: { id: versionId },
      data: {
        extractedTextSha256: r.sourceTextSha256,
        parserVersion: `${r.parserName}@${r.parserVersion}`.slice(0, 80),
        normalizerVersion: r.normalizerVersion.slice(0, 40),
        chunkerVersion: r.chunkerVersion.slice(0, 40),
        chunkingConfig: r.chunking satisfies ChunkingOptions as unknown as Prisma.InputJsonValue,
        chunkingConfigHash: r.chunkingConfigHash,
        pageSpans: r.pages.map((p) => [p.pageNumber, p.start, p.end]),
        pageCount: r.pageCount,
        characterCount: r.characterCount,
        chunkCount: r.chunks.length,
        warnings: r.warnings.map((w) => w.slice(0, 64)),
      },
    });
  }

  /** 아직 벡터가 없는 조각만 묶음으로 임베딩해 바로 저장한다 */
  private async embedMissing(row: AIJob, attemptId: string, o: CallOptions, m: EmbeddingModel, target: Prisma.Sql, onBatch: (done: number, total: number) => Promise<void>): Promise<void> {
    const missing = Prisma.sql`NOT EXISTS (SELECT 1 FROM knowledge_embeddings e WHERE e.chunk_id = c.id AND e.model_key = ${m.modelKey})`;
    const [{ n } = { n: 0n }] = await this.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n ${target} AND ${missing}`;
    const total = Number(n);
    let done = 0;
    for (;;) {
      const batch = await this.prisma.$queryRaw<{ id: string; text: string }[]>`SELECT c.id, c.search_text AS text ${target} AND ${missing} ORDER BY c.id LIMIT ${EMBED_BATCH}`;
      if (!batch.length) return;
      const vectors = await this.ai.embed(m, 'PASSAGE', batch.map((b) => b.text), o);
      const values = batch.map((b, i) => Prisma.sql`(${b.id}::uuid, ${m.modelKey}, ${m.dimension}, ${vectorLiteral(vectors[i]!)}::vector)`);
      const written = await this.fenced(row, attemptId, async (tx) => {
        // 그 사이 삭제된 조각은 건너뛴다
        const alive = new Set((await tx.$queryRaw<{ id: string }[]>`SELECT id FROM knowledge_chunks WHERE id = ANY(${batch.map((b) => b.id)}::uuid[]) FOR KEY SHARE`).map((r) => r.id));
        const rows = values.filter((_, i) => alive.has(batch[i]!.id));
        if (rows.length) await tx.$executeRaw`INSERT INTO knowledge_embeddings (chunk_id, model_key, dimension, embedding) VALUES ${Prisma.join(rows)} ON CONFLICT DO NOTHING`;
        return rows.length;
      });
      this.metrics.ragEmbeddingsStored.inc({ model: m.modelId }, written);
      done += batch.length;
      await onBatch(Math.min(done, total), Math.max(total, 1));
    }
  }

  // ── 재색인 ───────────────────────────────────────────

  private async rebuild(row: AIJob, attemptId: string, o: CallOptions): Promise<SaveFn> {
    const indexId = row.knowledgeIndexId!;
    const model = embeddingModelByKey(payload(row).modelKey ?? '');
    if (!model) throw new AiServerError('UNEXPECTED_RESPONSE', undefined, 'KNOWLEDGE_MODEL_UNAVAILABLE', false);
    const org = row.organizationId;
    await this.embedMissing(row, attemptId, o, model, this.corpus.indexTarget(org), async (done, total) => {
      const c = await this.corpus.indexCounts(org, model.modelKey);
      await this.prisma.knowledgeEmbeddingIndex.updateMany({ where: { id: indexId, status: 'BUILDING' }, data: { targetChunks: c.target, embeddedChunks: c.target - c.missing } });
      await this.progress(row, attemptId, Math.round(10 + (85 * done) / total));
    });
    return async (tx) => {
      await this.corpus.lock(tx, org);
      const c = await this.corpus.indexCounts(org, model.modelKey, tx);
      if (c.missing > 0) return 'EMBEDDING_INCOMPLETE';
      const r = await tx.knowledgeEmbeddingIndex.updateMany({ where: { id: indexId, status: 'BUILDING' }, data: { status: 'READY', targetChunks: c.target, embeddedChunks: c.target, errorCode: null } });
      return r.count === 1 ? null : 'KNOWLEDGE_VERSION_CHANGED';
    };
  }

  // ── 답변 생성 ────────────────────────────────────────

  private async answer(row: AIJob, attemptId: string, o: CallOptions): Promise<SaveFn> {
    const started = performance.now();
    const q = await this.prisma.knowledgeQuestion.findUniqueOrThrow({ where: { id: row.knowledgeQuestionId! } });
    if (!q.questionText) throw new AiServerError('UNEXPECTED_RESPONSE', undefined, 'KNOWLEDGE_QUESTION_EXPIRED', false);
    // 요청 때가 아니라 지금의 권한 범위로 검색한다
    const scope = { organizationId: row.organizationId, category: q.category };
    const r = await this.retrieval.candidates(scope, q.questionText, o);
    await this.progress(row, attemptId, 40);
    const res = await this.ai.answer(
      {
        schemaVersion: '1.0',
        requestId: o.requestId,
        question: q.questionText,
        embeddingModelKey: r.model.modelKey,
        candidates: r.candidates,
        organizationId: row.organizationId,
        questionId: q.id,
        llmModelId: payload(row).llmModelId!,
        promptVersion: payload(row).promptVersion!,
      },
      o,
    );
    const totalMs = performance.now() - started;
    const generationMs = Math.round(res.timings.llmMs ?? 0);
    if (res.retrieval) await this.retrieval.log('ANSWER', row.organizationId, r, res.retrieval, res.items.filter((i) => i.sourceId).length, totalMs);
    this.metrics.ragAnswers.inc({ status: res.status });
    if (generationMs) this.metrics.ragStageDuration.observe({ stage: 'generation' }, generationMs / 1000);

    const claims: StoredClaim[] = res.claims.map((c) => ({ claimId: c.claimId, text: c.text, reviewFlags: c.reviewFlags, textOverlap: c.textOverlap }));
    const refs: { ref: string; c: KnowledgeCitationOut }[] = [
      ...res.claims.flatMap((c) => c.citations.map((x) => ({ ref: c.claimId, c: x }))),
      ...res.conflicts.flatMap((c, i) => c.sides.map((x) => ({ ref: `conflict-${i + 1}`, c: x }))),
    ];
    const debug = res.retrieval ? { ...retrievalDebug(r, res.retrieval, res.items, totalMs) } : null;
    if (debug) debug.timings.generationMs = generationMs;
    return async (tx) => {
      const versionIds = [...new Set(refs.map((x) => x.c.documentVersionId))];
      if (versionIds.length) {
        // 생성하는 동안 철회·교체된 문서를 인용한 답변은 저장하지 않는다. 잠가서 저장과 철회가 엇갈리지 않게 한다.
        const live = await tx.$queryRaw<{ id: string }[]>`
          SELECT v.id FROM knowledge_document_versions v JOIN knowledge_documents d ON d.id = v.document_id
          WHERE v.id = ANY(${versionIds}::uuid[]) AND v.status = 'PUBLISHED' AND d.active_version_id = v.id AND d.deleted_at IS NULL
            AND (d.organization_id = ${row.organizationId}::uuid OR d.visibility = 'GLOBAL') FOR SHARE OF v`;
        if (live.length !== versionIds.length) return 'KNOWLEDGE_SOURCES_CHANGED';
      }
      const saved = await tx.knowledgeQuestion.updateMany({
        where: { id: q.id, purgedAt: null, answerStatus: null },
        data: {
          answerStatus: res.status,
          statusReason: res.statusReason,
          claims: claims as unknown as Prisma.InputJsonValue,
          limitations: res.limitations,
          rejectedClaimCount: res.rejectedClaims.length,
          retrieval: debug ? (debug as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          corpusVersion: r.corpusVersion,
          llmModelId: res.provider?.modelId ?? null,
          llmModelDigest: res.provider?.modelDigest ?? null,
          isMock: res.provider?.isMock ?? false,
          promptVersion: res.promptVersion,
          promptHash: res.promptHash,
          generationMs: res.provider ? generationMs : null,
          completedAt: new Date(),
        },
      });
      if (saved.count === 0) return 'KNOWLEDGE_QUESTION_EXPIRED';
      if (refs.length) {
        await tx.knowledgeCitation.createMany({
          data: refs.map(({ ref, c }, i) => ({
            organizationId: row.organizationId,
            questionId: q.id,
            ordinal: i + 1,
            claimRef: ref,
            documentVersionId: c.documentVersionId,
            chunkId: c.chunkId,
            integrity: c.integrity,
            sourceStart: c.sourceStart,
            sourceEnd: c.sourceEnd,
            quoteSha256: sha256(c.quote),
          })),
        });
      }
      return null;
    };
  }

  // ── 실패·중단 ────────────────────────────────────────

  /** 최종 실패를 대상(문서 버전·색인)에도 남긴다. 작업 실패 기록과 같은 트랜잭션. 공개 중인 기존 버전·색인은 건드리지 않는다. */
  async onFinalFailure(tx: Tx, row: AIJob, code: string): Promise<void> {
    const errorCode = code.slice(0, 64);
    if (row.jobType === 'KNOWLEDGE_INDEXING') await tx.knowledgeDocumentVersion.updateMany({ where: { id: payload(row).versionId, status: { in: PROCESSING } }, data: { status: 'FAILED', errorCode } });
    if (row.jobType === 'KNOWLEDGE_EMBEDDING_REBUILD') await tx.knowledgeEmbeddingIndex.updateMany({ where: { id: row.knowledgeIndexId!, status: 'BUILDING' }, data: { status: 'FAILED', errorCode } });
  }

  /** 취소·Worker 중단으로 진행 중 작업 없이 남은 처리 상태를 정리한다(정기 실행) */
  async reconcile(): Promise<{ versions: number; indexes: number }> {
    const active = Prisma.sql`('PENDING', 'QUEUED', 'RUNNING', 'RETRYING', 'CANCEL_REQUESTED')`;
    const versions = await this.prisma.$executeRaw`
      UPDATE knowledge_document_versions v SET status = 'FAILED', error_code = 'PROCESSING_INTERRUPTED', updated_at = now()
      WHERE v.status::text = ANY(${PROCESSING}::text[]) AND NOT EXISTS (
        SELECT 1 FROM ai_jobs j WHERE j.knowledge_document_id = v.document_id AND j.job_type = 'KNOWLEDGE_INDEXING' AND j.input_payload->>'versionId' = v.id::text AND j.status IN ${active})`;
    const indexes = await this.prisma.$executeRaw`
      UPDATE knowledge_embedding_indexes i SET status = 'FAILED', error_code = 'PROCESSING_INTERRUPTED', updated_at = now()
      WHERE i.status = 'BUILDING' AND i.updated_at < now() - interval '1 minute' AND NOT EXISTS (SELECT 1 FROM ai_jobs j WHERE j.knowledge_index_id = i.id AND j.status IN ${active})`;
    if (versions + indexes > 0) this.logger.warn({ message: 'knowledge_processing_reconciled', versions, indexes });
    return { versions, indexes };
  }

  /** 보관 기간이 지난 질문·답변 본문과 인용을 지운다(상태·건수만 남김). 오래된 검색 운영 기록도 정리한다. */
  async purge(): Promise<{ questions: number; deletedVersions: number }> {
    const now = new Date();
    const due = await this.prisma.knowledgeQuestion.findMany({ where: { purgedAt: null, expiresAt: { lt: now } }, take: 200, select: { id: true } });
    const ids = due.map((q) => q.id);
    if (ids.length) {
      await this.prisma.$transaction([
        this.prisma.knowledgeCitation.deleteMany({ where: { questionId: { in: ids } } }),
        this.prisma.knowledgeQuestion.updateMany({ where: { id: { in: ids } }, data: { questionText: null, claims: Prisma.DbNull, limitations: [], retrieval: Prisma.DbNull, purgedAt: now } }),
      ]);
    }
    await this.prisma.knowledgeRetrievalLog.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } });
    // 저장소에서 원본 파일이 실제로 지워진 버전만 DELETED로 끝낸다
    const deleted = await this.prisma.knowledgeDocumentVersion.updateMany({ where: { status: 'DELETING', mediaAsset: { status: 'DELETED' } }, data: { status: 'DELETED', deletedAt: now } });
    if (ids.length || deleted.count) this.logger.log({ message: 'knowledge_purged', questions: ids.length, deletedVersions: deleted.count });
    return { questions: ids.length, deletedVersions: deleted.count };
  }
}
