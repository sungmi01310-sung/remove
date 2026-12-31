import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { AI_JOB_ACTIVE_STATUSES, type ConsentType, type FileUploadIntentResponse, type FileView } from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import { logAnalysisEvent } from '../common/logging/analysis-events.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { AppConfigService } from '../config/app-config.service.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { KnowledgeAccessPolicy } from '../knowledge/knowledge-access.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import type { MediaAsset } from '../generated/prisma/client.js';
import { AiJobErrors } from '../ai-jobs/ai-job-errors.js';
import { StorageObjectMissingError, StorageService, StorageUnavailableError, finalObjectKey, stagingObjectKey } from '../storage/storage.service.js';
import type { FileUploadIntentDto } from './dto/file.dto.js';
import { PURPOSE_POLICIES, matchesDeclaredType, sanitizeFileName } from './file-policy.js';

const ANALYSIS_INPUT_CONSENTS: ConsentType[] = ['CAMERA', 'OPTIONAL_MEDIA_STORAGE'];
const HEAD_BYTES = 64;
const TEXT_TYPES = new Set(['text/plain', 'text/markdown', 'application/json']);

/**
 * 파일 업로드·검증·다운로드.
 * 1) upload-intent: 권한·동의·MIME·크기 확인 → MediaAsset(PENDING_UPLOAD) + staging 키 서명 PUT URL(짧은 만료)
 * 2) 클라이언트가 Object Storage에 직접 PUT
 * 3) complete: 서버가 staging 객체를 읽어 크기·SHA-256·magic bytes 확인 → 최종 키로 복사(READY) 또는 REJECTED
 * 4) 다운로드는 서버 경유(권한 확인·감사 로그 후 스트리밍). 다운로드용 서명 URL은 발급하지 않는다.
 * 서명 URL·저장소 키·파일 내용은 로그·감사 로그에 남기지 않는다.
 */
