import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { buffer as readAll } from 'node:stream/consumers';
import {
  POSE_MODEL_FILE_VERSION,
  POSE_MODEL_NAME,
  POSE_MODEL_SHA256,
  POSE_SCHEMA_VERSION,
  POSE_SDK_VERSION,
  POSTURE_CAPTURE_PROTOCOL_VERSION,
  type FacingDirection,
  type LandmarkBatchAccepted,
  type LandmarkBatchRequest,
  type PoseClientStats,
  type PoseDelegate,
  type PoseExecutionPath,
  type PoseInferenceSource,
  type PoseModelVariant,
  type PoseQualityFlag,
  type PoseSessionStatus,
  type PoseSessionView,
} from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ClockService } from '../common/time/clock.service.js';
import { AppConfigService } from '../config/app-config.service.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { StorageService, StorageUnavailableError, poseChunkKey } from '../storage/storage.service.js';
import type { CancelPoseSessionDto, CompletePoseSessionDto, CreatePoseSessionDto, PoseSessionListQuery } from './dto/pose-session.dto.js';
import { batchPayloadHash, summarizeQuality, validateLandmarkBatch } from './landmark-batch.validator.js';

type Tx = Prisma.TransactionClient;

/** 좌표 저장에 필요한 동의: (A) 카메라 실시간 사용 (B) AI 처리 (C) 좌표 저장. 원본 영상 저장(D)은 이 기능에서 사용하지 않는다. */
export const POSE_RECORDING_CONSENTS = ['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE'] as const;
const ACTIVE = ['CREATED', 'IN_PROGRESS'] as const;

const SESSION_SELECT = {
  id: true,
  organizationId: true,
  patientId: true,
  status: true,
  captureMode: true,
  inferenceSource: true,
  modelName: true,
  modelVariant: true,
  modelFileVersion: true,
  modelChecksum: true,
  sdkVersion: true,
  delegate: true,
  executionPath: true,
  coordinateSchemaVersion: true,
  exerciseSessionId: true,
  startedAt: true,
  endedAt: true,
  expiresAt: true,
  durationMs: true,
  storedBatchCount: true,
  storedFrameCount: true,
  validFrameCount: true,
  lastSequenceNumber: true,
  clientStats: true,
  qualitySummary: true,
  failureReason: true,
  requestedByMembershipId: true,
  idempotencyKey: true,
  createdAt: true,
  captureView: true,
  facingDirection: true,
  captureProtocolVersion: true,
  cameraMirrored: true,
  analysisConfigSnapshot: true,
  exerciseTemplateId: true,
  analyzedBodySide: true,
  walkingDirection: true,
  walkingMode: true,
} satisfies Prisma.MotionSessionSelect;
type SessionRow = Prisma.MotionSessionGetPayload<{ select: typeof SESSION_SELECT }>;

