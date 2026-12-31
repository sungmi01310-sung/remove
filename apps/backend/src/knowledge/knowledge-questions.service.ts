import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  RAG_PROMPT_VERSION,
  type KnowledgeAnswerView,
  type KnowledgeCitationAvailability,
  type KnowledgeCitationSummary,
  type KnowledgeCitationView,
  type KnowledgeQuestionAccepted,
  type KnowledgeQuestionStatusView,
  type KnowledgeRetrievalDebug,
} from '@remove/shared-types';
import { AiJobErrors } from '../ai-jobs/ai-job-errors.js';
import { AiJobsService } from '../ai-jobs/ai-jobs.service.js';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { AskKnowledgeQuestionDto } from './dto/knowledge.dto.js';
import { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { KnowledgeSearchService } from './knowledge-search.service.js';
import { knowledgeErrorMessage } from './knowledge.constants.js';
import { pageAt, sliceByCodePoint } from './text-offsets.js';

/** 저장된 주장(본문은 보관 기간이 지나면 지워진다) */
export interface StoredClaim {
  claimId: string;
  text: string;
  reviewFlags: string[];
  textOverlap: number;
}
const CITATION_INCLUDE = { documentVersion: { include: { document: true } }, chunk: true } as const;
type CitationRow = Prisma.KnowledgeCitationGetPayload<{ include: typeof CITATION_INCLUDE }>;
const CONTEXT_CHARS = 160;

/** 근거 기반 질문·답변. 본인이 한 질문만 볼 수 있고, 인용은 볼 때마다 문서 상태와 권한을 다시 확인한다. */
@Injectable()
export class KnowledgeQuestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: KnowledgeAccessPolicy,
    private readonly searchService: KnowledgeSearchService,
    private readonly jobs: AiJobsService,
    private readonly audit: AuditService,
    private readonly policy: PatientAccessPolicy,
    private readonly config: AppConfigService,
  ) {}

  async ask(ctx: AuthContext, dto: AskKnowledgeQuestionDto, idempotencyKey: string | undefined, requestId: string): Promise<KnowledgeQuestionAccepted> {
    await this.searchService.guard(ctx, dto.question);
    const questionId = randomUUID();
    const accepted = await this.jobs.createKnowledgeJob(ctx, {
      jobType: 'KNOWLEDGE_ANSWER_GENERATION',
      target: { knowledgeQuestionId: questionId },
      // 작업 입력에는 질문 본문 대신 해시만 둔다
      inputPayload: {
        questionSha256: createHash('sha256').update(dto.question).digest('hex'),
        category: dto.category ?? null,
        llmModelId: this.config.knowledgeLlmModelId,
        promptVersion: RAG_PROMPT_VERSION,
      },
      idempotencyKey,
      requestId,
      prepare: async (tx) => {
        await tx.knowledgeQuestion.create({
          data: {
            id: questionId,
            organizationId: ctx.organizationId,
            askedByUserId: ctx.userId,
            askedByMembershipId: ctx.membershipId,
            questionText: dto.question,
            category: dto.category ?? null,
            expiresAt: new Date(Date.now() + this.config.knowledgeQuestionRetentionMs),
          },
        });
        await this.audit.write(tx, {
          ...auditActor(ctx, requestId),
          action: 'KNOWLEDGE_QUESTION_ASKED',
          resourceType: 'KnowledgeQuestion',
          resourceId: questionId,
          metadata: { category: dto.category ?? null, length: dto.question.length },
        });
      },
    });
    const job = await this.prisma.aIJob.findUniqueOrThrow({ where: { id: accepted.job.id }, select: { knowledgeQuestionId: true } });
    return { questionId: job.knowledgeQuestionId!, jobId: accepted.job.id, status: accepted.job.status };
  }

  private async own(ctx: AuthContext, questionId: string, requestId?: string) {
    this.access.assertEnabled();
    const q = await this.prisma.knowledgeQuestion.findFirst({
      where: { id: questionId, organizationId: ctx.organizationId, askedByMembershipId: ctx.membershipId },
      include: { aiJobs: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    if (!q || ctx.role !== 'THERAPIST') {
      await this.policy.deny(ctx, questionId, 'VIEW_KNOWLEDGE_QUESTION', requestId, 'KnowledgeQuestion');
      throw AuthErrors.notFound();
    }
    return { q, job: q.aiJobs[0]! };
  }

  async status(ctx: AuthContext, questionId: string, requestId?: string): Promise<KnowledgeQuestionStatusView> {
    const { q, job } = await this.own(ctx, questionId, requestId);
    const code = job.status === 'FAILED' ? job.errorCode : null;
    return { questionId: q.id, jobId: job.id, jobStatus: job.status, progress: job.progress, answerStatus: q.answerStatus, errorCode: code, errorMessage: knowledgeErrorMessage(code) };
  }

  async result(ctx: AuthContext, questionId: string, requestId?: string): Promise<KnowledgeAnswerView> {
    const { q, job } = await this.own(ctx, questionId, requestId);
    if (q.purgedAt) throw AuthErrors.notFound();
    if (job.status !== 'SUCCEEDED' || !q.answerStatus) throw AiJobErrors.resultNotReady();
    const rows = await this.prisma.knowledgeCitation.findMany({ where: { questionId: q.id }, orderBy: { ordinal: 'asc' }, include: CITATION_INCLUDE });
    const byRef = new Map<string, KnowledgeCitationSummary[]>();
    for (const r of rows) byRef.set(r.claimRef, [...(byRef.get(r.claimRef) ?? []), this.citationSummary(ctx, r)]);
    const claims = ((q.claims as unknown as StoredClaim[] | null) ?? []).map((c) => {
      const citations = byRef.get(c.claimId) ?? [];
      // 확인된 근거가 하나라도 사라진 문장은 내용을 보여 주지 않는다
      const usable = citations.length > 0 && citations.every((x) => x.availability !== 'UNAVAILABLE');
      return { claimId: c.claimId, text: usable ? c.text : null, reviewFlags: c.reviewFlags, citations };
    });
    return {
      questionId: q.id,
      question: q.questionText,
      answerStatus: q.answerStatus,
      statusReason: q.statusReason,
      claims,
      conflicts: [...byRef].filter(([ref]) => ref.startsWith('conflict-')).map(([conflictId, citations]) => ({ conflictId, citations })),
      limitations: q.limitations,
      rejectedClaimCount: q.rejectedClaimCount,
      isMock: q.isMock,
      llmModelId: q.llmModelId,
      createdAt: q.createdAt.toISOString(),
      completedAt: q.completedAt?.toISOString() ?? null,
      expiresAt: q.expiresAt.toISOString(),
      debug: this.config.knowledgeDebugEnabled ? ((q.retrieval as unknown as KnowledgeRetrievalDebug | null) ?? null) : null,
    };
  }

  /** 인용한 그 버전의 지금 상태. 최신 버전으로 바꿔 보여 주지 않는다. */
  private availability(ctx: AuthContext, r: CitationRow): KnowledgeCitationAvailability {
    const v = r.documentVersion;
    const visible = v.document.deletedAt === null && (v.document.organizationId === ctx.organizationId || v.document.visibility === 'GLOBAL');
    if (!visible || !r.chunk) return 'UNAVAILABLE';
    if (v.status === 'PUBLISHED') return 'AVAILABLE';
    return v.status === 'SUPERSEDED' ? 'SUPERSEDED' : 'UNAVAILABLE';
  }

  private citationSummary(ctx: AuthContext, r: CitationRow): KnowledgeCitationSummary {
    const availability = this.availability(ctx, r);
    const ok = availability !== 'UNAVAILABLE';
    return {
      id: r.id,
      ordinal: r.ordinal,
      integrity: r.integrity,
      availability,
      title: ok ? r.documentVersion.document.title : null,
      versionLabel: ok ? r.documentVersion.versionLabel : null,
      page: ok && r.sourceStart !== null ? pageAt(r.documentVersion.pageSpans, r.sourceStart) : null,
    };
  }

  async citation(ctx: AuthContext, citationId: string, requestId?: string): Promise<KnowledgeCitationView> {
    this.access.assertEnabled();
    const r = await this.prisma.knowledgeCitation.findFirst({
      where: { id: citationId, organizationId: ctx.organizationId, question: { askedByMembershipId: ctx.membershipId, purgedAt: null } },
      include: CITATION_INCLUDE,
    });
    if (!r || ctx.role !== 'THERAPIST') {
      await this.policy.deny(ctx, citationId, 'VIEW_KNOWLEDGE_CITATION', requestId, 'KnowledgeCitation');
      throw AuthErrors.notFound();
    }
    const s = this.citationSummary(ctx, r);
    const base = { id: r.id, ordinal: r.ordinal, availability: s.availability, integrity: r.integrity };
    if (s.availability === 'UNAVAILABLE' || !r.chunk) {
      return { ...base, documentId: null, title: null, versionNumber: null, versionLabel: null, versionStatus: null, sourceUrl: null, publisher: null, sectionPath: [], page: null, quote: null, before: null, after: null };
    }
    const v = r.documentVersion;
    let quote: string | null = null;
    let before: string | null = null;
    let after: string | null = null;
    if (r.sourceStart !== null && r.sourceEnd !== null) {
      const start = r.sourceStart - r.chunk.sourceStart;
      const end = r.sourceEnd - r.chunk.sourceStart;
      const text = sliceByCodePoint(r.chunk.content, start, end);
      // 저장된 해시와 다르면 위치가 어긋난 것이므로 인용문을 보여 주지 않는다
      if (createHash('sha256').update(text).digest('hex') === r.quoteSha256) {
        quote = text;
        before = sliceByCodePoint(r.chunk.content, Math.max(0, start - CONTEXT_CHARS), start);
        after = sliceByCodePoint(r.chunk.content, end, end + CONTEXT_CHARS);
      }
    }
    return {
      ...base,
      documentId: v.documentId,
      title: v.document.title,
      versionNumber: v.versionNumber,
      versionLabel: v.versionLabel,
      versionStatus: v.status,
      sourceUrl: v.document.sourceUrl,
      publisher: v.document.publisher,
      sectionPath: r.chunk.sectionPath,
      page: s.page,
      quote,
      before,
      after,
    };
  }
}
