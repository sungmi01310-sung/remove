import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AI_JOB_ACTIVE_STATUSES,
  DEFAULT_NOTE_PROMPT_VERSION,
  validateNoteSections,
  type ConsultationTherapyNotesView,
  type ExtractedFact,
  type InputFlag,
  type NoteGenerationJobView,
  type RejectedFact,
  type TherapyNoteDetail,
  type TherapyNoteGenerationInfo,
  type TherapyNoteRevisionView,
  type TherapyNoteSections,
  type TherapyNoteStatusView,
  type TherapyNoteSummary,
} from '@remove/shared-types';
import { AiJobsService } from '../ai-jobs/ai-jobs.service.js';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { AppConfigService } from '../config/app-config.service.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { loadFinalizedNoteInput } from './note-input.js';

/** 일지 열람·편집에 필요한 동의(전사 원문을 근거로 표시하므로 전사 보관 동의 포함) */
export const NOTE_VIEW_CONSENTS = ['CONSULTATION_TRANSCRIPT_STORAGE'] as const;
export const NOTE_GENERATE_CONSENTS = ['CONSULTATION_TRANSCRIPT_STORAGE', 'AI_THERAPY_NOTE_GENERATION'] as const;

const SECTION_KEYS = ['subjective', 'objective', 'assessment', 'plan'] as const;

type NoteRow = Prisma.TherapyNoteGetPayload<object>;

const conflict = (code: 'NOTE_REVISION_CONFLICT' | 'NOTE_ALREADY_FINALIZED' | 'NOTE_MOCK_NOT_APPROVABLE' | 'NOTE_GENERATION_IN_PROGRESS', message: string, reason?: string) =>
  new AppException(code, message, HttpStatus.CONFLICT, reason ? [{ field: 'therapyNote', reason }] : undefined);

/**
 * STEP 15 AI 치료 일지 초안(SOAP) — 담당 치료사 전용.
 * - 입력은 치료사가 확정한 Reviewed Transcript만. LLM 호출은 Worker(llm-generation Queue)에서만 한다.
 * - AI 결과는 PENDING_REVIEW 초안이며 자동 확정하지 않는다. 확정(APPROVED)은 치료사가 근거 검토를 확인한 뒤에만.
 * - 편집은 Revision 이력(불변)으로 쌓고, 확정·반려된 노트는 바꾸지 않는다(DB Trigger로도 보장).
 * - Mock Provider 결과는 확정할 수 없다(DB CHECK로도 보장).
 */
