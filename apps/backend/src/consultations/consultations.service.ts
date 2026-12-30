import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  STT_MODEL_REVISIONS,
  type ConsentType,
  type ConsultationRecordingView,
  type ConsultationView,
  type CriticalSpan,
  type ReviewedConsultationTranscriptInput,
  type SegmentChange,
  type SpeakerLabel,
  type TranscriptRevisionView,
  type TranscriptSegmentView,
  type TranscriptView,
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
import { FilesService } from '../files/files.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { StorageService } from '../storage/storage.service.js';
import { cancelTranscriptionJobs } from './transcription-jobs.js';

/** 목적별 동의(STEP 14). 브라우저 마이크 권한과 별개이며 실행 시점마다 다시 확인한다 */
export const RECORD_CONSENTS: ConsentType[] = ['AUDIO_RECORDING', 'AUDIO_STORAGE'];
export const TRANSCRIBE_CONSENTS: ConsentType[] = ['AUDIO_RECORDING', 'AUDIO_TRANSCRIPTION_PROCESSING', 'AUDIO_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE'];
export const PLAY_CONSENTS: ConsentType[] = ['AUDIO_STORAGE'];
export const TRANSCRIPT_CONSENTS: ConsentType[] = ['CONSULTATION_TRANSCRIPT_STORAGE'];

const err = (code: 'INVALID_STATE_TRANSITION' | 'RESOURCE_CONFLICT' | 'VALIDATION_ERROR', message: string, status: HttpStatus, reason?: string) =>
  new AppException(code, message, status, reason ? [{ field: 'recording', reason }] : undefined);

type RecordingRow = Prisma.ConsultationRecordingGetPayload<{ include: { file: true; transcripts: { select: { id: true; version: true } } } }>;
type SegmentRow = Prisma.TranscriptSegmentGetPayload<object>;
interface StoredChange {
  segmentIndex: number;
  text?: string;
  speakerLabel?: SpeakerLabel;
}

/**
 * 상담 녹음·전사·검토(STEP 14).
 * - 권한: THERAPIST(담당 환자, WRITE_CLINICAL/VIEW_CLINICAL)만. ADMIN은 상담 음성·전사에 접근하지 않는다(운영 지표만).
 *   환자 본인 조회는 이번 단계에서 열지 않는다(검토되지 않은 원문을 자동 공개하지 않음).
 * - 음성은 MediaAsset(RustFS 비공개 버킷, 서버 생성 키)로 저장하고, 재생은 인증된 서버 경유 스트림으로만(사전 서명 URL 발급 안 함 — 회수 불가 문제).
 * - Raw AI Transcript(transcripts + transcript_segments)는 불변. 치료사 수정은 transcript_revisions(바뀐 세그먼트만)로 쌓는다.
 * - 확정(FINALIZED)된 Reviewed Transcript만 STEP 15 입력 Contract로 만들 수 있다.
 */
