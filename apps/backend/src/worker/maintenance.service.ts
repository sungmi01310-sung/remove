import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AgentJobHandler } from '../agent/agent-job.handler.js';
import { KnowledgeJobHandler } from '../knowledge/knowledge-job.handler.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { ReportJobHandler } from '../reports/report-job.handler.js';
import { OUTBOX_EVENT_AI_JOB_REQUEUED, type AnalysisQueuePayload } from '../queue/queue.constants.js';
import { StorageService } from '../storage/storage.service.js';

/** 임대 만료 후 BullMQ 자체 stalled 복구가 먼저 동작하도록 두는 여유 시간 */
const LEASE_GRACE_MS = 60_000;
const BATCH = 50;

/**
 * Worker 정기 작업.
 * 1) 복구: RUNNING인데 임대가 (여유 시간 포함) 만료된 작업, 오래 처리되지 않은 QUEUED/RETRYING 작업을
 *    재발행(Outbox) 또는 최종 실패로 정리한다. CANCEL_REQUESTED + 임대 만료는 CANCELLED로 마무리한다.
 * 2) 저장소 정리: 만료된 업로드(PENDING_UPLOAD)의 staging 객체 삭제 → REJECTED(UPLOAD_EXPIRED),
 *    DELETE_PENDING 파일의 객체 삭제 → DELETED.
 */