const PoseErrors = {
  notActive: (reason: string) => new AppException('POSE_SESSION_NOT_ACTIVE', '기록 중인 분석 세션이 아닙니다.', HttpStatus.CONFLICT, [{ field: 'status', reason }]),
  limit: (max: number) => new AppException('POSE_SESSION_LIMIT', '동시에 진행할 수 있는 분석 세션 수를 초과했습니다.', HttpStatus.CONFLICT, [{ field: 'activeSessions', reason: `max_${max}` }]),
  invalid: (field: string, reason: string) => new AppException('POSE_BATCH_INVALID', '좌표 데이터 형식이 올바르지 않습니다.', HttpStatus.BAD_REQUEST, [{ field, reason }]),
  conflict: (reason: string) => new AppException('POSE_BATCH_CONFLICT', '같은 배치 ID로 다른 좌표 데이터가 전송되었습니다.', HttpStatus.CONFLICT, [{ field: 'batchId', reason }]),
  outOfOrder: (expected: number) =>
    new AppException('POSE_BATCH_OUT_OF_ORDER', '좌표 배치 순서가 올바르지 않습니다.', HttpStatus.CONFLICT, [{ field: 'sequenceNumber', reason: `expected_${expected}` }]),
  incomplete: (reason: string) => new AppException('POSE_BATCHES_INCOMPLETE', '아직 저장되지 않은 좌표 배치가 있습니다.', HttpStatus.CONFLICT, [{ field: 'lastSequenceNumber', reason }]),
  modelUnverified: (field: string) => new AppException('POSE_MODEL_UNVERIFIED', '확인되지 않은 모델 정보입니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field, reason: 'unknown_model' }]),
  disabled: () => new AppException('FEATURE_DISABLED', '현재 환경에서 사용할 수 없는 기능입니다.', HttpStatus.NOT_FOUND),
  storage: () => new AppException('STORAGE_UNAVAILABLE', '파일 저장소를 일시적으로 사용할 수 없습니다.', HttpStatus.SERVICE_UNAVAILABLE),
};

const toStatus = (s: string): PoseSessionStatus => (s === 'CREATED' ? 'STARTING' : s === 'IN_PROGRESS' ? 'RECORDING' : (s as PoseSessionStatus));

/**
 * STEP 08 실시간 Pose 좌표 기록 세션(MotionSession.sessionKind = POSE_CAPTURE).
 * - 추론은 브라우저(MediaPipe)에서 수행하고 서버는 좌표 배치만 받는다. 원본 영상은 받지 않는다.
 * - 출처(inferenceSource)는 서버가 CLIENT_MODEL로 고정한다(클라이언트가 SERVER_MODEL을 지정할 수 없음).
 * - 좌표 배치는 gzip JSON으로 Object Storage에 저장하고 DB에는 메타데이터(순번·해시·크기·시간 범위)만 둔다.
 * - 멱등성: (세션, batchId) 유니크 + 정규화 내용 해시. 같은 내용 재전송은 replayed, 다른 내용은 409.
 * - 순서: 배치 번호는 1부터 연속. 누락이 있으면 완료할 수 없다.
 * - 이 데이터는 기술적 좌표 기록이며 진단·처방·운동 정확도 평가가 아니다.
 */
@Injectable()
export class PoseSessionsService {
  private readonly logger = new Logger('PoseSessions');

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly config: AppConfigService,
    private readonly storage: StorageService,
  ) {}

  // ── 생성 ──────────────────────────────────────────────────────────────────

  async create(ctx: AuthContext, dto: CreatePoseSessionDto, requestId?: string): Promise<PoseSessionView> {
    if (!this.config.poseRecordingEnabled) throw PoseErrors.disabled();
    const patientId = this.targetPatient(ctx, dto.patientId);
    this.verifyModel(dto.model);
    const captureView = dto.captureView ?? 'UNKNOWN';
    const facing = dto.facingDirection ?? 'UNKNOWN';
    if (facing !== 'UNKNOWN' && captureView !== 'LEFT_SIDE' && captureView !== 'RIGHT_SIDE') throw DomainErrors.validation('facingDirection', 'side_view_only');
    // STEP 10: 운동·측면은 함께 지정(한쪽만 있으면 분석 대상을 정할 수 없음)
    const exerciseTemplateId = dto.exerciseTemplateId ?? null;
    const analyzedBodySide = dto.analyzedBodySide ?? null;
    if ((exerciseTemplateId === null) !== (analyzedBodySide === null)) throw DomainErrors.validation('analyzedBodySide', 'exercise_and_side_required_together');
    // STEP 12 보행 기록: 진행 방향·보행 모드는 함께, 운동 지정과는 함께 쓸 수 없다. BACK 촬영은 보행 기록에서만
    const walkingDirection = dto.walkingDirection ?? null;
    const walkingMode = dto.walkingMode ?? null;
    if ((walkingDirection === null) !== (walkingMode === null)) throw DomainErrors.validation('walkingMode', 'walking_direction_and_mode_required_together');
    if (walkingDirection && exerciseTemplateId) throw DomainErrors.validation('walkingDirection', 'gait_and_exercise_exclusive');
    if (captureView === 'BACK' && !walkingDirection) throw DomainErrors.validation('captureView', 'back_view_gait_only');
    if (!this.storage.configured) throw PoseErrors.storage();

    const replay = await this.prisma.motionSession.findUnique({
      where: { organizationId_idempotencyKey: { organizationId: ctx.organizationId, idempotencyKey: `pose:${dto.clientRequestId}` } },
      select: SESSION_SELECT,
    });
    if (replay) {
      if (replay.requestedByMembershipId !== ctx.membershipId || replay.patientId !== patientId) throw DomainErrors.duplicateRequest();
      return this.toView(replay);
    }

    const writeAction = ctx.role === 'PATIENT' ? 'WRITE_OWN_RECORDS' : 'WRITE_CLINICAL';
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, patientId, writeAction, { requireActive: true });
        await this.consents.assertActive(ctx.organizationId, patientId, [...POSE_RECORDING_CONSENTS], tx);
        // 사용자별 동시 세션 수 제한(동시 생성 요청 직렬화)
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pose-session:${ctx.membershipId}`}))`;
        const now = this.clock.now();
        const active = await tx.motionSession.count({
          where: { organizationId: ctx.organizationId, requestedByMembershipId: ctx.membershipId, sessionKind: 'POSE_CAPTURE', status: { in: [...ACTIVE] }, expiresAt: { gt: now } },
        });
        const max = this.config.poseMaxActiveSessionsPerUser;
        if (active >= max) throw PoseErrors.limit(max);
        if (exerciseTemplateId && analyzedBodySide) await assertExerciseCaptureSupported(tx, ctx.organizationId, exerciseTemplateId, analyzedBodySide, captureView);
        if (dto.exerciseSessionId) {
          const es = await tx.exerciseSession.findFirst({ where: { id: dto.exerciseSessionId, organizationId: ctx.organizationId, patientId }, select: { id: true } });
          if (!es) throw DomainErrors.validation('exerciseSessionId', 'not_found');
        }
        const created = await tx.motionSession.create({
          data: {
            organizationId: ctx.organizationId,
            patientId,
            sessionKind: 'POSE_CAPTURE',
            status: 'IN_PROGRESS',
            captureMode: dto.captureMode,
            inferenceSource: 'CLIENT_MODEL',
            requestedByMembershipId: ctx.membershipId,
            modelName: dto.model.name,
            modelVariant: dto.model.variant,
            modelFileVersion: dto.model.version,
            modelChecksum: dto.model.checksum,
            sdkVersion: dto.model.sdkVersion,
            delegate: dto.model.delegate,
            executionPath: dto.model.executionPath,
            coordinateSchemaVersion: POSE_SCHEMA_VERSION,
            exerciseSessionId: dto.exerciseSessionId ?? null,
            startedAt: now,
            lastActivityAt: now,
            expiresAt: new Date(now.getTime() + this.config.poseSessionIdleTimeoutMs),
            analysisConfigSnapshot: { kind: 'POSE_CAPTURE', recordingFps: dto.recordingFps, capture: { width: dto.capture.width, height: dto.capture.height, frameRate: dto.capture.frameRate ?? null, mirrored: dto.capture.mirrored }, maxSessionSeconds: this.config.poseMaxSessionSeconds },
            idempotencyKey: `pose:${dto.clientRequestId}`,
            captureView,
            facingDirection: facing,
            captureProtocolVersion: POSTURE_CAPTURE_PROTOCOL_VERSION,
            cameraMirrored: dto.capture.mirrored,
            exerciseTemplateId,
            analyzedBodySide,
            walkingDirection,
            walkingMode,
          },
          select: SESSION_SELECT,
        });
        await this.audit.write(tx, {
          ...auditActor(ctx, requestId),
          action: 'POSE_SESSION_STARTED',
          resourceType: 'MotionSession',
          resourceId: created.id,
          metadata: { variant: dto.model.variant, delegate: dto.model.delegate, executionPath: dto.model.executionPath, role: ctx.role },
        });
        return created;
      });
      return this.toView(row);
    } catch (e) {
      if (isUniqueViolation(e)) {
        const existing = await this.prisma.motionSession.findUnique({
          where: { organizationId_idempotencyKey: { organizationId: ctx.organizationId, idempotencyKey: `pose:${dto.clientRequestId}` } },
          select: SESSION_SELECT,
        });
        if (existing && existing.requestedByMembershipId === ctx.membershipId && existing.patientId === patientId) return this.toView(existing);
        throw DomainErrors.duplicateRequest();
      }
      throw e;
    }
  }

  // ── 좌표 배치 ─────────────────────────────────────────────────────────────

  async addBatch(ctx: AuthContext, sessionId: string, body: unknown, requestId?: string): Promise<LandmarkBatchAccepted> {
    const result = validateLandmarkBatch(body, { maxFrames: this.config.poseMaxBatchFrames, maxSessionMs: this.config.poseMaxSessionSeconds * 1000 });
    if (!result.ok) throw PoseErrors.invalid(result.field, result.reason);
    const batch = result.value;
    const raw = Buffer.from(JSON.stringify(batch), 'utf8');
    if (raw.byteLength > this.config.poseMaxBatchBytes) throw PoseErrors.invalid('body', `max_bytes_${this.config.poseMaxBatchBytes}`);
    const hash = batchPayloadHash(batch);

    const session = await this.ownSession(ctx, sessionId, requestId);
    const replay = await this.findReplay(session, batch, hash);
    if (replay) return replay;
    this.assertWritable(session, batch);

    const key = poseChunkKey(session.organizationId, session.id, batch.sequenceNumber, batch.batchId, hash);
    const gz = gzipSync(raw);
    try {
      await this.storage.putObject(key, gz, 'application/gzip');
    } catch (e) {
      if (e instanceof StorageUnavailableError) throw PoseErrors.storage();
      throw e;
    }

    try {
      const stored = await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ status: string; last_sequence_number: number; expires_at: Date | null; started_at: Date | null }>>`
          SELECT status::text AS status, last_sequence_number, expires_at, started_at FROM motion_sessions
          WHERE id = ${session.id}::uuid AND organization_id = ${session.organizationId}::uuid FOR UPDATE`;
        const cur = locked[0];
        if (!cur) throw AuthErrors.notFound();
        this.assertWritable({ status: cur.status, lastSequenceNumber: cur.last_sequence_number, expiresAt: cur.expires_at, startedAt: cur.started_at }, batch);
        await this.policy.lockForWrite(tx, ctx, session.patientId, ctx.role === 'PATIENT' ? 'WRITE_OWN_RECORDS' : 'WRITE_CLINICAL', { requireActive: true });
        await this.consents.assertActive(session.organizationId, session.patientId, [...POSE_RECORDING_CONSENTS], tx);

        await tx.motionSeriesArtifact.create({
          data: {
            organizationId: session.organizationId,
            motionSessionId: session.id,
            storageKey: key,
            format: 'JSON_GZ',
            schemaVersion: batch.schemaVersion,
            coordinateSystem: 'NORMALIZED_AND_WORLD',
            sampleRate: sampleRate(batch, nominalFps(session.analysisConfigSnapshot)),
            frameCount: batch.frameCount,
            // 저장 객체(gzip 바이트) SHA-256 — AI 서버가 내려받은 바이트를 이 값으로 검증한다(STEP 09)
            checksum: createHash('sha256').update(gz).digest('hex'),
            sequenceNumber: batch.sequenceNumber,
            batchId: batch.batchId,
            payloadHash: hash,
            segmentIndex: batch.segmentIndex,
            firstTimestampMs: batch.firstTimestampMs,
            lastTimestampMs: batch.lastTimestampMs,
            byteSize: gz.byteLength,
            rawByteSize: raw.byteLength,
            inferenceSource: 'CLIENT_MODEL',
          },
        });
        const q = summarizeQuality(batch.frames);
        const current = await tx.motionSession.findUniqueOrThrow({ where: { id: session.id }, select: { qualitySummary: true } });
        const merged = mergeQuality(current.qualitySummary as QualitySummary | null, q);
        const now = this.clock.now();
        const updated = await tx.motionSession.update({
          where: { id: session.id },
          data: {
            storedBatchCount: { increment: 1 },
            storedFrameCount: { increment: batch.frameCount },
            validFrameCount: merged.detectedFrameCount,
            lastSequenceNumber: batch.sequenceNumber,
            qualitySummary: merged as unknown as Prisma.InputJsonValue,
            lastActivityAt: now,
            expiresAt: new Date(now.getTime() + this.config.poseSessionIdleTimeoutMs),
          },
          select: { storedFrameCount: true },
        });
        return updated.storedFrameCount;
      });
      return { batchId: batch.batchId, sequenceNumber: batch.sequenceNumber, frameCount: batch.frameCount, replayed: false, storedFrameCount: stored };
    } catch (e) {
      // DB 기록 실패 → 방금 올린 객체 정리(best-effort). 동시 재전송이 먼저 커밋했다면 그 결과를 돌려준다.
      if (isUniqueViolation(e)) {
        const again = await this.findReplay(session, batch, hash);
        if (again) return again;
      }
      await this.storage.delete(key).catch(() => this.logger.warn(`orphan pose chunk cleanup failed session=${session.id} seq=${batch.sequenceNumber}`));
      if (isUniqueViolation(e)) throw PoseErrors.outOfOrder(session.lastSequenceNumber + 1);
      throw e;
    }
  }

  // ── 완료·취소 ─────────────────────────────────────────────────────────────

  async complete(ctx: AuthContext, sessionId: string, dto: CompletePoseSessionDto, requestId?: string): Promise<PoseSessionView> {
    const session = await this.ownSession(ctx, sessionId, requestId);
    if (session.status === 'COMPLETED') return this.toView(session);
    const row = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ status: string; last_sequence_number: number; stored_batch_count: number }>>`
        SELECT status::text AS status, last_sequence_number, stored_batch_count FROM motion_sessions WHERE id = ${session.id}::uuid FOR UPDATE`;
      const cur = locked[0]!;
      if (cur.status === 'COMPLETED') return tx.motionSession.findUniqueOrThrow({ where: { id: session.id }, select: SESSION_SELECT });
      if (cur.status !== 'IN_PROGRESS') throw PoseErrors.notActive(cur.status);
      if (dto.lastSequenceNumber !== cur.last_sequence_number) throw PoseErrors.incomplete(`server_${cur.last_sequence_number}`);
      if (cur.stored_batch_count === 0) throw PoseErrors.incomplete('no_batches');
      const now = this.clock.now();
      const c = dto.clientStats;
      const stats: PoseClientStats & { provenance: 'CLIENT_REPORTED' } = {
        inferenceFrameCount: c.inferenceFrameCount,
        detectedFrameCount: c.detectedFrameCount,
        droppedFrameCount: c.droppedFrameCount,
        recordedFrameCount: c.recordedFrameCount,
        averageInferenceFps: c.averageInferenceFps,
        averageInferenceDurationMs: c.averageInferenceDurationMs,
        p95InferenceDurationMs: c.p95InferenceDurationMs,
        averageRenderFps: c.averageRenderFps,
        segmentCount: c.segmentCount,
        provenance: 'CLIENT_REPORTED',
      };
      const done = await tx.motionSession.update({
        where: { id: session.id },
        data: {
          status: 'COMPLETED',
          endedAt: now,
          durationMs: session.startedAt ? Math.max(0, now.getTime() - session.startedAt.getTime()) : null,
          totalFrameCount: session.storedFrameCount,
          clientStats: stats as unknown as Prisma.InputJsonValue,
          expiresAt: null,
          lastActivityAt: now,
        },
        select: SESSION_SELECT,
      });
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'POSE_SESSION_COMPLETED',
        resourceType: 'MotionSession',
        resourceId: session.id,
        metadata: { batches: done.storedBatchCount, frames: done.storedFrameCount },
      });
      return done;
    });
    return this.toView(row);
  }

  /** 사용자가 기록을 취소하면 저장된 좌표 Chunk를 삭제한다(DB 메타데이터는 deletedAt 표시, 객체 삭제는 best-effort). */
  async cancel(ctx: AuthContext, sessionId: string, dto: CancelPoseSessionDto, requestId?: string): Promise<PoseSessionView> {
    const session = await this.ownSession(ctx, sessionId, requestId);
    if (session.status === 'CANCELLED') return this.toView(session);
    const reason = dto.reason ?? 'USER_CANCELLED';
    const { row, keys } = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.motionSession.updateMany({
        where: { id: session.id, status: { in: [...ACTIVE] } },
        data: { status: 'CANCELLED', endedAt: this.clock.now(), failureReason: reason, expiresAt: null },
      });
      if (moved.count === 0) {
        const cur = await tx.motionSession.findUniqueOrThrow({ where: { id: session.id }, select: SESSION_SELECT });
        if (cur.status === 'CANCELLED') return { row: cur, keys: [] as string[] };
        throw PoseErrors.notActive(cur.status);
      }
      const keys = await this.markChunksDeleted(tx, session.id);
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'POSE_SESSION_CANCELLED', resourceType: 'MotionSession', resourceId: session.id, metadata: { reason, chunks: keys.length } });
      return { row: await tx.motionSession.findUniqueOrThrow({ where: { id: session.id }, select: SESSION_SELECT }), keys };
    });
    await this.deleteObjects(keys);
    return this.toView(row);
  }

  /**
   * 동의 철회 시(ConsentsService.revoke 트랜잭션 안에서 호출) 해당 환자의 진행 중 기록을 중단한다.
   * 이미 저장된 좌표의 보존·삭제는 별도 정책(자동 삭제 아님). 이후 배치는 상태·동의 검사로 거부된다.
   */
  async cancelActiveForConsentRevocation(tx: Tx, organizationId: string, patientId: string): Promise<number> {
    const res = await tx.motionSession.updateMany({
      where: { organizationId, patientId, sessionKind: 'POSE_CAPTURE', status: { in: [...ACTIVE] } },
      data: { status: 'CANCELLED', endedAt: this.clock.now(), failureReason: 'CONSENT_REVOKED', expiresAt: null },
    });
    return res.count;
  }

  // ── 조회 ──────────────────────────────────────────────────────────────────

  async get(ctx: AuthContext, sessionId: string, requestId?: string): Promise<PoseSessionView> {
    return this.toView(await this.viewable(ctx, sessionId, requestId));
  }

  async mine(ctx: AuthContext, q: PoseSessionListQuery): Promise<PoseSessionView[]> {
    if (!ctx.patientId) throw AuthErrors.roleForbidden();
    return this.list(ctx, ctx.patientId, q);
  }

  async forPatient(ctx: AuthContext, patientId: string, q: PoseSessionListQuery, requestId?: string): Promise<PoseSessionView[]> {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    return this.list(ctx, patientId, q);
  }

  /** 저장된 좌표 Chunk 원본(서버 경유). 환자 본인·담당 치료사만, 열람은 감사 로그에 남긴다. */
  async chunk(ctx: AuthContext, sessionId: string, sequence: number, requestId?: string): Promise<LandmarkBatchRequest> {
    const session = await this.viewable(ctx, sessionId, requestId);
    const art = await this.prisma.motionSeriesArtifact.findFirst({
      where: { motionSessionId: session.id, organizationId: session.organizationId, sequenceNumber: sequence, deletedAt: null },
      select: { storageKey: true, payloadHash: true },
    });
    if (!art) throw AuthErrors.notFound();
    let data: Buffer;
    try {
      const { body } = await this.storage.getStream(art.storageKey);
      data = await readAll(body);
    } catch (e) {
      if (e instanceof StorageUnavailableError) throw PoseErrors.storage();
      throw AuthErrors.notFound();
    }
    const parsed = JSON.parse(gunzipSync(data).toString('utf8')) as LandmarkBatchRequest;
    if (art.payloadHash && batchPayloadHash(parsed) !== art.payloadHash) {
      this.logger.error(`pose chunk hash mismatch session=${session.id} seq=${sequence}`);
      throw new AppException('STORAGE_UNAVAILABLE', '저장된 좌표 데이터를 확인할 수 없습니다.', HttpStatus.SERVICE_UNAVAILABLE);
    }
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'POSE_DATA_VIEWED', resourceType: 'MotionSession', resourceId: session.id, metadata: { sequence, role: ctx.role } });
    return parsed;
  }

  // ── 내부 ──────────────────────────────────────────────────────────────────

  private targetPatient(ctx: AuthContext, requested?: string): string {
    if (ctx.role === 'PATIENT') {
      if (!ctx.patientId) throw AuthErrors.roleForbidden();
      if (requested && requested !== ctx.patientId) throw AuthErrors.patientNotFound();
      return ctx.patientId;
    }
    if (ctx.role === 'THERAPIST') {
      if (!requested) throw DomainErrors.validation('patientId', 'required');
      return requested;
    }
    throw AuthErrors.roleForbidden();
  }

  /** 서버가 아는 고정 모델(이름·버전·SDK·체크섬)만 허용. 체크섬은 브라우저가 실제 로드한 파일의 SHA-256. */
  private verifyModel(m: { name: string; variant: PoseModelVariant; version: string; checksum: string; sdkVersion: string }) {
    if (m.name !== POSE_MODEL_NAME) throw PoseErrors.modelUnverified('model.name');
    if (m.version !== POSE_MODEL_FILE_VERSION) throw PoseErrors.modelUnverified('model.version');
    if (m.sdkVersion !== POSE_SDK_VERSION) throw PoseErrors.modelUnverified('model.sdkVersion');
    if (POSE_MODEL_SHA256[m.variant] !== m.checksum) throw PoseErrors.modelUnverified('model.checksum');
  }

  /** 기록 중 세션에 쓰기: 세션을 만든 Membership만(치료사가 만든 세션에 환자가 쓰거나 그 반대 불가) */
  private async ownSession(ctx: AuthContext, sessionId: string, requestId?: string): Promise<SessionRow> {
    const s = await this.prisma.motionSession.findFirst({ where: { id: sessionId, organizationId: ctx.organizationId, sessionKind: 'POSE_CAPTURE' }, select: SESSION_SELECT });
    if (!s || s.requestedByMembershipId !== ctx.membershipId) {
      await this.policy.deny(ctx, sessionId, 'WRITE_POSE_SESSION', requestId, 'MotionSession');
      throw AuthErrors.notFound();
    }
    return s;
  }

  private async viewable(ctx: AuthContext, sessionId: string, requestId?: string): Promise<SessionRow> {
    const s = await this.prisma.motionSession.findFirst({ where: { id: sessionId, organizationId: ctx.organizationId, sessionKind: 'POSE_CAPTURE' }, select: SESSION_SELECT });
    const action = ctx.role === 'PATIENT' ? 'VIEW' : 'VIEW_CLINICAL';
    if (!s || (ctx.role !== 'PATIENT' && ctx.role !== 'THERAPIST') || (ctx.role === 'PATIENT' && s.patientId !== ctx.patientId) || !(await this.policy.can(ctx, s.patientId, action))) {
      await this.policy.deny(ctx, sessionId, 'VIEW_POSE_SESSION', requestId, 'MotionSession');
      throw AuthErrors.notFound();
    }
    return s;
  }

  private async findReplay(session: SessionRow, batch: LandmarkBatchRequest, hash: string): Promise<LandmarkBatchAccepted | null> {
    const existing = await this.prisma.motionSeriesArtifact.findFirst({
      where: { motionSessionId: session.id, OR: [{ batchId: batch.batchId }, { sequenceNumber: batch.sequenceNumber }] },
      select: { batchId: true, payloadHash: true, sequenceNumber: true, frameCount: true },
    });
    if (!existing) return null;
    if (existing.batchId !== batch.batchId) throw PoseErrors.conflict('sequence_taken');
    if (existing.payloadHash !== hash) throw PoseErrors.conflict('payload_mismatch');
    const cur = await this.prisma.motionSession.findUniqueOrThrow({ where: { id: session.id }, select: { storedFrameCount: true } });
    return { batchId: batch.batchId, sequenceNumber: existing.sequenceNumber ?? batch.sequenceNumber, frameCount: existing.frameCount, replayed: true, storedFrameCount: cur.storedFrameCount };
  }

  private assertWritable(s: { status: string; lastSequenceNumber: number; expiresAt: Date | null; startedAt: Date | null }, batch: LandmarkBatchRequest) {
    if (s.status !== 'IN_PROGRESS') throw PoseErrors.notActive(s.status);
    const now = this.clock.now().getTime();
    if (!s.expiresAt || s.expiresAt.getTime() <= now) throw PoseErrors.notActive('EXPIRED');
    if (s.startedAt && now - s.startedAt.getTime() > this.config.poseMaxSessionSeconds * 1000 + this.config.poseSessionIdleTimeoutMs) throw PoseErrors.notActive('MAX_DURATION');
    if (batch.sequenceNumber !== s.lastSequenceNumber + 1) throw PoseErrors.outOfOrder(s.lastSequenceNumber + 1);
  }

  private async markChunksDeleted(tx: Tx, sessionId: string): Promise<string[]> {
    const arts = await tx.motionSeriesArtifact.findMany({ where: { motionSessionId: sessionId, deletedAt: null, batchId: { not: null } }, select: { storageKey: true } });
    if (arts.length) await tx.motionSeriesArtifact.updateMany({ where: { motionSessionId: sessionId, deletedAt: null }, data: { deletedAt: this.clock.now() } });
    return arts.map((a) => a.storageKey);
  }

  private async deleteObjects(keys: string[]) {
    for (const k of keys) await this.storage.delete(k).catch(() => this.logger.warn('pose chunk delete failed (will remain marked deleted)'));
  }

  private async list(ctx: AuthContext, patientId: string, q: PoseSessionListQuery): Promise<PoseSessionView[]> {
    const rows = await this.prisma.motionSession.findMany({
      where: { organizationId: ctx.organizationId, patientId, sessionKind: 'POSE_CAPTURE' },
      orderBy: { createdAt: 'desc' },
      take: q.limit ?? 20,
      select: SESSION_SELECT,
    });
    return rows.map((r) => this.toView(r));
  }

  private toView(r: SessionRow): PoseSessionView {
    const quality = r.qualitySummary as QualitySummary | null;
    return {
      id: r.id,
      patientId: r.patientId,
      status: toStatus(r.status),
      captureMode: 'WEBCAM',
      inferenceSource: (r.inferenceSource ?? 'CLIENT_MODEL') as PoseInferenceSource,
      model: {
        name: r.modelName ?? '',
        variant: (r.modelVariant ?? 'FULL') as PoseModelVariant,
        version: r.modelFileVersion ?? '',
        checksum: r.modelChecksum ?? '',
        sdkVersion: r.sdkVersion ?? '',
        delegate: (r.delegate ?? 'CPU') as PoseDelegate,
        executionPath: (r.executionPath ?? 'MAIN_THREAD') as PoseExecutionPath,
      },
      coordinateSchemaVersion: r.coordinateSchemaVersion ?? POSE_SCHEMA_VERSION,
      exerciseSessionId: r.exerciseSessionId,
      startedAt: r.startedAt?.toISOString() ?? null,
      endedAt: r.endedAt?.toISOString() ?? null,
      expiresAt: r.expiresAt?.toISOString() ?? null,
      durationMs: r.durationMs,
      storedBatchCount: r.storedBatchCount,
      storedFrameCount: r.storedFrameCount,
      detectedFrameCount: quality?.detectedFrameCount ?? 0,
      lastSequenceNumber: r.lastSequenceNumber,
      clientStats: (r.clientStats as PoseSessionView['clientStats']) ?? null,
      qualitySummary: quality?.flags ?? null,
      failureReason: r.failureReason,
      createdAt: r.createdAt.toISOString(),
      captureView: (r.captureView ?? 'UNKNOWN') as PoseSessionView['captureView'],
      facingDirection: (r.facingDirection ?? 'UNKNOWN') as FacingDirection,
      captureProtocolVersion: r.captureProtocolVersion,
      exerciseTemplateId: r.exerciseTemplateId,
      analyzedBodySide: (r.analyzedBodySide as 'LEFT' | 'RIGHT' | null) ?? null,
      walkingDirection: (r.walkingDirection as PoseSessionView['walkingDirection']) ?? null,
      walkingMode: (r.walkingMode as PoseSessionView['walkingMode']) ?? null,
    };
  }
}