@Injectable()
export class FilesService {
  private readonly logger = new Logger('Files');

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly config: AppConfigService,
    private readonly clock: ClockService,
    private readonly knowledge: KnowledgeAccessPolicy,
  ) {}

  private requireStorage(): void {
    if (!this.storage.configured) throw AiJobErrors.featureDisabled();
  }

  private async withStorage<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof StorageUnavailableError) throw AiJobErrors.storageUnavailable();
      throw error;
    }
  }

  async createUploadIntent(ctx: AuthContext, dto: FileUploadIntentDto, requestId?: string): Promise<FileUploadIntentResponse> {
    this.requireStorage();
    const policy = PURPOSE_POLICIES[dto.purpose];
    if (!policy) throw AiJobErrors.featureDisabled();
    // 개발·테스트 전용 용도: PIPELINE_CHECK 또는 STEP 08 서버 Pose 진단이 켜진 비운영 환경에서만
    if (policy.devOnly && !this.config.devPipelineCheckEnabled && !this.config.aiPoseEngineEnabled) throw AiJobErrors.featureDisabled();
    if (policy.devOnly && ctx.role === 'PATIENT') throw AuthErrors.notFound();
    if (policy.roles && !policy.roles.includes(ctx.role as 'THERAPIST' | 'PATIENT' | 'ADMIN')) throw AuthErrors.roleForbidden();
    if (policy.knowledgeManage) await this.knowledge.requireManage(ctx);
    const mediaType = policy.mimeTypes[dto.mimeType];
    if (!mediaType) throw AiJobErrors.fileTypeNotAllowed();
    const max = policy.maxBytes({ analysisInputMax: this.config.fileMaxAnalysisInputBytes, audioMax: this.config.consultationAudioMaxBytes });
    if (dto.sizeBytes > max) throw AiJobErrors.fileTooLarge(max);
    const fileName = sanitizeFileName(dto.fileName);
    if (!fileName) throw DomainErrors.validation('fileName', 'invalid');

    let patientId: string | null = null;
    if (policy.requiresPatient) {
      if (!dto.patientId) throw DomainErrors.validation('patientId', 'required');
      const action = ctx.role === 'PATIENT' ? 'WRITE_OWN_RECORDS' : 'WRITE_CLINICAL';
      patientId = (await this.policy.resolve(ctx, dto.patientId, action, requestId)).id;
      await this.consents.assertActive(ctx.organizationId, patientId, (policy.consents as ConsentType[] | undefined) ?? ANALYSIS_INPUT_CONSENTS);
    } else if (dto.patientId) {
      throw DomainErrors.validation('patientId', 'not_allowed_for_purpose');
    }

    const fileId = randomUUID();
    const stagingKey = stagingObjectKey(ctx.organizationId, fileId, randomBytes(18).toString('base64url'));
    const ttl = this.config.fileUploadUrlTtlSeconds;
    const expiresAt = new Date(this.clock.now().getTime() + ttl * 1000);

    const uploadUrl = await this.withStorage(() => this.storage.presignPut(stagingKey, dto.mimeType, dto.sizeBytes, ttl));
    await this.prisma.$transaction(async (tx) => {
      await tx.mediaAsset.create({
        data: {
          id: fileId,
          organizationId: ctx.organizationId,
          ownerUserId: ctx.userId,
          uploadedByMembershipId: ctx.membershipId,
          patientId,
          mediaType,
          purpose: dto.purpose,
          status: 'PENDING_UPLOAD',
          bucket: this.storage.bucket,
          storageKey: finalObjectKey(ctx.organizationId, fileId),
          stagingKey,
          mimeType: dto.mimeType,
          sizeBytes: BigInt(dto.sizeBytes),
          checksum: dto.sha256,
          originalFileName: fileName,
          uploadExpiresAt: expiresAt,
        },
      });
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'FILE_UPLOAD_REQUESTED',
        resourceType: 'MediaAsset',
        resourceId: fileId,
        metadata: { purpose: dto.purpose, mimeType: dto.mimeType, sizeBytes: dto.sizeBytes },
      });
    });
    logAnalysisEvent(this.logger, 'log', 'STORAGE_UPLOAD_STARTED', { requestId, fileId, status: 'PENDING_UPLOAD' });
    return { fileId, uploadUrl, uploadMethod: 'PUT', requiredHeaders: { 'Content-Type': dto.mimeType }, expiresAt: expiresAt.toISOString() };
  }

  /** 서버 측 검증 후 READY 전환. 실패 시 staging 객체를 지우고 REJECTED로 남긴다(사유 코드만 기록). */
  async complete(ctx: AuthContext, fileId: string, requestId?: string): Promise<FileView> {
    this.requireStorage();
    const file = await this.prisma.mediaAsset.findFirst({ where: { id: fileId, organizationId: ctx.organizationId } });
    if (!file || file.uploadedByMembershipId !== ctx.membershipId) {
      await this.policy.deny(ctx, fileId, 'COMPLETE_UPLOAD', requestId, 'MediaAsset');
      throw AuthErrors.notFound();
    }
    if (PURPOSE_POLICIES[file.purpose]?.knowledgeManage) await this.knowledge.requireManage(ctx);
    if (file.status === 'READY') return this.toView(file); // 멱등
    if (file.status === 'VERIFYING') throw AiJobErrors.fileUploadInvalid('VERIFICATION_IN_PROGRESS');
    if (file.status !== 'PENDING_UPLOAD' || !file.stagingKey) throw AiJobErrors.fileUploadInvalid('NOT_PENDING');

    if (file.uploadExpiresAt && file.uploadExpiresAt.getTime() < this.clock.now().getTime()) {
      return this.reject(ctx, file, 'UPLOAD_EXPIRED', requestId);
    }
    // 동시 complete 요청 직렬화: PENDING_UPLOAD → VERIFYING을 먼저 차지한 요청만 검증한다
    const claimed = await this.prisma.mediaAsset.updateMany({ where: { id: file.id, status: 'PENDING_UPLOAD' }, data: { status: 'VERIFYING' } });
    if (claimed.count === 0) throw AiJobErrors.fileUploadInvalid('VERIFICATION_IN_PROGRESS');

    let reason: string | null;
    try {
      reason = await this.withStorage(() => this.verifyStaged(file));
      if (!reason) await this.withStorage(() => this.storage.copy(file.stagingKey as string, file.storageKey, file.mimeType));
    } catch (error) {
      // 저장소 일시 장애: 다시 complete할 수 있도록 되돌린다
      await this.prisma.mediaAsset.updateMany({ where: { id: file.id, status: 'VERIFYING' }, data: { status: 'PENDING_UPLOAD' } });
      throw error;
    }
    if (reason) return this.reject(ctx, file, reason, requestId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const res = await tx.mediaAsset.updateMany({
        where: { id: file.id, status: 'VERIFYING' },
        data: { status: 'READY', stagingKey: null, verifiedAt: this.clock.now(), uploadExpiresAt: null },
      });
      if (res.count === 0) throw AiJobErrors.fileUploadInvalid('CONCURRENT_UPDATE');
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'FILE_UPLOAD_COMPLETED',
        resourceType: 'MediaAsset',
        resourceId: file.id,
        metadata: { purpose: file.purpose, sizeBytes: Number(file.sizeBytes) },
      });
      return tx.mediaAsset.findUniqueOrThrow({ where: { id: file.id } });
    });
    await this.storage.delete(file.stagingKey).catch(() => this.logger.warn({ message: 'staging_delete_deferred', fileId: file.id }));
    logAnalysisEvent(this.logger, 'log', 'STORAGE_UPLOAD_VERIFIED', { requestId, fileId: file.id, status: 'READY' });
    return this.toView(updated);
  }

  /** null이면 통과, 아니면 거부 사유 코드 */
  private async verifyStaged(file: MediaAsset): Promise<string | null> {
    const key = file.stagingKey as string;
    let head: { size: number };
    try {
      head = await this.storage.head(key);
    } catch (error) {
      if (error instanceof StorageObjectMissingError) return 'NOT_UPLOADED';
      throw error;
    }
    const expectedSize = Number(file.sizeBytes);
    if (head.size !== expectedSize) return 'SIZE_MISMATCH';

    const { body } = await this.storage.getStream(key);
    const hash = createHash('sha256');
    const keepWhole = TEXT_TYPES.has(file.mimeType);
    const chunks: Buffer[] = [];
    let headBuf = Buffer.alloc(0);
    let total = 0;
    for await (const chunk of body as Readable) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += buf.length;
      if (total > expectedSize) {
        (body as Readable).destroy();
        return 'SIZE_MISMATCH';
      }
      hash.update(buf);
      if (headBuf.length < HEAD_BYTES) headBuf = Buffer.concat([headBuf, buf.subarray(0, HEAD_BYTES - headBuf.length)]);
      if (keepWhole) chunks.push(buf);
    }
    if (total !== expectedSize) return 'SIZE_MISMATCH';
    if (hash.digest('hex') !== file.checksum) return 'CHECKSUM_MISMATCH';
    if (!matchesDeclaredType(file.mimeType, headBuf, keepWhole ? Buffer.concat(chunks) : undefined)) return 'CONTENT_TYPE_MISMATCH';
    return null;
  }

  private async reject(ctx: AuthContext, file: MediaAsset, reason: string, requestId?: string): Promise<never> {
    if (file.stagingKey) await this.storage.delete(file.stagingKey).catch(() => undefined);
    await this.prisma.$transaction(async (tx) => {
      await tx.mediaAsset.updateMany({ where: { id: file.id, status: { in: ['PENDING_UPLOAD', 'VERIFYING'] } }, data: { status: 'REJECTED', rejectionReason: reason, stagingKey: null } });
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'FILE_UPLOAD_REJECTED',
        result: 'FAILURE',
        resourceType: 'MediaAsset',
        resourceId: file.id,
        metadata: { reason, purpose: file.purpose },
      });
    });
    logAnalysisEvent(this.logger, 'warn', 'STORAGE_UPLOAD_REJECTED', { requestId, fileId: file.id, status: 'REJECTED', errorCode: reason });
    throw AiJobErrors.fileUploadInvalid(reason);
  }

  /** 조회·다운로드 권한: 합성 테스트 파일은 업로더 또는 ADMIN, 환자 파일은 담당 치료사 또는 환자 본인 */
  private async loadReadable(ctx: AuthContext, fileId: string, requestId?: string): Promise<MediaAsset> {
    const file = await this.prisma.mediaAsset.findFirst({ where: { id: fileId, organizationId: ctx.organizationId, status: { not: 'DELETED' } } });
    let allowed = false;
    if (file) {
      if (PURPOSE_POLICIES[file.purpose]?.noGenericDownload || file.purpose === 'REPORT') {
        // STEP 14 상담 음성, STEP 19 리포트 PDF: 범용 파일 API로는 조회·다운로드하지 않는다(전용 API가 동의·담당 관계·환자 공개를 확인)
        allowed = false;
      } else if (file.patientId) {
        allowed = await this.policy.can(ctx, file.patientId, ctx.role === 'PATIENT' ? 'VIEW_OWN_RECORDS' : 'VIEW_CLINICAL');
      } else if (file.purpose === 'DIAGNOSTIC_TEST') {
        allowed = ctx.role !== 'PATIENT' && (file.ownerUserId === ctx.userId || ctx.role === 'ADMIN');
      } else {
        allowed = file.ownerUserId === ctx.userId;
      }
    }
    if (file && allowed) return file;
    await this.policy.deny(ctx, fileId, 'VIEW_FILE', requestId, 'MediaAsset');
    throw AuthErrors.notFound();
  }

  async get(ctx: AuthContext, fileId: string, requestId?: string): Promise<FileView> {
    return this.toView(await this.loadReadable(ctx, fileId, requestId));
  }

  async download(ctx: AuthContext, fileId: string, requestId?: string): Promise<{ stream: Readable; file: MediaAsset }> {
    this.requireStorage();
    const file = await this.loadReadable(ctx, fileId, requestId);
    if (file.status !== 'READY') throw AiJobErrors.fileNotReady();
    const { body } = await this.withStorage(async () => {
      try {
        return await this.storage.getStream(file.storageKey);
      } catch (error) {
        if (error instanceof StorageObjectMissingError) throw AiJobErrors.fileNotReady();
        throw error;
      }
    });
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'FILE_DOWNLOADED', resourceType: 'MediaAsset', resourceId: file.id, metadata: { purpose: file.purpose } });
    return { stream: body, file };
  }

  /** 삭제 요청 → DELETE_PENDING (객체 삭제는 Worker 정리 배치). 진행 중 작업이 참조하면 거부 */
  async requestDelete(ctx: AuthContext, fileId: string, requestId?: string): Promise<FileView> {
    const file = await this.loadReadable(ctx, fileId, requestId);
    const canDelete =
      ctx.role === 'ADMIN' ? !file.patientId : file.ownerUserId === ctx.userId || (file.patientId ? await this.policy.can(ctx, file.patientId, 'WRITE_CLINICAL') : false);
    if (!canDelete) {
      await this.policy.deny(ctx, fileId, 'DELETE_FILE', requestId, 'MediaAsset');
      throw AuthErrors.notFound();
    }
    if (file.status === 'DELETE_PENDING') return this.toView(file);
    const activeJob = await this.prisma.aIJob.findFirst({ where: { inputFileId: file.id, status: { in: [...AI_JOB_ACTIVE_STATUSES] } }, select: { id: true } });
    if (activeJob) throw DomainErrors.invalidState('진행 중인 분석 작업이 사용하는 파일은 삭제할 수 없습니다.');
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.mediaAsset.update({ where: { id: file.id }, data: { status: 'DELETE_PENDING' } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'FILE_DELETE_REQUESTED', resourceType: 'MediaAsset', resourceId: file.id, metadata: { purpose: file.purpose } });
      return tx.mediaAsset.findUniqueOrThrow({ where: { id: file.id } });
    });
    return this.toView(updated);
  }

  toView(file: MediaAsset): FileView {
    return {
      id: file.id,
      purpose: file.purpose,
      status: file.status,
      mimeType: file.mimeType,
      sizeBytes: Number(file.sizeBytes),
      originalFileName: file.originalFileName,
      patientId: file.patientId,
      createdAt: file.createdAt.toISOString(),
      verifiedAt: file.verifiedAt ? file.verifiedAt.toISOString() : null,
    };
  }
}