@Injectable()
export class TherapyNotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly config: AppConfigService,
    private readonly aiJobs: AiJobsService,
  ) {}

  private async loadConsultation(ctx: AuthContext, id: string, action: 'VIEW_CLINICAL' | 'WRITE_CLINICAL', requestId?: string) {
    const c = await this.prisma.consultation.findFirst({ where: { id, organizationId: ctx.organizationId }, select: { id: true, patientId: true } });
    if (!c || ctx.role !== 'THERAPIST' || !(await this.policy.can(ctx, c.patientId, action))) {
      await this.policy.deny(ctx, id, 'CONSULTATION_ACCESS', requestId, 'Consultation');
      throw AuthErrors.notFound();
    }
    await this.consents.assertActive(ctx.organizationId, c.patientId, [...NOTE_VIEW_CONSENTS]);
    return c;
  }

  private async loadNote(ctx: AuthContext, id: string, action: 'VIEW_CLINICAL' | 'WRITE_CLINICAL', requestId?: string): Promise<NoteRow> {
    const n = await this.prisma.therapyNote.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!n || ctx.role !== 'THERAPIST' || !(await this.policy.can(ctx, n.patientId, action))) {
      await this.policy.deny(ctx, id, 'THERAPY_NOTE_ACCESS', requestId, 'TherapyNote');
      throw AuthErrors.notFound();
    }
    await this.consents.assertActive(ctx.organizationId, n.patientId, [...NOTE_VIEW_CONSENTS]);
    return n;
  }

  private generationAvailability(): { ok: boolean; reason: string | null } {
    if (!this.config.noteGenerationEnabled) return { ok: false, reason: 'NOTE_GENERATION_DISABLED' };
    return { ok: true, reason: null };
  }

  /** 생성 요청: 기능 활성 + 동의 2종 + 확정 전사본 확인 → NOTE_GENERATION 작업(Outbox → llm-generation Queue) */
  async generate(ctx: AuthContext, consultationId: string, dto: { transcriptId: string; regenerate?: boolean }, requestId: string) {
    const c = await this.loadConsultation(ctx, consultationId, 'WRITE_CLINICAL', requestId);
    const avail = this.generationAvailability();
    if (!avail.ok) throw new AppException('NOTE_GENERATION_DISABLED', '치료 일지 초안 생성이 비활성화되어 있습니다.', HttpStatus.SERVICE_UNAVAILABLE, [{ field: 'therapyNote', reason: avail.reason! }]);
    await this.consents.assertActive(ctx.organizationId, c.patientId, [...NOTE_GENERATE_CONSENTS]);
    const input = await loadFinalizedNoteInput(this.prisma, ctx.organizationId, dto.transcriptId);
    if (!input.ok && input.reason === 'NOT_FOUND') throw AuthErrors.notFound();
    if (!input.ok) {
      throw new AppException('INVALID_STATE_TRANSITION', '치료사가 검토를 확정한 전사본만 일지 초안 입력으로 사용할 수 있습니다.', HttpStatus.CONFLICT, [{ field: 'transcriptId', reason: input.reason === 'EMPTY' ? 'TRANSCRIPT_EMPTY' : 'TRANSCRIPT_NOT_FINALIZED' }]);
    }
    if (input.value.consultationId !== c.id) throw AuthErrors.notFound();
    const active = await this.prisma.aIJob.findFirst({
      where: { organizationId: ctx.organizationId, consultationId: c.id, jobType: 'NOTE_GENERATION', status: { in: [...AI_JOB_ACTIVE_STATUSES] } },
      select: { id: true },
    });
    if (active) throw conflict('NOTE_GENERATION_IN_PROGRESS', '진행 중인 치료 일지 초안 생성 작업이 있습니다. 완료된 뒤 다시 요청해주세요.', 'GENERATION_IN_PROGRESS');
    const modelId = this.config.noteLlmModelId;
    const promptVersion = DEFAULT_NOTE_PROMPT_VERSION;
    if (!dto.regenerate) {
      const existing = await this.prisma.therapyNote.findFirst({
        where: { organizationId: ctx.organizationId, consultationId: c.id, transcriptId: input.value.transcriptId, inputHash: input.value.inputHash, promptVersion, status: { not: 'REJECTED' } },
        orderBy: { version: 'desc' },
        select: { id: true, aiJobId: true },
      });
      if (existing?.aiJobId) return { aiJobId: existing.aiJobId, replayed: true, noteId: existing.id, modelId, promptVersion };
    }
    const accepted = await this.aiJobs.createNoteGenerationJob(ctx, {
      patientId: c.patientId,
      consultationId: c.id,
      transcriptId: input.value.transcriptId,
      transcriptRevision: input.value.transcriptRevision,
      inputHash: input.value.inputHash,
      modelId,
      promptVersion,
      idempotencyKey: (dto.regenerate ? `note-${randomUUID()}` : `note-${input.value.transcriptId}-${input.value.inputHash.slice(0, 16)}-${promptVersion}-${modelId}`).slice(0, 100),
      requestId,
    });
    if (!accepted.replayed) {
      await this.audit.record({
        ...auditActor(ctx, requestId),
        action: 'THERAPY_NOTE_GENERATION_REQUESTED',
        resourceType: 'Consultation',
        resourceId: c.id,
        metadata: { aiJobId: accepted.job.id, transcriptRevision: input.value.transcriptRevision, modelId, promptVersion },
      });
    }
    return { aiJobId: accepted.job.id, replayed: accepted.replayed, noteId: null, modelId, promptVersion };
  }

  async listForConsultation(ctx: AuthContext, consultationId: string, requestId?: string): Promise<ConsultationTherapyNotesView> {
    const c = await this.loadConsultation(ctx, consultationId, 'VIEW_CLINICAL', requestId);
    const notes = await this.prisma.therapyNote.findMany({ where: { organizationId: ctx.organizationId, consultationId: c.id }, orderBy: { version: 'desc' }, take: 50 });
    const jobs = await this.prisma.aIJob.findMany({
      where: { organizationId: ctx.organizationId, consultationId: c.id, jobType: 'NOTE_GENERATION' },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, status: true, errorCode: true, errorMessage: true, createdAt: true, finishedAt: true },
    });
    const view = (j: (typeof jobs)[number]): NoteGenerationJobView => ({
      aiJobId: j.id,
      status: j.status,
      errorCode: j.errorCode,
      errorMessage: j.errorMessage,
      createdAt: j.createdAt.toISOString(),
      finishedAt: j.finishedAt?.toISOString() ?? null,
    });
    const active = jobs.find((j) => (AI_JOB_ACTIVE_STATUSES as readonly string[]).includes(j.status));
    const latest = jobs[0];
    const avail = this.generationAvailability();
    return {
      notes: notes.map((n) => this.summary(n)),
      activeJob: active ? view(active) : null,
      lastFailedJob: latest && latest.status === 'FAILED' ? view(latest) : null,
      generationAvailable: avail.ok,
      generationUnavailableReason: avail.reason,
    };
  }

  async get(ctx: AuthContext, id: string, requestId?: string): Promise<TherapyNoteDetail> {
    const n = await this.loadNote(ctx, id, 'VIEW_CLINICAL', requestId);
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'THERAPY_NOTE_VIEWED', resourceType: 'TherapyNote', resourceId: n.id });
    return this.detail(n);
  }

  async revisions(ctx: AuthContext, id: string, requestId?: string): Promise<TherapyNoteRevisionView[]> {
    const n = await this.loadNote(ctx, id, 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.therapyNoteRevision.findMany({ where: { noteId: n.id, organizationId: ctx.organizationId }, orderBy: { version: 'asc' } });
    const names = await this.memberNames(rows.map((r) => r.editedByMembershipId));
    return rows.map((r) => ({
      version: r.version,
      revisionType: r.revisionType as TherapyNoteRevisionView['revisionType'],
      reason: r.reason,
      editedByName: r.editedByMembershipId ? (names.get(r.editedByMembershipId) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
      sections: r.sections as unknown as TherapyNoteSections,
    }));
  }

  /** 치료사 편집: baseRevision 낙관적 잠금. 새 문장은 origin THERAPIST(근거 연결 없음), AI 문장의 근거는 그대로 유지만 가능 */
  async edit(ctx: AuthContext, id: string, dto: { baseRevision: number; sections: Record<string, unknown>; reason?: string }, requestId?: string): Promise<TherapyNoteDetail> {
    const n = await this.loadNote(ctx, id, 'WRITE_CLINICAL', requestId);
    this.assertEditable(n);
    const known = new Set(((n.facts ?? []) as unknown as ExtractedFact[]).map((f) => f.factId));
    const errors = validateNoteSections(dto.sections, known);
    if (errors.length) throw new AppException('NOTE_INVALID_SECTIONS', '일지 섹션 형식이 올바르지 않습니다.', HttpStatus.UNPROCESSABLE_ENTITY, errors.slice(0, 20).map((reason) => ({ field: 'sections', reason })));
    const sections = dto.sections as unknown as TherapyNoteSections;
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, n.patientId, 'WRITE_CLINICAL', { requireOpen: false });
      const ok = await tx.therapyNote.updateMany({
        where: { id: n.id, organizationId: ctx.organizationId, currentRevision: dto.baseRevision, status: { in: ['DRAFT', 'PENDING_REVIEW'] } },
        data: {
          currentRevision: { increment: 1 },
          subjective: sections.subjective as unknown as Prisma.InputJsonValue,
          objective: sections.objective as unknown as Prisma.InputJsonValue,
          assessment: sections.assessment as unknown as Prisma.InputJsonValue,
          plan: sections.plan as unknown as Prisma.InputJsonValue,
        },
      });
      if (ok.count === 0) throw conflict('NOTE_REVISION_CONFLICT', '다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도해주세요.', 'REVISION_CONFLICT');
      await tx.therapyNoteRevision.create({
        data: { organizationId: ctx.organizationId, noteId: n.id, version: dto.baseRevision + 1, revisionType: 'THERAPIST_EDIT', sections: sections as unknown as Prisma.InputJsonValue, reason: dto.reason ?? null, editedByMembershipId: ctx.membershipId },
      });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'THERAPY_NOTE_EDITED', resourceType: 'TherapyNote', resourceId: n.id, metadata: { revision: dto.baseRevision + 1 } });
    });
    return this.detail(await this.prisma.therapyNote.findFirstOrThrow({ where: { id: n.id } }));
  }

  /** 확정(치료사): Mock 결과 불가, 근거 검토 확인 필수. 이전 확정 버전은 SUPERSEDED */
  async approve(ctx: AuthContext, id: string, dto: { baseRevision: number; evidenceReviewed: true; comment?: string }, requestId?: string): Promise<TherapyNoteDetail> {
    const n = await this.loadNote(ctx, id, 'WRITE_CLINICAL', requestId);
    this.assertEditable(n);
    if (n.isMock) throw conflict('NOTE_MOCK_NOT_APPROVABLE', 'Mock(테스트) 출력은 확정할 수 없습니다.', 'MOCK_OUTPUT');
    if (dto.evidenceReviewed !== true) throw new AppException('VALIDATION_ERROR', '근거 검토 확인이 필요합니다.', HttpStatus.BAD_REQUEST, [{ field: 'evidenceReviewed', reason: 'REQUIRED_TRUE' }]);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, n.patientId, 'WRITE_CLINICAL', { requireOpen: false });
      const ok = await tx.therapyNote.updateMany({
        where: { id: n.id, organizationId: ctx.organizationId, currentRevision: dto.baseRevision, status: { in: ['DRAFT', 'PENDING_REVIEW'] }, isMock: false },
        data: { currentRevision: { increment: 1 }, status: 'APPROVED', approvedAt: now, approvedByUserId: ctx.userId, approvedByMembershipId: ctx.membershipId },
      });
      if (ok.count === 0) throw conflict('NOTE_REVISION_CONFLICT', '다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도해주세요.', 'REVISION_CONFLICT');
      if (n.consultationId) {
        await tx.therapyNote.updateMany({ where: { organizationId: ctx.organizationId, consultationId: n.consultationId, id: { not: n.id }, status: 'APPROVED' }, data: { status: 'SUPERSEDED' } });
      }
      await tx.therapyNoteRevision.create({
        data: { organizationId: ctx.organizationId, noteId: n.id, version: dto.baseRevision + 1, revisionType: 'APPROVED', sections: this.sections(n) as unknown as Prisma.InputJsonValue, reason: null, editedByMembershipId: ctx.membershipId },
      });
      await tx.therapyNoteReview.create({
        data: { organizationId: ctx.organizationId, noteId: n.id, decision: 'APPROVED', noteRevision: dto.baseRevision + 1, comment: dto.comment ?? null, evidenceReviewed: true, reviewerMembershipId: ctx.membershipId },
      });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'THERAPY_NOTE_APPROVED', resourceType: 'TherapyNote', resourceId: n.id, metadata: { revision: dto.baseRevision + 1 } });
    });
    return this.detail(await this.prisma.therapyNote.findFirstOrThrow({ where: { id: n.id } }));
  }

  async reject(ctx: AuthContext, id: string, dto: { baseRevision: number; reason: string }, requestId?: string): Promise<TherapyNoteDetail> {
    const n = await this.loadNote(ctx, id, 'WRITE_CLINICAL', requestId);
    this.assertEditable(n);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, n.patientId, 'WRITE_CLINICAL', { requireOpen: false });
      const ok = await tx.therapyNote.updateMany({
        where: { id: n.id, organizationId: ctx.organizationId, currentRevision: dto.baseRevision, status: { in: ['DRAFT', 'PENDING_REVIEW'] } },
        data: { currentRevision: { increment: 1 }, status: 'REJECTED', rejectedAt: now, rejectedByMembershipId: ctx.membershipId },
      });
      if (ok.count === 0) throw conflict('NOTE_REVISION_CONFLICT', '다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도해주세요.', 'REVISION_CONFLICT');
      await tx.therapyNoteRevision.create({
        data: { organizationId: ctx.organizationId, noteId: n.id, version: dto.baseRevision + 1, revisionType: 'REJECTED', sections: this.sections(n) as unknown as Prisma.InputJsonValue, reason: dto.reason, editedByMembershipId: ctx.membershipId },
      });
      await tx.therapyNoteReview.create({
        data: { organizationId: ctx.organizationId, noteId: n.id, decision: 'REJECTED', noteRevision: dto.baseRevision + 1, comment: dto.reason, evidenceReviewed: false, reviewerMembershipId: ctx.membershipId },
      });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'THERAPY_NOTE_REJECTED', resourceType: 'TherapyNote', resourceId: n.id, metadata: { revision: dto.baseRevision + 1 } });
    });
    return this.detail(await this.prisma.therapyNote.findFirstOrThrow({ where: { id: n.id } }));
  }

  // ── 내부 ──────────────────────────────────────────────────────────────

  private assertEditable(n: NoteRow) {
    if (n.status !== 'DRAFT' && n.status !== 'PENDING_REVIEW') throw conflict('NOTE_ALREADY_FINALIZED', '이미 확정되었거나 반려된 일지는 변경할 수 없습니다.', n.status);
  }

  private sections(n: NoteRow): TherapyNoteSections {
    const empty = { status: 'NOT_DOCUMENTED', items: [] };
    return Object.fromEntries(SECTION_KEYS.map((k) => [k, (n[k] as unknown) ?? empty])) as unknown as TherapyNoteSections;
  }

  private summary(n: NoteRow): TherapyNoteSummary {
    const s = this.sections(n);
    return {
      id: n.id,
      consultationId: n.consultationId,
      transcriptId: n.transcriptId,
      transcriptRevision: n.transcriptRevision,
      version: n.version,
      status: n.status as TherapyNoteStatusView,
      isMock: n.isMock,
      needsReviewCount: SECTION_KEYS.reduce((acc, k) => acc + (s[k]?.items ?? []).filter((i) => i.needsReview).length, 0),
      createdAt: n.createdAt.toISOString(),
      approvedAt: n.approvedAt?.toISOString() ?? null,
    };
  }

  private async detail(n: NoteRow): Promise<TherapyNoteDetail> {
    const warn = (n.validationWarnings ?? {}) as { rejectedFacts?: RejectedFact[]; inputFlags?: InputFlag[] };
    const names = await this.memberNames([n.approvedByMembershipId]);
    return {
      ...this.summary(n),
      patientId: n.patientId,
      currentRevision: n.currentRevision,
      sections: this.sections(n),
      facts: (n.facts ?? []) as unknown as ExtractedFact[],
      rejectedFacts: warn.rejectedFacts ?? [],
      inputFlags: warn.inputFlags ?? [],
      generation: (n.generationMetadata ?? null) as unknown as TherapyNoteGenerationInfo | null,
      approvedByName: n.approvedByMembershipId ? (names.get(n.approvedByMembershipId) ?? null) : null,
      rejectedAt: n.rejectedAt?.toISOString() ?? null,
      updatedAt: n.updatedAt.toISOString(),
    };
  }

  private async memberNames(ids: Array<string | null>): Promise<Map<string, string>> {
    const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (!list.length) return new Map();
    const rows = await this.prisma.membership.findMany({ where: { id: { in: list } }, select: { id: true, user: { select: { displayName: true } } } });
    return new Map(rows.map((r) => [r.id, r.user.displayName]));
  }
}