/**
 * STEP 10: 운동 버전에 사용 중인 분석 정의가 있고, 선택한 측면·촬영 방향을 정의가 지원하는지 확인한다.
 * (촬영 방향을 자동으로 바꾸거나 추정하지 않는다 — 지원하지 않으면 400으로 알린다)
 */
async function assertExerciseCaptureSupported(tx: Prisma.TransactionClient, organizationId: string, exerciseTemplateId: string, side: 'LEFT' | 'RIGHT', captureView: string): Promise<void> {
  const def = await tx.exerciseAnalysisDefinition.findFirst({
    where: { organizationId, exerciseTemplateId, retiredAt: null, exerciseTemplate: { versionStatus: 'PUBLISHED' } },
    select: { config: true },
  });
  if (!def) throw DomainErrors.validation('exerciseTemplateId', 'exercise_analysis_not_supported');
  const cfg = def.config as { supportedSides?: string[]; supportedCaptureViews?: Record<string, string[]> };
  if (!cfg.supportedSides?.includes(side)) throw DomainErrors.validation('analyzedBodySide', 'side_not_supported');
  if (!cfg.supportedCaptureViews?.[side]?.includes(captureView)) throw DomainErrors.validation('captureView', `capture_view_not_supported_for_exercise:${(cfg.supportedCaptureViews?.[side] ?? []).join('|')}`);
}