@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger('Maintenance');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly metrics: MetricsService,
    private readonly storage: StorageService,
    @Optional() @Inject(KnowledgeJobHandler) private readonly knowledge: KnowledgeJobHandler | null = null,
    @Optional() @Inject(AgentJobHandler) private readonly agent: AgentJobHandler | null = null,
    @Optional() @Inject(ReportJobHandler) private readonly reports: ReportJobHandler | null = null,
  ) {}

  /** STEP 19: 멈춘 PDF 만들기와 파일까지 지워진 리포트 삭제를 마무리한다 */
  async maintainReports(): Promise<void> {
    await this.reports?.reconcile();
  }

  /** STEP 17: 작업 없이 남은 실행 정리, 검토 기한 만료, 보관 기간이 지난 대화·Checkpoint 삭제 */
  async maintainAgent(): Promise<void> {
    await this.agent?.reconcile();
    await this.agent?.purge();
  }

  /** STEP 16: 중단된 문서 처리 정리, 만료된 질문·답변 삭제, 원본 파일이 지워진 버전 마무리 */
  async maintainKnowledge(): Promise<void> {
    await this.knowledge?.reconcile();
    await this.knowledge?.purge();
  }

  async recoverStaleJobs(): Promise<{ requeued: number; failed: number; cancelled: number }> {
    const now = Date.now();
    const leaseCutoff = new Date(now - LEASE_GRACE_MS);
    const queueCutoff = new Date(now - this.config.aiJobRequeueAfterMs);
    let requeued = 0;
    let failed = 0;
    let cancelled = 0;

    // 취소 요청 후 Worker가 사라진 작업
    const cancelledRes = await this.prisma.aIJob.updateMany({
      where: { status: 'CANCEL_REQUESTED', OR: [{ leaseExpiresAt: { lt: leaseCutoff } }, { leaseExpiresAt: null }] },
      data: { status: 'CANCELLED', cancelledAt: new Date(), finishedAt: new Date(), leaseExpiresAt: null },
    });
    cancelled += cancelledRes.count;

    const candidates = await this.prisma.aIJob.findMany({
      where: {
        OR: [
          { status: 'RUNNING', leaseExpiresAt: { lt: leaseCutoff } },
          { status: 'QUEUED', queuedAt: { lt: queueCutoff } },
          { status: 'RETRYING', updatedAt: { lt: queueCutoff } },
        ],
      },
      take: BATCH,
      select: { id: true, organizationId: true, status: true, attempts: true, maxAttempts: true, currentAttemptId: true, updatedAt: true, requestId: true },
    });

    for (const job of candidates) {
      await this.prisma.$transaction(async (tx) => {
        const now2 = new Date();
        if (job.status === 'RUNNING') {
          const moved = await tx.aIJob.updateMany({
            where: { id: job.id, status: 'RUNNING', currentAttemptId: job.currentAttemptId, leaseExpiresAt: { lt: leaseCutoff } },
            data: job.attempts < job.maxAttempts
              ? { status: 'RETRYING', leaseExpiresAt: null, errorCode: 'WORKER_LEASE_EXPIRED' }
              : { status: 'FAILED', leaseExpiresAt: null, finishedAt: now2, errorCode: 'WORKER_LEASE_EXPIRED', errorMessage: '작업 처리 중 Worker 응답이 끊겼습니다.' },
          });
          if (moved.count === 0) return;
          if (job.currentAttemptId) {
            await tx.aIExecution.updateMany({ where: { id: job.currentAttemptId, status: 'RUNNING' }, data: { status: 'FAILED', errorCode: 'WORKER_LOST', retryable: true, finishedAt: now2 } });
          }
          if (job.attempts >= job.maxAttempts) {
            failed += 1;
            this.metrics.staleRecovered.inc({ action: 'failed' });
            return;
          }
        } else {
          // QUEUED/RETRYING 장기 정체: 조건부로 updatedAt을 갱신해 중복 재발행을 막는다
          const touched = await tx.aIJob.updateMany({ where: { id: job.id, status: job.status, updatedAt: job.updatedAt }, data: { errorCode: 'REQUEUED_AFTER_STALL' } });
          if (touched.count === 0) return;
        }
        const payload: AnalysisQueuePayload = { aiJobId: job.id, organizationId: job.organizationId, requestId: job.requestId, schemaVersion: '1.0' };
        await tx.outboxEvent.create({
          data: { organizationId: job.organizationId, aggregateType: 'AIJob', aggregateId: job.id, eventType: OUTBOX_EVENT_AI_JOB_REQUEUED, payload: payload as unknown as Prisma.InputJsonValue },
        });
        requeued += 1;
        this.metrics.staleRecovered.inc({ action: 'requeued' });
      });
    }
    if (requeued + failed + cancelled > 0) this.logger.warn({ message: 'stale_jobs_recovered', requeued, failed, cancelled });
    return { requeued, failed, cancelled };
  }

  /**
   * STEP 08: 임대(expiresAt)가 지난 좌표 기록 세션을 FAILED(EXPIRED)로 종료한다(브라우저 종료·네트워크 단절).
   * 이미 저장된 Chunk는 남겨 둔다(부분 기록 — 완료되지 않았음을 상태로 구분).
   */
  async expirePoseSessions(): Promise<{ expired: number }> {
    const res = await this.prisma.motionSession.updateMany({
      where: { sessionKind: 'POSE_CAPTURE', status: { in: ['CREATED', 'IN_PROGRESS'] }, expiresAt: { lt: new Date() } },
      data: { status: 'FAILED', failureReason: 'EXPIRED', endedAt: new Date(), expiresAt: null },
    });
    if (res.count > 0) this.logger.log(`pose sessions expired: ${res.count}`);
    return { expired: res.count };
  }

  /**
   * STEP 14 상담 원본 음성 정리: 보관 만료(audioRetentionUntil, 데모 정책) 또는 삭제 요청·동의(AUDIO_STORAGE) 철회된 녹음의 음성 객체 삭제.
   * 전사 텍스트는 별도 보관 정책(CONSULTATION_TRANSCRIPT_STORAGE·명시적 삭제 요청)으로 다룬다. 진행 중 전사가 있으면 다음 주기로 미룬다.
   */
  async purgeConsultationAudio(): Promise<{ purged: number }> {
    if (!this.storage.configured) return { purged: 0 };
    const now = new Date();
    const rows = await this.prisma.consultationRecording.findMany({
      where: { audioDeletedAt: null, fileId: { not: null }, OR: [{ audioRetentionUntil: { lt: now } }, { deletionRequestedAt: { not: null } }] },
      take: BATCH,
      select: { id: true, organizationId: true, status: true, file: { select: { id: true, storageKey: true, stagingKey: true, status: true } } },
    });
    let purged = 0;
    for (const r of rows) {
      const running = await this.prisma.aIJob.count({ where: { organizationId: r.organizationId, jobType: 'TRANSCRIPTION', status: { in: ['RUNNING', 'CANCEL_REQUESTED'] }, inputPayload: { path: ['recordingId'], equals: r.id } } });
      if (running > 0) continue;
      try {
        if (r.file && r.file.status !== 'DELETED') {
          await this.storage.delete(r.file.storageKey);
          if (r.file.stagingKey) await this.storage.delete(r.file.stagingKey).catch(() => undefined);
          await this.prisma.mediaAsset.update({ where: { id: r.file.id }, data: { status: 'DELETED', deletedAt: now } });
        }
        await this.prisma.consultationRecording.update({ where: { id: r.id }, data: { audioDeletedAt: now } });
        purged += 1;
      } catch {
        this.logger.warn({ message: 'consultation_audio_purge_deferred', recordingId: r.id });
      }
    }
    if (purged) this.logger.log(`consultation audio purged: ${purged}`);
    return { purged };
  }

  async cleanupStorage(): Promise<{ expired: number; deleted: number }> {
    if (!this.storage.configured) return { expired: 0, deleted: 0 };
    let expired = 0;
    let deleted = 0;
    const stale = await this.prisma.mediaAsset.findMany({
      where: { status: 'PENDING_UPLOAD', uploadExpiresAt: { lt: new Date() } },
      take: BATCH,
      select: { id: true, stagingKey: true },
    });
    for (const f of stale) {
      try {
        if (f.stagingKey) await this.storage.delete(f.stagingKey);
        const r = await this.prisma.mediaAsset.updateMany({ where: { id: f.id, status: 'PENDING_UPLOAD' }, data: { status: 'REJECTED', rejectionReason: 'UPLOAD_EXPIRED', stagingKey: null } });
        expired += r.count;
      } catch {
        this.logger.warn({ message: 'storage_cleanup_deferred', fileId: f.id, phase: 'expired_upload' });
      }
    }
    const toDelete = await this.prisma.mediaAsset.findMany({ where: { status: 'DELETE_PENDING' }, take: BATCH, select: { id: true, storageKey: true, stagingKey: true } });
    for (const f of toDelete) {
      try {
        await this.storage.delete(f.storageKey);
        if (f.stagingKey) await this.storage.delete(f.stagingKey);
        const r = await this.prisma.mediaAsset.updateMany({ where: { id: f.id, status: 'DELETE_PENDING' }, data: { status: 'DELETED', deletedAt: new Date(), stagingKey: null } });
        deleted += r.count;
      } catch {
        this.logger.warn({ message: 'storage_cleanup_deferred', fileId: f.id, phase: 'delete' });
      }
    }
    return { expired, deleted };
  }
}
