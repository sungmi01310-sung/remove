import { Injectable } from '@nestjs/common';
import type { KnowledgeAdminJob, KnowledgeAdminMetrics, KnowledgeIndexView, KnowledgeMemberPermissionView, KnowledgeModelsResponse, Paged } from '@remove/shared-types';
import { AiJobsService } from '../ai-jobs/ai-jobs.service.js';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { PrismaService } from '../database/prisma.service.js';
import type { KnowledgeEmbeddingIndex } from '../generated/prisma/client.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import type { PageQueryDto, SetKnowledgePermissionDto } from './dto/knowledge.dto.js';
import { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { KnowledgeAiClient } from './knowledge-ai.client.js';
import { KnowledgeCorpusService } from './knowledge-corpus.service.js';
import { KnowledgeErrors } from './knowledge-errors.js';
import { KNOWLEDGE_JOB_TYPES, embeddingModel } from './knowledge.constants.js';

const DAY_MS = 86_400_000;

/** 관리자 운영 정보. 문서 제목·본문, 질문, 답변, 질문한 사람은 조회하지도 돌려주지도 않는다. */
@Injectable()
export class KnowledgeAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: KnowledgeAccessPolicy,
    private readonly corpus: KnowledgeCorpusService,
    private readonly ai: KnowledgeAiClient,
    private readonly jobs: AiJobsService,
    private readonly audit: AuditService,
  ) {}

  async metrics(ctx: AuthContext): Promise<KnowledgeAdminMetrics> {
    this.access.assertEnabled();
    const org = ctx.organizationId;
    const since = new Date(Date.now() - DAY_MS);
    const [docs, versions, counts, jobs, search, answers, byStatus, errors, storage, indexes] = await Promise.all([
      this.prisma.knowledgeDocument.count({ where: { organizationId: org, deletedAt: null } }),
      this.prisma.knowledgeDocumentVersion.groupBy({ by: ['status'], where: { organizationId: org }, _count: true }),
      this.prisma.$queryRaw<{ chunks: bigint; embeddings: bigint; bytes: bigint }[]>`
        SELECT (SELECT count(*) FROM knowledge_chunks WHERE organization_id = ${org}::uuid) AS chunks,
          (SELECT count(*) FROM knowledge_embeddings e JOIN knowledge_chunks c ON c.id = e.chunk_id WHERE c.organization_id = ${org}::uuid) AS embeddings,
          (SELECT coalesce(sum(m.size_bytes), 0) FROM media_assets m WHERE m.organization_id = ${org}::uuid AND m.purpose = 'RAG_DOCUMENT' AND m.status = 'READY')::bigint AS bytes`,
      this.prisma.$queryRaw<{ jobType: string; waiting: bigint; running: bigint; ok: bigint; failed: bigint }[]>`
        SELECT job_type::text AS "jobType", count(*) FILTER (WHERE status IN ('PENDING', 'QUEUED', 'RETRYING')) AS waiting, count(*) FILTER (WHERE status IN ('RUNNING', 'CANCEL_REQUESTED')) AS running,
          count(*) FILTER (WHERE status = 'SUCCEEDED' AND finished_at >= ${since}) AS ok, count(*) FILTER (WHERE status = 'FAILED' AND finished_at >= ${since}) AS failed
        FROM ai_jobs WHERE organization_id = ${org}::uuid AND job_type::text = ANY(${[...KNOWLEDGE_JOB_TYPES]}::text[]) GROUP BY 1`,
      this.prisma.$queryRaw<{ n: bigint; mean: number | null; p95: number | null }[]>`
        SELECT count(*) AS n, avg(total_ms)::float8 AS mean, percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms)::float8 AS p95
        FROM knowledge_retrieval_logs WHERE organization_id = ${org}::uuid AND kind = 'SEARCH' AND created_at >= ${since}`,
      this.prisma.$queryRaw<{ n: bigint; mean: number | null; p95: number | null }[]>`
        SELECT count(*) AS n, avg(generation_ms)::float8 AS mean, percentile_cont(0.95) WITHIN GROUP (ORDER BY generation_ms)::float8 AS p95
        FROM knowledge_questions WHERE organization_id = ${org}::uuid AND completed_at >= ${since}`,
      this.prisma.knowledgeQuestion.groupBy({ by: ['answerStatus'], where: { organizationId: org, completedAt: { gte: since } }, _count: true }),
      this.prisma.aIJob.groupBy({ by: ['errorCode'], where: { organizationId: org, jobType: { in: [...KNOWLEDGE_JOB_TYPES] }, status: 'FAILED', finishedAt: { gte: since } }, _count: true }),
      this.prisma.$queryRaw<{ chunks: bigint; embeddings: bigint }[]>`
        SELECT pg_total_relation_size('knowledge_chunks') AS chunks, pg_total_relation_size('knowledge_embeddings') AS embeddings`,
      this.listIndexes(ctx),
    ]);
    const n = (...s: string[]) => versions.filter((v) => s.includes(v.status)).reduce((a, v) => a + v._count, 0);
    const round = (x: number | null | undefined) => (x === null || x === undefined ? null : Math.round(x));
    return {
      documents: { total: docs, processing: n('VALIDATING', 'PARSING', 'CHUNKING', 'EMBEDDING', 'INDEXING'), failed: n('FAILED'), published: n('PUBLISHED'), readyForReview: n('READY_FOR_REVIEW') },
      chunks: Number(counts[0]!.chunks),
      embeddings: Number(counts[0]!.embeddings),
      jobs: jobs.map((j) => ({ jobType: j.jobType, waiting: Number(j.waiting), running: Number(j.running), succeeded24h: Number(j.ok), failed24h: Number(j.failed) })),
      search24h: { count: Number(search[0]!.n), meanMs: round(search[0]!.mean), p95Ms: round(search[0]!.p95) },
      answers24h: {
        count: Number(answers[0]!.n),
        meanGenerationMs: round(answers[0]!.mean),
        p95GenerationMs: round(answers[0]!.p95),
        byStatus: byStatus.filter((b) => b.answerStatus).map((b) => ({ status: b.answerStatus!, count: b._count })),
      },
      errors24h: errors.filter((e) => e.errorCode).map((e) => ({ code: e.errorCode!, count: e._count })),
      storage: { documentBytes: Number(counts[0]!.bytes), chunkTableBytes: Number(storage[0]!.chunks), embeddingTableBytes: Number(storage[0]!.embeddings) },
      indexes,
    };
  }

  async listJobs(ctx: AuthContext, q: PageQueryDto): Promise<Paged<KnowledgeAdminJob>> {
    this.access.assertEnabled();
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const where = { organizationId: ctx.organizationId, jobType: { in: [...KNOWLEDGE_JOB_TYPES] } };
    const [total, rows] = await Promise.all([
      this.prisma.aIJob.count({ where }),
      this.prisma.aIJob.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, select: { id: true, jobType: true, status: true, progress: true, attempts: true, errorCode: true, createdAt: true, finishedAt: true } }),
    ]);
    return { items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null })), page, pageSize, total };
  }

  async models(requestId: string): Promise<KnowledgeModelsResponse> {
    this.access.assertEnabled();
    try {
      return await this.ai.models(requestId);
    } catch (error) {
      if (error instanceof AiServerError) throw KnowledgeErrors.searchUnavailable(error.code ?? error.reason);
      throw error;
    }
  }

  // ── 권한 ─────────────────────────────────────────────

  async permissions(ctx: AuthContext): Promise<KnowledgeMemberPermissionView[]> {
    this.access.assertEnabled();
    const rows = await this.prisma.membership.findMany({
      where: { organizationId: ctx.organizationId, role: 'THERAPIST', status: 'ACTIVE' },
      orderBy: { user: { displayName: 'asc' } },
      select: { id: true, user: { select: { displayName: true } }, knowledgePermission: true },
    });
    return rows.map((m) => ({
      membershipId: m.id,
      name: m.user.displayName,
      canManage: m.knowledgePermission?.canManage ?? false,
      canPublish: m.knowledgePermission?.canPublish ?? false,
      canPublishGlobal: m.knowledgePermission?.canPublishGlobal ?? false,
    }));
  }

  /** 공용 문서 공개 권한은 여기서 바꿀 수 없다(운영 스크립트 전용) */
  async setPermission(ctx: AuthContext, membershipId: string, dto: SetKnowledgePermissionDto, requestId?: string): Promise<KnowledgeMemberPermissionView> {
    this.access.assertEnabled();
    const m = await this.prisma.membership.findFirst({ where: { id: membershipId, organizationId: ctx.organizationId, role: 'THERAPIST', status: 'ACTIVE' }, select: { id: true } });
    if (!m) throw AuthErrors.notFound();
    await this.prisma.$transaction(async (tx) => {
      const data = { canManage: dto.canManage, canPublish: dto.canPublish };
      await tx.knowledgePermission.upsert({ where: { membershipId }, create: { membershipId, ...data }, update: data });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'KNOWLEDGE_PERMISSION_CHANGED', resourceType: 'Membership', resourceId: membershipId, metadata: data });
    });
    return (await this.permissions(ctx)).find((p) => p.membershipId === membershipId)!;
  }

  // ── 재색인(모델 교체) ────────────────────────────────

  private indexView(i: KnowledgeEmbeddingIndex): KnowledgeIndexView {
    return {
      id: i.id,
      modelId: i.modelId,
      modelKey: i.modelKey,
      dimension: i.dimension,
      status: i.status,
      targetChunks: i.targetChunks,
      embeddedChunks: i.embeddedChunks,
      errorCode: i.errorCode,
      createdAt: i.createdAt.toISOString(),
      activatedAt: i.activatedAt?.toISOString() ?? null,
    };
  }

  async listIndexes(ctx: AuthContext): Promise<KnowledgeIndexView[]> {
    return (await this.prisma.knowledgeEmbeddingIndex.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: 'desc' } })).map((i) => this.indexView(i));
  }

  /** 새 모델로 다시 색인(대기용). 만드는 동안 기존 모델로 계속 검색한다. */
  async rebuild(ctx: AuthContext, modelId: string, idempotencyKey: string | undefined, requestId: string): Promise<KnowledgeIndexView> {
    this.access.assertEnabled();
    const model = embeddingModel(modelId)!;
    const state = await this.models(requestId);
    if (!state.models.some((m) => m.modelKey === model.modelKey && m.installed)) throw DomainErrors.invalidState('AI 서버에 설치되지 않은 모델입니다.', [{ field: 'modelId', reason: 'MODEL_NOT_INSTALLED' }]);
    const found = await this.prisma.$transaction(async (tx) => {
      const s = await this.corpus.lock(tx, ctx.organizationId);
      // 지금 쓰는 모델도 되돌릴 수 있도록 기록해 둔다
      const active = await this.corpus.activeModel(ctx.organizationId, tx);
      await tx.knowledgeEmbeddingIndex.upsert({
        where: { organizationId_modelKey: { organizationId: ctx.organizationId, modelKey: active.modelKey } },
        create: { organizationId: ctx.organizationId, ...active, status: 'ACTIVE', snapshotRevision: s.revision, activatedAt: new Date() },
        update: {},
      });
      if (active.modelKey === model.modelKey) throw DomainErrors.invalidState('이미 검색에 쓰고 있는 모델입니다.', [{ field: 'modelId', reason: 'ALREADY_ACTIVE' }]);
      const { target, missing } = await this.corpus.indexCounts(ctx.organizationId, model.modelKey, tx);
      const progress = { status: 'BUILDING' as const, snapshotRevision: s.revision, targetChunks: target, embeddedChunks: target - missing, errorCode: null };
      return tx.knowledgeEmbeddingIndex.upsert({
        where: { organizationId_modelKey: { organizationId: ctx.organizationId, modelKey: model.modelKey } },
        create: { organizationId: ctx.organizationId, ...model, ...progress },
        update: progress,
      });
    });
    try {
      await this.jobs.createKnowledgeJob(ctx, { jobType: 'KNOWLEDGE_EMBEDDING_REBUILD', target: { knowledgeIndexId: found.id }, inputPayload: { modelKey: model.modelKey }, idempotencyKey, requestId });
    } catch (error) {
      if (isUniqueViolation(error)) throw DomainErrors.conflict('이미 이 모델로 다시 색인하고 있습니다.');
      throw error;
    }
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'KNOWLEDGE_INDEX_REBUILD_REQUESTED', resourceType: 'KnowledgeEmbeddingIndex', resourceId: found.id, metadata: { modelKey: model.modelKey } });
    return this.indexView(found);
  }

  /** 검색 모델 전환(되돌리기도 같은 절차). 빠진 벡터가 하나라도 있으면 전환하지 않는다. */
  async activate(ctx: AuthContext, indexId: string, requestId?: string): Promise<KnowledgeIndexView> {
    this.access.assertEnabled();
    const row = await this.prisma.$transaction(async (tx) => {
      await this.corpus.lockGlobal(tx);
      await this.corpus.lock(tx, ctx.organizationId);
      const idx = await tx.knowledgeEmbeddingIndex.findFirst({ where: { id: indexId, organizationId: ctx.organizationId } });
      if (!idx) throw AuthErrors.notFound();
      if (idx.status !== 'READY' && idx.status !== 'RETIRED') throw DomainErrors.invalidState('완성된 색인만 전환할 수 있습니다.', [{ field: 'status', reason: idx.status }]);
      const { target, missing } = await this.corpus.indexCounts(ctx.organizationId, idx.modelKey, tx);
      if (missing > 0) throw DomainErrors.invalidState('새로 공개된 문서가 아직 이 색인에 없습니다. 다시 색인한 뒤 전환해 주세요.', [{ field: 'index', reason: 'EMBEDDING_INCOMPLETE' }]);
      await tx.knowledgeEmbeddingIndex.updateMany({ where: { organizationId: ctx.organizationId, status: 'ACTIVE' }, data: { status: 'RETIRED' } });
      await tx.knowledgeCorpusState.update({ where: { organizationId: ctx.organizationId }, data: { activeModelId: idx.modelId, activeModelKey: idx.modelKey, revision: { increment: 1 } } });
      const updated = await tx.knowledgeEmbeddingIndex.update({ where: { id: idx.id }, data: { status: 'ACTIVE', activatedAt: new Date(), targetChunks: target, embeddedChunks: target } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'KNOWLEDGE_INDEX_ACTIVATED', resourceType: 'KnowledgeEmbeddingIndex', resourceId: idx.id, metadata: { modelKey: idx.modelKey } });
      return updated;
    });
    return this.indexView(row);
  }
}