interface QualitySummary {
  detectedFrameCount: number;
  flags: Partial<Record<PoseQualityFlag, number>>;
}

function mergeQuality(prev: QualitySummary | null, add: ReturnType<typeof summarizeQuality>): QualitySummary {
  const flags: Partial<Record<PoseQualityFlag, number>> = { ...prev?.flags };
  for (const [k, v] of Object.entries(add.flags) as Array<[PoseQualityFlag, number]>) flags[k] = (flags[k] ?? 0) + v;
  return { detectedFrameCount: (prev?.detectedFrameCount ?? 0) + add.detected, flags };
}

/**
 * 배치 샘플링 주기(Hz, DB CHECK: 유한값 > 0).
 * 프레임 2개 이상: 실제 간격으로 계산(0.01 Hz 미만으로 반올림되지 않게 하한). 프레임 1개(추론이 느려 시간 간격으로 확정된 배치):
 * 간격을 잴 수 없으므로 세션에 설정된 목표 기록 FPS(명목값)를 기록한다.
 */
export function sampleRate(b: LandmarkBatchRequest, nominal: number): number {
  const span = b.lastTimestampMs - b.firstTimestampMs;
  if (b.frameCount > 1 && span > 0) return Math.max(0.01, Math.round(((b.frameCount - 1) * 1000 * 100) / span) / 100);
  return nominal;
}

function nominalFps(snapshot: unknown): number {
  const v = (snapshot as { recordingFps?: unknown } | null)?.recordingFps;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 10;
}