@Injectable()
export class ConsultationsService {
  private readonly logger = new Logger('Consultations');

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly config: AppConfigService,
    private readonly files: FilesService,
    private readonly storage: StorageService,
    private readonly aiJobs: AiJobsService,
  ) {}

  // ── 상담 ───────────────────────────────────────────────────────────────

  async create(ctx: AuthContext, patientId: string, title: string | undefined, requestId?: string): Promise<ConsultationView> {
    if (ctx.role !== 'THERAPIST' || !ctx.therapistId) throw AuthErrors.roleForbidden();
    await this.policy.resolve(ctx, patientId, 'WRITE_CLINICAL', requestId);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, patientId, 'WRITE_CLINICAL', { requireOpen: true });
      const c = await tx.consultation.create({
        data: { organizationId: ctx.organizationId, patientId, therapistId: ctx.therapistId!, title: title?.trim() || null, status: 'IN_PROGRESS', startedAt: this.clock.now() },
      });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'CONSULTATION_CREATED', resourceType: 'Consultation', resourceId: c.id, metadata: { patientId } });
      return c;
    });
    return this.consultationView(row, []);
  }

  async list(ctx: AuthContext, patientId: string, requestId?: string): Promise<ConsultationView[]> {
    await this.policy.resolve(ctx, patientId, 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.consultation.findMany({
      where: { organizationId: ctx.organizationId, patientId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { recordings: { orderBy: { createdAt: 'desc' }, include: { file: true, transcripts: { select: { id: true, version: true } } } } },
    });
    const views = [];
    for (const r of rows) views.push(this.consultationView(r, await this.recordingViews(r.recordings)));
    return views;
  }

  async get(ctx: AuthContext, consultationId: string, requestId?: string): Promise<ConsultationView> {
    const c = await this.loadConsultation(ctx, consultationId, 'VIEW_CLINICAL', requestId);
    const recs = await this.prisma.consultationRecording.findMany({
      where: { organizationId: ctx.organizationId, consultationId: c.id },
      orderBy: { createdAt: 'desc' },
      include: { file: true, transcripts: { select: { id: true, version: true } } },
    });
    return this.consultationView(c, await this.recordingViews(recs));
  }

  private async loadConsultation(ctx: AuthContext, id: string, action: 'VIEW_CLINICAL' | 'WRITE_CLINICAL', requestId?: string) {
    const c = await this.prisma.consultation.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!c || ctx.role !== 'THERAPIST' || !(await this.policy.can(ctx, c.patientId, action))) {
      await this.policy.deny(ctx, id, 'CONSULTATION_ACCESS', requestId, 'Consultation');
      throw AuthErrors.notFound();
    }
    return c;
  }

  // ── 녹음 ───────────────────────────────────────────────────────────────

  async createRecording(ctx: AuthContext, consultationId: string, requestId?: string): Promise<ConsultationRecordingView> {
    const c = await this.loadConsultation(ctx, consultationId, 'WRITE_CLINICAL', requestId);
    await this.consents.assertActive(ctx.organizationId, c.patientId, RECORD_CONSENTS);
    const snapshot: Record<string, string | null> = {};
    for (const t of TRANSCRIBE_CONSENTS) {
      const row = await this.prisma.consent.findFirst({ where: { organizationId: ctx.organizationId, patientId: c.patientId, consentType: t, status: 'GRANTED' }, select: { id: true } });
      snapshot[t] = row?.id ?? null;
    }
    const rec = await this.prisma.$transaction(async (tx) => {
      const r = await tx.consultationRecording.create({
        data: {
          organizationId: ctx.organizationId,
          consultationId: c.id,
          patientId: c.patientId,
          createdByMembershipId: ctx.membershipId,
          participantsConfirmed: true,
          consentSnapshot: snapshot as Prisma.InputJsonValue,
        },
        include: { file: true, transcripts: { select: { id: true, version: true } } },
      });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'CONSULTATION_RECORDING_CREATED', resourceType: 'ConsultationRecording', resourceId: r.id, metadata: { consultationId: c.id } });
      return r;
    });
    return (await this.recordingViews([rec]))[0]!;
  }

  private async loadRecording(ctx: AuthContext, id: string, action: 'VIEW_CLINICAL' | 'WRITE_CLINICAL', requestId?: string): Promise<RecordingRow> {
    const r = await this.prisma.consultationRecording.findFirst({ where: { id, organizationId: ctx.organizationId }, include: { file: true, transcripts: { select: { id: true, version: true } } } });
    if (!r || ctx.role !== 'THERAPIST' || !(await this.policy.can(ctx, r.patientId, action))) {
      await this.policy.deny(ctx, id, 'RECORDING_ACCESS', requestId, 'ConsultationRecording');
      throw AuthErrors.notFound();
    }
    return r;
  }

  async getRecording(ctx: AuthContext, id: string, requestId?: string): Promise<ConsultationRecordingView> {
    return (await this.recordingViews([await this.loadRecording(ctx, id, 'VIEW_CLINICAL', requestId)]))[0]!;
  }

  /** 업로드 요청: 기존 STEP 07 업로드 흐름(서버 생성 키 → staging에 사전 서명 PUT → complete에서 크기·SHA-256·시그니처 검증) 재사용 */
  async uploadIntent(ctx: AuthContext, id: string, dto: { mimeType: string; sizeBytes: number; sha256: string; durationMs?: number }, requestId?: string) {
    const r = await this.loadRecording(ctx, id, 'WRITE_CLINICAL', requestId);
    if (r.status !== 'CREATED' && r.status !== 'UPLOADING') throw err('INVALID_STATE_TRANSITION', '이 녹음은 업로드할 수 없는 상태입니다.', HttpStatus.CONFLICT, r.status);
    if (dto.durationMs !== undefined && dto.durationMs > this.config.consultationAudioMaxSeconds * 1000 + 2000) {
      throw err('VALIDATION_ERROR', '최대 녹음 시간을 넘었습니다.', HttpStatus.UNPROCESSABLE_ENTITY, 'AUDIO_TOO_LONG');
    }
    await this.consents.assertActive(ctx.organizationId, r.patientId, RECORD_CONSENTS);
    const intent = await this.files.createUploadIntent(
      ctx,
      { purpose: 'AUDIO_RECORDING', fileName: `consultation-audio.${extFor(dto.mimeType)}`, mimeType: dto.mimeType, sizeBytes: dto.sizeBytes, sha256: dto.sha256, patientId: r.patientId } as never,
      requestId,
    );
    await this.prisma.consultationRecording.update({
      where: { id: r.id },
      data: { status: 'UPLOADING', fileId: intent.fileId, mimeType: dto.mimeType, sizeBytes: BigInt(dto.sizeBytes), clientDurationMs: dto.durationMs ?? null },
    });
    return intent;
  }

  /** 업로드 완료: 서버 검증(크기·체크섬·시그니처) → UPLOADED + 보관 만료 시각 설정 */
  async finalizeUpload(ctx: AuthContext, id: string, requestId?: string): Promise<ConsultationRecordingView> {
    const r = await this.loadRecording(ctx, id, 'WRITE_CLINICAL', requestId);
    if (r.status === 'UPLOADED' || r.status === 'TRANSCRIBING' || r.status === 'REVIEW_REQUIRED' || r.status === 'COMPLETED') return this.getRecording(ctx, id, requestId);
    if (r.status !== 'UPLOADING' || !r.fileId) throw err('INVALID_STATE_TRANSITION', '업로드 중인 녹음이 아닙니다.', HttpStatus.CONFLICT, r.status);
    await this.consents.assertActive(ctx.organizationId, r.patientId, RECORD_CONSENTS);
    try {
      await this.files.complete(ctx, r.fileId, requestId);
    } catch (e) {
      await this.prisma.consultationRecording.update({ where: { id: r.id }, data: { status: 'FAILED', failureReason: 'UPLOAD_REJECTED' } });
      throw e;
    }
    const retention = new Date(this.clock.now().getTime() + this.config.consultationAudioRetentionDays * 86_400_000);
    await this.prisma.$transaction(async (tx) => {
      await tx.consultationRecording.update({ where: { id: r.id }, data: { status: 'UPLOADED', audioRetentionUntil: retention } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'CONSULTATION_AUDIO_UPLOADED', resourceType: 'ConsultationRecording', resourceId: r.id, metadata: { mimeType: r.mimeType } });
    });
    return this.getRecording(ctx, id, requestId);
  }

  /** 전사 요청: 동의 4종 확인 → TRANSCRIPTION 작업(Outbox → speech Queue → Worker → FastAPI Whisper). 같은 녹음·모델 설정은 기존 작업 반환 */
  async requestTranscription(ctx: AuthContext, id: string, dto: { language?: 'ko' | 'en' | 'auto'; domainPrompt?: boolean; retranscribe?: boolean }, requestId: string) {
    const r = await this.loadRecording(ctx, id, 'WRITE_CLINICAL', requestId);
    if (!['UPLOADED', 'TRANSCRIBING', 'REVIEW_REQUIRED', 'COMPLETED', 'FAILED'].includes(r.status) || !r.fileId || r.audioDeletedAt || r.deletionRequestedAt || r.file?.status !== 'READY') {
      throw err('INVALID_STATE_TRANSITION', '전사할 수 있는 녹음이 아닙니다(업로드 완료 후 요청).', HttpStatus.CONFLICT, r.status);
    }
    await this.consents.assertActive(ctx.organizationId, r.patientId, TRANSCRIBE_CONSENTS);
    const modelId = this.config.sttModelId;
    const modelRevision = STT_MODEL_REVISIONS[modelId];
    const language = dto.language ?? 'ko';
    const domainPrompt = Boolean(dto.domainPrompt);
    const configKey = `${r.id}-${modelId}-${modelRevision.slice(0, 12)}-${language}-${domainPrompt ? 'p' : 'n'}`;
    const idem = dto.retranscribe ? `stt-${randomUUID()}` : `stt-${configKey}`;
    const accepted = await this.aiJobs.createTranscriptionJob(ctx, {
      patientId: r.patientId,
      consultationId: r.consultationId,
      recordingId: r.id,
      fileId: r.fileId,
      modelId,
      modelRevision,
      language,
      domainPrompt,
      idempotencyKey: idem.slice(0, 100),
      requestId,
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.consultationRecording.update({ where: { id: r.id }, data: { status: 'TRANSCRIBING', transcriptionJobId: accepted.job.id, failureReason: null } });
      if (!accepted.replayed) {
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'TRANSCRIPTION_REQUESTED', resourceType: 'ConsultationRecording', resourceId: r.id, metadata: { aiJobId: accepted.job.id, modelId, language, domainPrompt } });
      }
    });
    return { aiJobId: accepted.job.id, replayed: accepted.replayed, modelId, modelRevision };
  }

  /** 음성 재생: 서버 경유 인증 스트림(사전 서명 URL을 발급하지 않음 — 발급 후 회수할 수 없기 때문) */
  async audio(ctx: AuthContext, id: string, requestId?: string): Promise<{ stream: Readable; size: number; mimeType: string }> {
    const r = await this.loadRecording(ctx, id, 'VIEW_CLINICAL', requestId);
    if (!r.file || r.file.status !== 'READY' || r.audioDeletedAt || r.deletionRequestedAt) throw AuthErrors.notFound();
    await this.consents.assertActive(ctx.organizationId, r.patientId, PLAY_CONSENTS);
    const { body, size } = await this.storage.getStream(r.file.storageKey);
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'CONSULTATION_AUDIO_PLAYED', resourceType: 'ConsultationRecording', resourceId: r.id });
    return { stream: body, size, mimeType: r.file.mimeType };
  }

  /**
   * 녹음 삭제(원본 음성 + 선택적으로 전사 텍스트). 순서: 신규 접근 차단 → 진행 중 작업 취소 → 저장소 객체 삭제 → DB 상태 → 감사(메타데이터만).
   * 버전 관리된 백업 객체까지 즉시 삭제됨을 보장하지 않는다(저장소 설정에 따름 — 문서 107).
   */
  async deleteRecording(ctx: AuthContext, id: string, includeTranscripts: boolean, requestId?: string): Promise<ConsultationRecordingView> {
    const r = await this.loadRecording(ctx, id, 'WRITE_CLINICAL', requestId);
    if (r.status === 'DELETED') return this.getRecording(ctx, id, requestId);
    const now = this.clock.now();
    await this.prisma.consultationRecording.update({ where: { id: r.id }, data: { status: 'DELETION_REQUESTED', deletionRequestedAt: now } });
    await cancelTranscriptionJobs(this.prisma, { organizationId: r.organizationId, recordingId: r.id });
    await this.purgeAudio(r.id);
    await this.prisma.$transaction(async (tx) => {
      if (includeTranscripts) {
        const ts = await tx.transcript.findMany({ where: { organizationId: r.organizationId, recordingId: r.id }, select: { id: true } });
        // 전사 텍스트(세그먼트·Revision)는 CASCADE로 함께 삭제. AI 결과 행에는 텍스트를 두지 않는다(메타데이터만)
        await tx.transcript.deleteMany({ where: { id: { in: ts.map((t) => t.id) } } });
      }
      await tx.consultationRecording.update({ where: { id: r.id }, data: { status: 'DELETED' } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'CONSULTATION_RECORDING_DELETED', resourceType: 'ConsultationRecording', resourceId: r.id, metadata: { includeTranscripts } });
    });
    return this.getRecording(ctx, id, requestId);
  }

  /** 원본 음성 객체 삭제(삭제 요청·보관 만료·동의 철회 공통). 멱등 */
  async purgeAudio(recordingId: string): Promise<boolean> {
    const r = await this.prisma.consultationRecording.findUnique({ where: { id: recordingId }, include: { file: true } });
    if (!r || r.audioDeletedAt) return false;
    if (r.file && r.file.status !== 'DELETED') {
      await this.storage.delete(r.file.storageKey).catch(() => this.logger.warn({ message: 'audio_delete_deferred', recordingId }));
      if (r.file.stagingKey) await this.storage.delete(r.file.stagingKey).catch(() => undefined);
      await this.prisma.mediaAsset.update({ where: { id: r.file.id }, data: { status: 'DELETED', deletedAt: this.clock.now() } });
    }
    await this.prisma.consultationRecording.update({ where: { id: r.id }, data: { audioDeletedAt: this.clock.now() } });
    return true;
  }

  // ── 전사·검토 ──────────────────────────────────────────────────────────

  private async loadTranscript(ctx: AuthContext, id: string, action: 'VIEW_CLINICAL' | 'WRITE_CLINICAL', requestId?: string) {
    const t = await this.prisma.transcript.findFirst({
      where: { id, organizationId: ctx.organizationId },
      include: { consultation: { select: { patientId: true } }, segments: { orderBy: { segmentIndex: 'asc' } }, revisions: { orderBy: { version: 'asc' } }, recording: { include: { file: true } } },
    });
    if (!t || ctx.role !== 'THERAPIST' || !(await this.policy.can(ctx, t.consultation.patientId, action))) {
      await this.policy.deny(ctx, id, 'TRANSCRIPT_ACCESS', requestId, 'Transcript');
      throw AuthErrors.notFound();
    }
    await this.consents.assertActive(ctx.organizationId, t.consultation.patientId, TRANSCRIPT_CONSENTS);
    return t;
  }

  async getTranscript(ctx: AuthContext, id: string, requestId?: string): Promise<TranscriptView> {
    const t = await this.loadTranscript(ctx, id, 'VIEW_CLINICAL', requestId);
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'TRANSCRIPT_VIEWED', resourceType: 'Transcript', resourceId: t.id });
    return this.transcriptView(t);
  }

  async listRevisions(ctx: AuthContext, id: string, requestId?: string): Promise<TranscriptRevisionView[]> {
    const t = await this.loadTranscript(ctx, id, 'VIEW_CLINICAL', requestId);
    const editors = await this.prisma.membership.findMany({ where: { id: { in: t.revisions.map((r) => r.editedByMembershipId) } }, select: { id: true, user: { select: { displayName: true } } } });
    const name = new Map(editors.map((e) => [e.id, e.user.displayName]));
    return t.revisions.map((r) => ({
      id: r.id,
      version: r.version,
      parentRevisionId: r.parentRevisionId,
      revisionType: r.revisionType as TranscriptRevisionView['revisionType'],
      reason: r.reason,
      changes: r.changes as unknown as SegmentChange[],
      editedByName: name.get(r.editedByMembershipId) ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** 수정 Revision(바뀐 세그먼트만). baseRevision이 현재와 다르면 409(동시 수정 충돌). Raw 세그먼트는 바꾸지 않는다 */
  async createRevision(
    ctx: AuthContext,
    id: string,
    dto: { baseRevision: number; revisionType: 'TEXT_CORRECTION' | 'SPEAKER_LABEL_UPDATE'; reason?: string; changes: StoredChange[] },
    requestId?: string,
  ): Promise<TranscriptView> {
    const t = await this.loadTranscript(ctx, id, 'WRITE_CLINICAL', requestId);
    if (t.reviewStatus === 'FINALIZED' || t.reviewStatus === 'SUPERSEDED') throw err('INVALID_STATE_TRANSITION', '확정된 전사는 수정할 수 없습니다.', HttpStatus.CONFLICT, t.reviewStatus);
    const indices = new Set(t.segments.map((s) => s.segmentIndex));
    const seen = new Set<number>();
    for (const c of dto.changes) {
      if (!indices.has(c.segmentIndex) || seen.has(c.segmentIndex)) throw err('VALIDATION_ERROR', '세그먼트 번호가 올바르지 않습니다.', HttpStatus.UNPROCESSABLE_ENTITY, 'SEGMENT_INDEX');
      seen.add(c.segmentIndex);
      if (c.text === undefined && c.speakerLabel === undefined) throw err('VALIDATION_ERROR', '변경 내용이 없습니다.', HttpStatus.UNPROCESSABLE_ENTITY, 'EMPTY_CHANGE');
    }
    await this.prisma.$transaction(async (tx) => {
      const bumped = await tx.transcript.updateMany({
        where: { id: t.id, currentRevision: dto.baseRevision, reviewStatus: { notIn: ['FINALIZED', 'SUPERSEDED'] } },
        data: { currentRevision: { increment: 1 }, reviewStatus: 'EDITING' },
      });
      if (bumped.count === 0) throw err('RESOURCE_CONFLICT', '다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도해주세요.', HttpStatus.CONFLICT, 'REVISION_CONFLICT');
      const parent = await tx.transcriptRevision.findFirst({ where: { transcriptId: t.id, version: dto.baseRevision }, select: { id: true } });
      await tx.transcriptRevision.create({
        data: {
          organizationId: t.organizationId,
          transcriptId: t.id,
          version: dto.baseRevision + 1,
          parentRevisionId: parent?.id ?? null,
          revisionType: dto.revisionType,
          reason: dto.reason ?? null,
          changes: dto.changes.map((c) => ({ segmentIndex: c.segmentIndex, ...(c.text !== undefined ? { text: c.text } : {}), ...(c.speakerLabel ? { speakerLabel: c.speakerLabel } : {}) })) as Prisma.InputJsonValue,
          editedByMembershipId: ctx.membershipId,
        },
      });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'TRANSCRIPT_REVISED', resourceType: 'Transcript', resourceId: t.id, metadata: { version: dto.baseRevision + 1, revisionType: dto.revisionType, changedSegments: dto.changes.length } });
    });
    return this.getTranscript(ctx, id, requestId);
  }

  /** 검토 확정(치료사). AI 결과 생성만으로는 확정되지 않는다 */
  async finalize(ctx: AuthContext, id: string, baseRevision: number, requestId?: string): Promise<TranscriptView> {
    const t = await this.loadTranscript(ctx, id, 'WRITE_CLINICAL', requestId);
    if (t.reviewStatus === 'FINALIZED') return this.transcriptView(t);
    if (t.reviewStatus === 'SUPERSEDED') throw err('INVALID_STATE_TRANSITION', '대체된 전사입니다.', HttpStatus.CONFLICT, t.reviewStatus);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const ok = await tx.transcript.updateMany({
        where: { id: t.id, currentRevision: baseRevision, reviewStatus: { notIn: ['FINALIZED', 'SUPERSEDED'] } },
        data: { currentRevision: { increment: 1 }, reviewStatus: 'FINALIZED', finalizedAt: now, finalizedByMembershipId: ctx.membershipId },
      });
      if (ok.count === 0) throw err('RESOURCE_CONFLICT', '다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도해주세요.', HttpStatus.CONFLICT, 'REVISION_CONFLICT');
      const parent = await tx.transcriptRevision.findFirst({ where: { transcriptId: t.id, version: baseRevision }, select: { id: true } });
      await tx.transcriptRevision.create({
        data: { organizationId: t.organizationId, transcriptId: t.id, version: baseRevision + 1, parentRevisionId: parent?.id ?? null, revisionType: 'REVIEW_COMPLETED', changes: [], editedByMembershipId: ctx.membershipId },
      });
      // 같은 녹음의 이전 확정 전사는 대체됨으로 표시(이력은 보존)
      if (t.recordingId) {
        await tx.transcript.updateMany({ where: { organizationId: t.organizationId, recordingId: t.recordingId, id: { not: t.id }, reviewStatus: 'FINALIZED' }, data: { reviewStatus: 'SUPERSEDED' } });
        await tx.consultationRecording.update({ where: { id: t.recordingId }, data: { status: 'COMPLETED' } });
      }
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'TRANSCRIPT_FINALIZED', resourceType: 'Transcript', resourceId: t.id, metadata: { revision: baseRevision + 1 } });
    });
    return this.getTranscript(ctx, id, requestId);
  }

  /** STEP 15 입력 Contract — FINALIZED Reviewed Transcript만(미검토 AI 전사는 거부). 이번 단계에서는 LLM을 호출하지 않는다 */
  async reviewedInput(ctx: AuthContext, id: string, requestId?: string): Promise<ReviewedConsultationTranscriptInput> {
    const t = await this.loadTranscript(ctx, id, 'WRITE_CLINICAL', requestId);
    if (t.reviewStatus !== 'FINALIZED' || !t.finalizedAt || !t.finalizedByMembershipId) {
      throw err('INVALID_STATE_TRANSITION', '치료사 검토가 확정된 전사만 사용할 수 있습니다.', HttpStatus.CONFLICT, 'TRANSCRIPT_NOT_FINALIZED');
    }
    const view = this.transcriptView(t);
    const lastEdit = [...t.revisions].reverse().find((r) => r.revisionType === 'REVIEW_COMPLETED');
    return {
      schemaVersion: '1.0',
      transcriptId: t.id,
      transcriptRevisionId: lastEdit?.id ?? null,
      transcriptRevision: t.currentRevision,
      consultationId: t.consultationId,
      patientContextReference: { organizationId: t.organizationId, patientId: t.consultation.patientId },
      transcriptSegments: view.segments.map((s) => ({ segmentIndex: s.segmentIndex, startMs: s.startMs, endMs: s.endMs, speakerLabel: s.speakerLabel, text: s.text, edited: s.edited })),
      speakerLabels: [...new Set(view.segments.map((s) => s.speakerLabel))],
      transcriptLanguage: t.language,
      reviewStatus: 'FINALIZED',
      reviewedAt: t.finalizedAt.toISOString(),
      reviewedByMembershipId: t.finalizedByMembershipId,
      sourceArtifactHash: t.sourceArtifactHash ?? '',
      sourceModel: { modelId: t.modelId, modelRevision: t.modelRevision, decodingConfigHash: t.decodingConfigHash },
      qualitySummary: {
        qualityStatus: (t.qualityStatus as TranscriptView['qualityStatus']) ?? null,
        qualityFlags: (t.qualityFlags as string[] | null) ?? [],
        criticalSpanCount: view.segments.reduce((n, s) => n + s.criticalSpans.length, 0),
        editedSegmentCount: view.segments.filter((s) => s.edited).length,
      },
    };
  }

  // ── 표현 ───────────────────────────────────────────────────────────────

  private transcriptView(t: Prisma.TranscriptGetPayload<{ include: { segments: true; revisions: true } }>): TranscriptView {
    const folded = foldRevisions(t.segments, t.revisions.map((r) => r.changes as unknown as StoredChange[]));
    return {
      id: t.id,
      consultationId: t.consultationId,
      recordingId: t.recordingId,
      origin: 'STT',
      reviewStatus: t.reviewStatus,
      qualityStatus: (t.qualityStatus as TranscriptView['qualityStatus']) ?? null,
      qualityFlags: (t.qualityFlags as string[] | null) ?? [],
      language: t.language,
      modelId: t.modelId,
      modelRevision: t.modelRevision,
      decodingConfigHash: t.decodingConfigHash,
      audioDurationMs: t.audioDurationMs,
      speechDurationMs: t.speechDurationMs,
      processingTimeMs: t.processingTimeMs,
      realTimeFactor: t.realTimeFactor,
      currentRevision: t.currentRevision,
      segments: folded,
      finalizedAt: t.finalizedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      draft: t.reviewStatus !== 'FINALIZED',
    };
  }

  private consultationView(c: { id: string; patientId: string; therapistId: string; status: ConsultationView['status']; title: string | null; startedAt: Date | null; endedAt: Date | null; createdAt: Date }, recordings: ConsultationRecordingView[]): ConsultationView {
    return { id: c.id, patientId: c.patientId, therapistId: c.therapistId, status: c.status, title: c.title, startedAt: c.startedAt?.toISOString() ?? null, endedAt: c.endedAt?.toISOString() ?? null, createdAt: c.createdAt.toISOString(), recordings };
  }

  private async recordingViews(rows: RecordingRow[]): Promise<ConsultationRecordingView[]> {
    const jobIds = rows.map((r) => r.transcriptionJobId).filter((x): x is string => Boolean(x));
    const jobs = jobIds.length ? await this.prisma.aIJob.findMany({ where: { id: { in: jobIds } }, select: { id: true, status: true, errorCode: true } }) : [];
    const byId = new Map(jobs.map((j) => [j.id, j]));
    return rows.map((r) => {
      const job = r.transcriptionJobId ? byId.get(r.transcriptionJobId) : undefined;
      const stage: ConsultationRecordingView['transcriptionStage'] = !job
        ? null
        : job.status === 'SUCCEEDED'
          ? 'COMPLETED'
          : job.status === 'FAILED'
            ? 'FAILED'
            : job.status === 'CANCELLED' || job.status === 'CANCEL_REQUESTED'
              ? 'CANCELLED'
              : job.status === 'RUNNING'
                ? 'TRANSCRIBING'
                : 'QUEUED';
      let status = r.status;
      if (status === 'TRANSCRIBING' && stage === 'FAILED') status = 'FAILED';
      if (status === 'TRANSCRIBING' && stage === 'CANCELLED') status = 'CANCELLED';
      const latest = [...r.transcripts].sort((a, b) => b.version - a.version)[0];
      return {
        id: r.id,
        consultationId: r.consultationId,
        status,
        durationMs: r.clientDurationMs,
        mimeType: r.mimeType,
        sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes),
        participantsConfirmed: r.participantsConfirmed,
        fileId: r.fileId,
        transcriptionJobId: r.transcriptionJobId,
        transcriptionStage: stage,
        transcriptionErrorCode: job?.status === 'FAILED' ? (job.errorCode ?? 'FAILED') : null,
        transcriptId: latest?.id ?? null,
        audioAvailable: Boolean(r.file && r.file.status === 'READY' && !r.audioDeletedAt && !r.deletionRequestedAt),
        audioRetentionUntil: r.audioRetentionUntil?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        failureReason: r.failureReason,
      };
    });
  }
}

