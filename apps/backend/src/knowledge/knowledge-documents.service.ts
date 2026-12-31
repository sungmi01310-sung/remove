import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  AI_JOB_ACTIVE_STATUSES,
  KNOWLEDGE_PROCESSING_STATUSES,
  type ChunkingOptions,
  type KnowledgeChunkPreview,
  type KnowledgeDocumentDetail,
  type KnowledgeDocumentSummary,
  type KnowledgeVersionDetail,
  type KnowledgeVersionStatus,
  type Paged,
} from '@remove/shared-types';
import { AiJobsService } from '../ai-jobs/ai-jobs.service.js';
import { AiJobErrors } from '../ai-jobs/ai-job-errors.js';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { PrismaService } from '../database/prisma.service.js';
import type { KnowledgePublicationAction, Prisma } from '../generated/prisma/client.js';
import type { CreateKnowledgeDocumentDto, CreateKnowledgeVersionDto, ListKnowledgeDocumentsDto, PageQueryDto, PublishKnowledgeVersionDto } from './dto/knowledge.dto.js';
import { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { KnowledgeCorpusService } from './knowledge-corpus.service.js';
import { KnowledgeErrors } from './knowledge-errors.js';
import { SOURCE_FORMAT_BY_MIME, knowledgeErrorMessage } from './knowledge.constants.js';

type Tx = Prisma.TransactionClient;
const ACTIVE = [...AI_JOB_ACTIVE_STATUSES];
const iso = (d: Date | null) => d?.toISOString() ?? null;
const VERSION_INCLUDE = {
  createdBy: { select: { displayName: true } },
  reviewedBy: { select: { displayName: true } },
  mediaAsset: { select: { originalFileName: true, sizeBytes: true } },
} as const;
type VersionRow = Prisma.KnowledgeDocumentVersionGetPayload<{ include: typeof VERSION_INCLUDE }>;

/**
 * 지식 문서 등록·처리 요청·공개·철회·삭제.
 * 새 버전은 기존 버전을 덮어쓰지 않는다. 검색 대상은 문서의 activeVersionId 하나이며, 공개는 기관 행을 잠근 한 트랜잭션에서 바꾼다.
 */
@Injectable()
export class KnowledgeDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: KnowledgeAccessPolicy,
    private readonly corpus: KnowledgeCorpusService,
    private readonly jobs: AiJobsService,
    private readonly audit: AuditService,
    private readonly policy: PatientAccessPolicy,
  ) {}

  // ── 조회 ─────────────────────────────────────────────

  async list(ctx: AuthContext, q: ListKnowledgeDocumentsDto): Promise<Paged<KnowledgeDocumentSummary>> {
    this.access.assertEnabled();
    const g = await this.access.grantsOf(ctx.membershipId, ctx.organizationId);
    const reviewer = g.canManage || g.canPublish || g.canPublishGlobal;
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const published = { activeVersion: { status: 'PUBLISHED' as const } };
    const where: Prisma.KnowledgeDocumentWhereInput = {
      deletedAt: null,
      ...(q.category ? { category: q.category } : {}),
      // 처리 중·미공개 문서는 우리 기관의 관리·공개 담당자에게만 보인다
      OR: [{ organizationId: ctx.organizationId, ...(reviewer ? {} : published) }, { visibility: 'GLOBAL', ...published }],
    };
    const [total, rows] = await Promise.all([
      this.prisma.knowledgeDocument.count({ where }),
      this.prisma.knowledgeDocument.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { createdBy: { select: { displayName: true } }, activeVersion: true, versions: { where: { status: { notIn: ['DELETING', 'DELETED'] } }, orderBy: { versionNumber: 'desc' }, take: 1 } },
      }),
    ]);
    return { items: rows.map((r) => this.summary(ctx, r, reviewer)), page, pageSize, total };
  }

  private summary(
    ctx: AuthContext,
    d: Prisma.KnowledgeDocumentGetPayload<{ include: { createdBy: { select: { displayName: true } }; activeVersion: true; versions: true } }>,
    reviewer: boolean,
  ): KnowledgeDocumentSummary {
    const owned = d.organizationId === ctx.organizationId;
    const latest = reviewer && owned ? d.versions[0] : undefined;
    const a = d.activeVersion;
    return {
      id: d.id,
      title: d.title,
      description: d.description,
      category: d.category,
      visibility: d.visibility,
      owned,
      createdByName: owned ? d.createdBy.displayName : null,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
      activeVersion: a ? { id: a.id, versionNumber: a.versionNumber, versionLabel: a.versionLabel, publishedAt: iso(a.publishedAt) } : null,
      latestVersion: latest
        ? { id: latest.id, versionNumber: latest.versionNumber, versionLabel: latest.versionLabel, status: latest.status, progress: latest.progress, errorCode: latest.errorCode }
        : null,
    };
  }

  async get(ctx: AuthContext, documentId: string, requestId?: string): Promise<KnowledgeDocumentDetail> {
    this.access.assertEnabled();
    const g = await this.access.grantsOf(ctx.membershipId, ctx.organizationId);
    const d = await this.prisma.knowledgeDocument.findFirst({
      where: { id: documentId, deletedAt: null, OR: [{ organizationId: ctx.organizationId }, { visibility: 'GLOBAL', activeVersion: { status: 'PUBLISHED' } }] },
      include: { createdBy: { select: { displayName: true } }, activeVersion: true, versions: { orderBy: { versionNumber: 'desc' } } },
    });
    const owned = d?.organizationId === ctx.organizationId;
    const reviewer = owned && (g.canManage || g.canPublish || g.canPublishGlobal);
    if (!d || (!reviewer && d.activeVersion?.status !== 'PUBLISHED')) return this.denied(ctx, documentId, 'VIEW_KNOWLEDGE_DOCUMENT', requestId);
    const versionRows = await this.prisma.knowledgeDocumentVersion.findMany({
      where: { documentId: d.id, ...(reviewer ? {} : { id: d.activeVersionId! }) },
      orderBy: { versionNumber: 'desc' },
      include: VERSION_INCLUDE,
    });
    const versions = await this.versionDetails(versionRows, d, reviewer);
    const history = reviewer
      ? await this.prisma.knowledgePublicationHistory.findMany({
          where: { documentVersion: { documentId: d.id } },
          orderBy: { createdAt: 'desc' },
          take: 100,
          include: { actor: { select: { displayName: true } }, documentVersion: { select: { versionNumber: true } } },
        })
      : [];
    return {
      ...this.summary(ctx, { ...d, versions: d.versions.filter((v) => v.status !== 'DELETED' && v.status !== 'DELETING') }, reviewer),
      sourceUrl: d.sourceUrl,
      publisher: d.publisher,
      license: d.license,
      versions,
      history: history.map((h) => ({
        id: h.id,
        versionNumber: h.documentVersion.versionNumber,
        action: h.action,
        previousStatus: h.previousStatus,
        newStatus: h.newStatus,
        reason: h.reason,
        actorName: h.actor.displayName,
        createdAt: h.createdAt.toISOString(),
      })),
      can: { manage: owned && g.canManage, publish: owned && (d.visibility === 'GLOBAL' ? g.canPublishGlobal : g.canPublish) },
    };
  }

  private async versionDetails(rows: VersionRow[], doc: { id: string; organizationId: string; activeVersionId: string | null }, reviewer: boolean): Promise<KnowledgeVersionDetail[]> {
    if (!rows.length) return [];
    const [counts, active, job] = await Promise.all([
      this.prisma.$queryRaw<{ versionId: string; modelKey: string; count: bigint }[]>`
        SELECT c.document_version_id AS "versionId", e.model_key AS "modelKey", count(*) AS count FROM knowledge_embeddings e JOIN knowledge_chunks c ON c.id = e.chunk_id
        WHERE c.document_version_id = ANY(${rows.map((r) => r.id)}::uuid[]) GROUP BY 1, 2 ORDER BY 2`,
      this.corpus.activeModel(doc.organizationId),
      this.prisma.aIJob.findFirst({ where: { knowledgeDocumentId: doc.id, organizationId: doc.organizationId, status: { in: ACTIVE } }, select: { id: true, inputPayload: true } }),
    ]);
    const jobVersion = (job?.inputPayload as { versionId?: string } | null)?.versionId;
    return rows.map((v) => ({
      id: v.id,
      documentId: v.documentId,
      versionNumber: v.versionNumber,
      versionLabel: v.versionLabel,
      sourceFormat: v.sourceFormat,
      status: v.status,
      progress: v.progress,
      errorCode: v.errorCode,
      errorMessage: knowledgeErrorMessage(v.errorCode),
      isActive: doc.activeVersionId === v.id,
      pageCount: v.pageCount,
      chunkCount: v.chunkCount,
      characterCount: v.characterCount,
      warnings: v.warnings,
      createdByName: reviewer ? v.createdBy.displayName : '',
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
      publishedAt: iso(v.publishedAt),
      revokedAt: iso(v.revokedAt),
      originalFileName: v.mediaAsset.originalFileName ?? '',
      sizeBytes: Number(v.mediaAsset.sizeBytes),
      fileSha256: v.fileSha256,
      parserVersion: v.parserVersion,
      normalizerVersion: v.normalizerVersion,
      chunkerVersion: v.chunkerVersion,
      chunking: (v.chunkingConfig as ChunkingOptions | null) ?? null,
      embeddings: counts.filter((c) => c.versionId === v.id).map((c) => ({ modelKey: c.modelKey, count: Number(c.count), active: c.modelKey === active.modelKey })),
      reviewedByName: reviewer ? (v.reviewedBy?.displayName ?? null) : null,
      reviewedAt: iso(v.reviewedAt),
      activeJobId: reviewer && jobVersion === v.id ? job!.id : null,
    }));
  }

  /** 다른 기관·없음은 모두 404(존재 여부를 드러내지 않는다) */
  private async denied(ctx: AuthContext, id: string, action: string, requestId?: string): Promise<never> {
    await this.policy.deny(ctx, id, action, requestId, 'KnowledgeDocument');
    throw AuthErrors.notFound();
  }

  /** 우리 기관 문서 버전만 */
  private async ownVersion(ctx: AuthContext, versionId: string, action: string, requestId?: string) {
    const v = await this.prisma.knowledgeDocumentVersion.findFirst({
      where: { id: versionId, organizationId: ctx.organizationId, document: { deletedAt: null } },
      include: { ...VERSION_INCLUDE, document: true },
    });
    return v ?? this.denied(ctx, versionId, action, requestId);
  }

  async versionStatus(ctx: AuthContext, versionId: string, requestId?: string): Promise<KnowledgeVersionDetail> {
    await this.access.requireReview(ctx);
    const v = await this.ownVersion(ctx, versionId, 'VIEW_KNOWLEDGE_VERSION', requestId);
    return (await this.versionDetails([v], v.document, true))[0]!;
  }

  /** 공개 전 검토용 추출 본문(관리·공개 담당자만) */
  async chunks(ctx: AuthContext, versionId: string, q: PageQueryDto, requestId?: string): Promise<Paged<KnowledgeChunkPreview>> {
    await this.access.requireReview(ctx);
    const v = await this.ownVersion(ctx, versionId, 'VIEW_KNOWLEDGE_CHUNKS', requestId);
    if (v.status === 'DELETING' || v.status === 'DELETED') throw AuthErrors.notFound();
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const where = { documentVersionId: v.id };
    const [total, items] = await Promise.all([
      this.prisma.knowledgeChunk.count({ where }),
      this.prisma.knowledgeChunk.findMany({
        where,
        orderBy: { chunkIndex: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { chunkIndex: true, content: true, sectionPath: true, pageStart: true, pageEnd: true, tokenCount: true },
      }),
    ]);
    return { items, page, pageSize, total };
  }

  // ── 등록 ─────────────────────────────────────────────

  /** 본인이 올린, 아직 쓰이지 않은 RAG_DOCUMENT 파일인지 */
  private async uploadedFile(tx: Tx, ctx: AuthContext, fileId: string) {
    const f = await tx.mediaAsset.findFirst({ where: { id: fileId, organizationId: ctx.organizationId, purpose: 'RAG_DOCUMENT', uploadedByMembershipId: ctx.membershipId } });
    if (!f) throw AuthErrors.notFound();
    if (f.status !== 'READY') throw AiJobErrors.fileNotReady();
    const format = SOURCE_FORMAT_BY_MIME[f.mimeType];
    if (!format) throw AiJobErrors.fileTypeNotAllowed();
    return { file: f, format };
  }

  private async addVersion(tx: Tx, ctx: AuthContext, documentId: string, versionNumber: number, dto: CreateKnowledgeVersionDto, requestId?: string): Promise<string> {
    const { file, format } = await this.uploadedFile(tx, ctx, dto.fileId);
    const duplicate = await tx.knowledgeDocumentVersion.findFirst({
      where: { documentId, fileSha256: file.checksum!, status: { notIn: ['FAILED', 'REVOKED', 'DELETING', 'DELETED'] } },
      select: { id: true },
    });
    if (duplicate) throw DomainErrors.conflict('이 문서에 같은 내용의 파일이 이미 등록되어 있습니다.');
    const v = await tx.knowledgeDocumentVersion.create({
      data: {
        organizationId: ctx.organizationId,
        documentId,
        versionNumber,
        versionLabel: dto.versionLabel ?? null,
        mediaAssetId: file.id,
        sourceFormat: format,
        fileSha256: file.checksum!,
        createdByUserId: ctx.userId,
      },
      select: { id: true },
    });
    await this.audit.write(tx, {
      ...auditActor(ctx, requestId),
      action: 'KNOWLEDGE_VERSION_CREATED',
      resourceType: 'KnowledgeDocumentVersion',
      resourceId: v.id,
      metadata: { documentId, versionNumber, sourceFormat: format, sizeBytes: Number(file.sizeBytes) },
    });
    return v.id;
  }

  async create(ctx: AuthContext, dto: CreateKnowledgeDocumentDto, requestId?: string): Promise<KnowledgeDocumentDetail> {
    const visibility = dto.visibility ?? 'ORGANIZATION';
    const documentId = randomUUID();
    await this.unusedFile(() =>
      this.prisma.$transaction(async (tx) => {
        await this.access.requireManage(ctx, tx);
        if (visibility === 'GLOBAL') await this.access.requirePublish(ctx, 'GLOBAL', tx);
        await tx.knowledgeDocument.create({
          data: {
            id: documentId,
            organizationId: ctx.organizationId,
            visibility,
            title: dto.title,
            description: dto.description || null,
            category: dto.category,
            sourceUrl: dto.sourceUrl ?? null,
            publisher: dto.publisher || null,
            license: dto.license || null,
            createdByUserId: ctx.userId,
          },
        });
        await this.audit.write(tx, {
          ...auditActor(ctx, requestId),
          action: 'KNOWLEDGE_DOCUMENT_CREATED',
          resourceType: 'KnowledgeDocument',
          resourceId: documentId,
          metadata: { visibility, category: dto.category, usageRightsConfirmed: true },
        });
        await this.addVersion(tx, ctx, documentId, 1, dto, requestId);
      }),
    );
    return this.get(ctx, documentId, requestId);
  }

  async createVersion(ctx: AuthContext, documentId: string, dto: CreateKnowledgeVersionDto, requestId?: string): Promise<KnowledgeVersionDetail> {
    await this.access.requireManage(ctx);
    const versionId = await this.unusedFile(() =>
      this.prisma.$transaction(async (tx) => {
        await this.access.requireManage(ctx, tx);
        const doc = await this.lockDocument(tx, ctx, documentId);
        if (!doc) return null;
        const last = await tx.knowledgeDocumentVersion.aggregate({ where: { documentId }, _max: { versionNumber: true } });
        const id = await this.addVersion(tx, ctx, documentId, (last._max.versionNumber ?? 0) + 1, dto, requestId);
        await tx.knowledgeDocument.update({ where: { id: documentId }, data: { updatedAt: new Date() } });
        return id;
      }),
    );
    if (!versionId) return this.denied(ctx, documentId, 'CREATE_KNOWLEDGE_VERSION', requestId);
    return this.versionStatus(ctx, versionId, requestId);
  }

  private async unusedFile<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (isUniqueViolation(error)) throw DomainErrors.conflict('이미 다른 문서에 등록된 파일입니다. 파일을 다시 올려 주세요.');
      throw error;
    }
  }

  private async lockDocument(tx: Tx, ctx: AuthContext, documentId: string): Promise<{ id: string } | null> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM knowledge_documents WHERE id = ${documentId}::uuid AND organization_id = ${ctx.organizationId}::uuid AND deleted_at IS NULL FOR UPDATE`;
    return rows[0] ?? null;
  }

  // ── 처리 요청 ────────────────────────────────────────

  async ingest(ctx: AuthContext, versionId: string, idempotencyKey: string | undefined, requestId: string, retry = false): Promise<KnowledgeVersionDetail> {
    await this.access.requireManage(ctx);
    const v = await this.ownVersion(ctx, versionId, 'INGEST_KNOWLEDGE_VERSION', requestId);
    const allowed: KnowledgeVersionStatus[] = retry ? ['FAILED'] : ['UPLOADED', 'FAILED'];
    if (!allowed.includes(v.status)) throw DomainErrors.invalidState('지금은 처리할 수 없는 문서 버전입니다.', [{ field: 'status', reason: v.status }]);
    try {
      await this.jobs.createKnowledgeJob(ctx, {
        jobType: 'KNOWLEDGE_INDEXING',
        target: { knowledgeDocumentId: v.documentId },
        inputPayload: { versionId: v.id, fileSha256: v.fileSha256 },
        idempotencyKey,
        requestId,
        prepare: async (tx) => {
          const moved = await tx.knowledgeDocumentVersion.updateMany({ where: { id: v.id, status: { in: allowed } }, data: { status: 'VALIDATING', progress: 0, errorCode: null } });
          if (moved.count === 0) throw DomainErrors.conflict();
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw DomainErrors.conflict('이 문서의 다른 버전을 처리하고 있습니다. 끝난 뒤 다시 시도해 주세요.');
      throw error;
    }
    return this.versionStatus(ctx, v.id, requestId);
  }

  // ── 공개·철회·삭제 ───────────────────────────────────

  private async record(tx: Tx, ctx: AuthContext, v: { id: string; status: KnowledgeVersionStatus }, action: KnowledgePublicationAction, newStatus: KnowledgeVersionStatus, reason?: string): Promise<void> {
    await tx.knowledgePublicationHistory.create({
      data: { organizationId: ctx.organizationId, documentVersionId: v.id, actorUserId: ctx.userId, action, previousStatus: v.status, newStatus, reason: reason || null },
    });
  }

  async publish(ctx: AuthContext, versionId: string, dto: PublishKnowledgeVersionDto, requestId?: string): Promise<KnowledgeVersionDetail> {
    const found = await this.ownVersion(ctx, versionId, 'PUBLISH_KNOWLEDGE_VERSION', requestId);
    await this.access.requirePublish(ctx, found.document.visibility);
    await this.prisma.$transaction(async (tx) => {
      if (found.document.visibility === 'GLOBAL') await this.corpus.lockGlobal(tx);
      await this.corpus.lock(tx, ctx.organizationId);
      if (!(await this.lockDocument(tx, ctx, found.documentId))) throw AuthErrors.notFound();
      await this.access.requirePublish(ctx, found.document.visibility, tx);
      const v = await tx.knowledgeDocumentVersion.findUniqueOrThrow({ where: { id: versionId } });
      if (v.status !== 'READY_FOR_REVIEW' && v.status !== 'SUPERSEDED') throw KnowledgeErrors.versionNotReady(v.status, '검토할 수 있는 상태의 버전만 공개할 수 있습니다.');
      for (const m of await this.corpus.requiredModels(found.document, tx, false)) {
        if ((await this.corpus.missingEmbeddings(v.id, m.modelKey, tx)) > 0) throw KnowledgeErrors.versionNotReady('EMBEDDING_INCOMPLETE', '검색 색인이 완성되지 않았습니다. 문서를 다시 처리해 주세요.');
      }
      const previous = await tx.knowledgeDocumentVersion.findFirst({ where: { documentId: v.documentId, status: 'PUBLISHED' } });
      if (previous) {
        await tx.knowledgeDocumentVersion.update({ where: { id: previous.id }, data: { status: 'SUPERSEDED' } });
        await this.record(tx, ctx, previous, 'SUPERSEDE', 'SUPERSEDED', `버전 ${v.versionNumber} 공개`);
      }
      const now = new Date();
      await tx.knowledgeDocumentVersion.update({ where: { id: v.id }, data: { status: 'PUBLISHED', reviewedByUserId: ctx.userId, reviewedAt: now, publishedAt: now, revokedAt: null } });
      await tx.knowledgeDocument.update({ where: { id: v.documentId }, data: { activeVersionId: v.id } });
      await this.record(tx, ctx, v, 'PUBLISH', 'PUBLISHED', dto.reason);
      await this.corpus.bump(tx, ctx.organizationId);
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'KNOWLEDGE_VERSION_PUBLISHED',
        resourceType: 'KnowledgeDocumentVersion',
        resourceId: v.id,
        metadata: { documentId: v.documentId, versionNumber: v.versionNumber, visibility: found.document.visibility, supersededVersion: previous?.versionNumber ?? null },
      });
    });
    return this.versionStatus(ctx, versionId, requestId);
  }

  async revoke(ctx: AuthContext, versionId: string, reason: string, requestId?: string): Promise<KnowledgeVersionDetail> {
    const found = await this.ownVersion(ctx, versionId, 'REVOKE_KNOWLEDGE_VERSION', requestId);
    await this.access.requirePublish(ctx, found.document.visibility);
    await this.prisma.$transaction(async (tx) => {
      await this.corpus.lock(tx, ctx.organizationId);
      if (!(await this.lockDocument(tx, ctx, found.documentId))) throw AuthErrors.notFound();
      await this.access.requirePublish(ctx, found.document.visibility, tx);
      const v = await tx.knowledgeDocumentVersion.findUniqueOrThrow({ where: { id: versionId } });
      if (v.status !== 'PUBLISHED' && v.status !== 'SUPERSEDED') throw DomainErrors.invalidState('공개했던 버전만 철회할 수 있습니다.', [{ field: 'status', reason: v.status }]);
      await tx.knowledgeDocument.updateMany({ where: { id: v.documentId, activeVersionId: v.id }, data: { activeVersionId: null } });
      await tx.knowledgeDocumentVersion.update({ where: { id: v.id }, data: { status: 'REVOKED', revokedAt: new Date() } });
      await this.record(tx, ctx, v, 'REVOKE', 'REVOKED', reason);
      await this.corpus.bump(tx, ctx.organizationId);
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'KNOWLEDGE_VERSION_REVOKED',
        resourceType: 'KnowledgeDocumentVersion',
        resourceId: v.id,
        metadata: { documentId: v.documentId, versionNumber: v.versionNumber, wasActive: v.status === 'PUBLISHED' },
      });
    });
    return this.versionStatus(ctx, versionId, requestId);
  }

  /** 삭제: 처리 중단 → 벡터·본문 제거 → 원본 파일 삭제 대기(정리 배치가 저장소에서 지운 뒤 DELETED). 공개 중이면 먼저 철회해야 한다. */
  async remove(ctx: AuthContext, versionId: string, reason: string, requestId?: string): Promise<{ id: string; status: KnowledgeVersionStatus }> {
    await this.access.requireManage(ctx);
    const found = await this.ownVersion(ctx, versionId, 'DELETE_KNOWLEDGE_VERSION', requestId);
    if (found.status === 'DELETING' || found.status === 'DELETED') return { id: found.id, status: found.status };
    await this.prisma.$transaction(
      async (tx) => {
        await this.corpus.lock(tx, ctx.organizationId);
        if (!(await this.lockDocument(tx, ctx, found.documentId))) throw AuthErrors.notFound();
        await this.access.requireManage(ctx, tx);
        const v = await tx.knowledgeDocumentVersion.findUniqueOrThrow({ where: { id: versionId } });
        if (v.status === 'PUBLISHED') throw DomainErrors.invalidState('공개 중인 버전은 먼저 철회해 주세요.', [{ field: 'status', reason: 'PUBLISHED' }]);
        const now = new Date();
        if (KNOWLEDGE_PROCESSING_STATUSES.includes(v.status)) {
          const job = { knowledgeDocumentId: v.documentId, organizationId: ctx.organizationId, jobType: 'KNOWLEDGE_INDEXING' as const };
          await tx.aIJob.updateMany({ where: { ...job, status: { in: ['PENDING', 'QUEUED', 'RETRYING'] } }, data: { status: 'CANCELLED', cancelRequestedAt: now, cancelledAt: now, finishedAt: now, leaseExpiresAt: null } });
          await tx.aIJob.updateMany({ where: { ...job, status: 'RUNNING' }, data: { status: 'CANCEL_REQUESTED', cancelRequestedAt: now } });
        }
        await tx.knowledgeDocumentVersion.update({ where: { id: v.id }, data: { status: 'DELETING', pageSpans: [], warnings: [] } });
        // 임베딩은 조각과 함께 지워진다(ON DELETE CASCADE). 인용 행은 위치만 남고 조각 연결이 끊긴다.
        await tx.knowledgeChunk.deleteMany({ where: { documentVersionId: v.id } });
        await tx.mediaAsset.updateMany({ where: { id: v.mediaAssetId, status: { not: 'DELETED' } }, data: { status: 'DELETE_PENDING' } });
        await this.record(tx, ctx, v, 'DELETE', 'DELETING', reason);
        await this.audit.write(tx, {
          ...auditActor(ctx, requestId),
          action: 'KNOWLEDGE_VERSION_DELETED',
          resourceType: 'KnowledgeDocumentVersion',
          resourceId: v.id,
          metadata: { documentId: v.documentId, versionNumber: v.versionNumber, previousStatus: v.status },
        });
        const left = await tx.knowledgeDocumentVersion.count({ where: { documentId: v.documentId, status: { notIn: ['DELETING', 'DELETED'] } } });
        if (left === 0) await tx.knowledgeDocument.update({ where: { id: v.documentId }, data: { deletedAt: now } });
      },
      { timeout: 30_000 },
    );
    return { id: versionId, status: 'DELETING' };
  }
}