/** Raw 세그먼트 + Revision(바뀐 세그먼트만) 순서대로 적용 → 검토 반영 세그먼트 */
export function foldRevisions(segments: SegmentRow[], revisions: StoredChange[][]): TranscriptSegmentView[] {
  const text = new Map<number, string>();
  const speaker = new Map<number, SpeakerLabel>();
  for (const changes of revisions) {
    for (const c of changes ?? []) {
      if (c.text !== undefined) text.set(c.segmentIndex, c.text);
      if (c.speakerLabel) speaker.set(c.segmentIndex, c.speakerLabel);
    }
  }
  return segments.map((s) => {
    const edited = text.has(s.segmentIndex) && text.get(s.segmentIndex) !== s.text;
    return {
      segmentIndex: s.segmentIndex,
      startMs: s.startOffsetMs,
      endMs: s.endOffsetMs,
      aiText: s.text,
      text: text.get(s.segmentIndex) ?? s.text,
      speakerLabel: speaker.get(s.segmentIndex) ?? ((s.speakerLabel as SpeakerLabel | null) ?? 'UNKNOWN'),
      edited,
      qualityFlags: (s.qualityFlags as string[] | null) ?? [],
      criticalSpans: (s.criticalSpans as CriticalSpan[] | null) ?? [],
      avgLogprob: s.avgLogprob,
      noSpeechProb: s.noSpeechProb,
      words: (s.words as TranscriptSegmentView['words'] | null) ?? [],
    };
  });
}

function extFor(mime: string): string {
  return ({ 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/flac': 'flac' } as Record<string, string>)[mime] ?? 'bin';
}
