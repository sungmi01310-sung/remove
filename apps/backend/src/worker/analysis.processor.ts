import { Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { POSTURE_ALGORITHM_VERSION, type AnalysisExecuteRequest, type AnalysisExecuteResponse, type ConsentType, type FacingDirection, type PoseInferenceSource, type PoseModelVariant, type PostureCaptureView } from '@remove/shared-types';
import { logAnalysisEvent } from '../common/logging/analysis-events.js';
import { AppConfigService } from '../config/app-config.service.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AIJob } from '../generated/prisma/client.js';
import { validateExecuteResponse } from '../integrations/ai/analysis-response.validator.js';
import { AiIntegrationService } from '../integrations/ai/ai-integration.service.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import { MetricsService } from '../metrics/metrics.service.js';
import type { AnalysisQueuePayload } from '../queue/queue.constants.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OPERATION = 'analysis.execute';
const POLL_MS = 500;
const PENDING_WAIT_MS = 3000;

export type ProcessOutcome = 'succeeded' | 'cancelled' | 'skipped_terminal' | 'duplicate_skipped' | 'late_discarded' | 'missing';

/** 재시도 가능한 실패 — BullMQ가 백오프 후 다시 실행한다(시도 횟수가 남아 있으면) */
export class RetryableJobError extends Error {
  constructor(readonly code: string) {
    super(`retryable:${code}`);
    this.name = 'RetryableJobError';
  }
}

/** 사용자에게 노출 가능한 일반 메시지(원문 오류·스택·내부 주소 없음) */
const ERROR_MESSAGES: Record<string, string> = {
  AI_SERVER_TIMEOUT: 'AI 서버 응답 시간이 초과되었습니다.',
  AI_SERVER_UNREACHABLE: 'AI 서버에 연결할 수 없습니다.',
  AI_SERVER_ERROR: 'AI 서버에서 오류가 발생했습니다.',
  AI_AUTH_FAILED: 'AI 서버 내부 인증에 실패했습니다.',
  AI_OUTPUT_INVALID: 'AI 서버 응답이 계약과 일치하지 않습니다.',
  REQUESTER_NOT_AUTHORIZED: '요청자의 권한이 더 이상 유효하지 않습니다.',
  CARE_ASSIGNMENT_ENDED: '담당 관계가 종료되어 분석을 실행하지 않았습니다.',
  PATIENT_NOT_AVAILABLE: '환자 상태가 변경되어 분석을 실행하지 않았습니다.',
  CONSENT_REVOKED: '필요한 동의가 철회되었습니다.',
  INPUT_FILE_UNAVAILABLE: '입력 파일을 사용할 수 없습니다.',
  MAX_ATTEMPTS_EXCEEDED: '최대 재시도 횟수를 초과했습니다.',
  WORKER_ERROR: '작업 처리 중 오류가 발생했습니다.',
};
const messageFor = (code: string) => ERROR_MESSAGES[code] ?? '분석 작업이 실패했습니다.';

const REQUIRED_CONSENTS: Partial<Record<string, ConsentType[]>> = {
  POSTURE_ANALYSIS: ['CAMERA', 'AI_PROCESSING'],
  MOTION_ANALYSIS: ['CAMERA', 'AI_PROCESSING'],
  GAIT_ANALYSIS: ['CAMERA', 'AI_PROCESSING'],
  TRANSCRIPTION: ['AUDIO_RECORDING', 'AI_PROCESSING'],
  NOTE_GENERATION: ['AUDIO_RECORDING', 'AI_PROCESSING'],
};

/** STEP 09: 저장된 좌표(motion session)로 분석하는 자세 작업은 좌표 저장 동의도 필요 */
const requiredConsents = (row: Pick<AIJob, 'jobType' | 'motionSessionId'>): ConsentType[] => [
  ...(REQUIRED_CONSENTS[row.jobType] ?? ['AI_PROCESSING']),
  ...(row.jobType === 'POSTURE_ANALYSIS' && row.motionSessionId ? (['LANDMARK_DATA_STORAGE'] as ConsentType[]) : []),
];

interface Classified {
  code: string;
  retryable: boolean;
}

/** AI 서버 호출 오류 → (오류 코드, 재시도 여부) */
export function classifyAiError(error: unknown): Classified {
  if (error instanceof AiServerError) {
    if (error.reason === 'TIMEOUT') return { code: 'AI_SERVER_TIMEOUT', retryable: true };
    if (error.reason === 'CONNECTION_FAILED') {
      return error.code === 'INTERNAL_TOKEN_NOT_CONFIGURED' ? { code: 'AI_AUTH_FAILED', retryable: false } : { code: 'AI_SERVER_UNREACHABLE', retryable: true };
    }
    if (error.reason === 'INVALID_OUTPUT') return { code: 'AI_OUTPUT_INVALID', retryable: false };
    if (error.httpStatus === 401 || error.httpStatus === 403) return { code: 'AI_AUTH_FAILED', retryable: false };
    const code = error.code ?? 'AI_SERVER_ERROR';
    const retryable = error.retryable ?? (error.httpStatus !== undefined && (error.httpStatus >= 500 || error.httpStatus === 429));
    return { code, retryable };
  }
  return { code: 'WORKER_ERROR', retryable: true };
}

/**
 * BullMQ 작업 처리기 (Worker 프로세스).
 *
 * 정합성 규칙
 * - Fencing: 실행 시도마다 AIExecution 행을 만들고 ai_jobs.current_attempt_id로 지정한다. 상태 변경·결과 저장은
 *   현재 시도 ID가 일치할 때만 반영한다 → 늦게 끝난 이전 시도(타임아웃·중복 전달)의 결과는 버린다.
 * - 결과는 작업당 하나(analysis_results 고유 제약)이며 저장 후 변경할 수 없다(DB 트리거).
 * - 실행 직전에 요청자 Membership·환자 동의를 다시 확인한다(대기 중 권한 변경 반영).
 * - 실행 중 CANCEL_REQUESTED를 감지하면 진행 중 HTTP 요청을 중단하고 CANCELLED로 전환한다.
 * - 임대(lease)를 주기적으로 갱신한다. Worker가 죽으면 다음 전달 또는 복구 배치가 이어받는다.
 * - Queue 데이터는 식별자만 담고, 입력은 DB에서 다시 읽는다. 사용자 JWT는 AI 서버로 전달하지 않는다.
 */
@Injectable()
export class AnalysisProcessor {
  private readonly logger = new Logger('AnalysisProcessor');

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiIntegrationService,
    private readonly consents: ConsentPolicy,
    private readonly config: AppConfigService,
    private readonly metrics: MetricsService,
  ) {}

  async process(data: AnalysisQueuePayload): Promise<ProcessOutcome> {
    if (!data || !UUID.test(String(data.aiJobId)) || !UUID.test(String(data.organizationId))) {
      throw new UnrecoverableError('invalid queue payload');
    }
    const row = await this.waitUntilPublished(data);
    if (!row) return 'missing';

    switch (row.status) {
      case 'SUCCEEDED':
      case 'FAILED':
      case 'CANCELLED':
        return 'skipped_terminal';
      case 'CANCEL_REQUESTED':
        await this.finalizeCancel(row.id, row.currentAttemptId, null);
        return 'cancelled';
      case 'PENDING':
        throw new RetryableJobError('NOT_PUBLISHED');
      case 'RUNNING':
        if (row.leaseExpiresAt && row.leaseExpiresAt.getTime() > Date.now()) {
          logAnalysisEvent(this.logger, 'warn', 'ANALYSIS_DUPLICATE_SKIPPED', { jobId: row.id, requestId: row.requestId, analysisType: row.jobType });
          return 'duplicate_skipped';
        }
        break; // 임대 만료: 이전 시도가 중단된 것으로 보고 이어받는다
      default:
        break;
    }

    if (row.attempts >= row.maxAttempts) {
      await this.failJob(row.id, row.currentAttemptId, 'MAX_ATTEMPTS_EXCEEDED');
      this.metrics.recordOutcome(row.jobType, 'failed');
      throw new UnrecoverableError('MAX_ATTEMPTS_EXCEEDED');
    }

    const attempt = await this.claim(row);
    if (!attempt) return 'duplicate_skipped';
    this.metrics.aiJobQueueWait.observe({ job_type: row.jobType }, (Date.now() - row.createdAt.getTime()) / 1000);
    logAnalysisEvent(this.logger, 'log', 'ANALYSIS_STARTED', { requestId: row.requestId, jobId: row.id, attemptId: attempt.id, attempt: attempt.attemptNumber, analysisType: row.jobType, status: 'RUNNING' });

    const started = performance.now();
    const outcomeTimer = (outcome: string) => this.metrics.aiJobDuration.observe({ job_type: row.jobType, outcome }, (performance.now() - started) / 1000);
    const latency = () => Math.round(performance.now() - started);

    // 실행 직전 재검증
    const precheck = await this.precheck(row);
    if (precheck) {
      await this.finishAttempt(row, attempt.id, { code: precheck, retryable: false }, latency());
      outcomeTimer('failed');
      throw new UnrecoverableError(precheck);
    }

    let request: AnalysisExecuteRequest;
    try {
      request = await this.buildRequest(row, attempt.id, attempt.attemptNumber);
    } catch {
      await this.finishAttempt(row, attempt.id, { code: 'INPUT_FILE_UNAVAILABLE', retryable: false }, latency());
      outcomeTimer('failed');
      throw new UnrecoverableError('INPUT_FILE_UNAVAILABLE');
    }

    const controller = new AbortController();
    const stopWatch = this.watch(row.id, attempt.id, controller);
    try {
      const raw = await this.ai.executeAnalysis(request, row.requestId ?? row.id, controller.signal);
      const checked = validateExecuteResponse(raw, { jobId: row.id, attemptId: attempt.id, analysisType: row.jobType, postureRequired: row.jobType === 'POSTURE_ANALYSIS' && Boolean(row.motionSessionId) });
      if (!checked.ok) {
        this.logger.warn({ message: 'ai_output_invalid', event: 'ANALYSIS_FAILED', jobId: row.id, attemptId: attempt.id, reason: checked.reason });
        throw new AiServerError('INVALID_OUTPUT');
      }
      stopWatch();
      const saved = await this.saveResult(row, attempt.id, checked.value, latency());
      if (saved === 'consent_revoked' || saved === 'input_mismatch') {
        // 저장 직전 재검증 실패: 결과를 저장하지 않고 작업을 실패로 종료(트랜잭션 안에서 기록됨)
        outcomeTimer('failed');
        this.metrics.recordOutcome(row.jobType, 'failed');
        logAnalysisEvent(this.logger, 'warn', 'ANALYSIS_FAILED', { requestId: row.requestId, jobId: row.id, attemptId: attempt.id, analysisType: row.jobType, status: 'FAILED', errorCode: saved.toUpperCase() });
        throw new UnrecoverableError(saved.toUpperCase());
      }
      outcomeTimer(saved);
      this.metrics.recordOutcome(row.jobType, saved);
      logAnalysisEvent(this.logger, saved === 'succeeded' ? 'log' : 'warn', saved === 'succeeded' ? 'ANALYSIS_COMPLETED' : saved === 'cancelled' ? 'ANALYSIS_CANCELLED' : 'ANALYSIS_LATE_RESULT_DISCARDED', {
        requestId: row.requestId,
        jobId: row.id,
        attemptId: attempt.id,
        attempt: attempt.attemptNumber,
        analysisType: row.jobType,
        status: saved.toUpperCase(),
        durationMs: latency(),
      });
      return saved;
    } catch (error) {
      stopWatch();
      if (error instanceof AiServerError && error.reason === 'CANCELLED') {
        await this.finalizeCancel(row.id, attempt.id, latency());
        outcomeTimer('cancelled');
        this.metrics.recordOutcome(row.jobType, 'cancelled');
        logAnalysisEvent(this.logger, 'log', 'ANALYSIS_CANCELLED', { requestId: row.requestId, jobId: row.id, attemptId: attempt.id, analysisType: row.jobType, status: 'CANCELLED', durationMs: latency() });
        return 'cancelled';
      }
      if (error instanceof UnrecoverableError || error instanceof RetryableJobError) throw error;
      const classified = classifyAiError(error);
      const result = await this.finishAttempt(row, attempt.id, classified, latency());
      outcomeTimer(result);
      this.metrics.recordOutcome(row.jobType, result);
      if (classified.code === 'AI_SERVER_UNREACHABLE' || classified.code === 'AI_SERVER_TIMEOUT') {
        logAnalysisEvent(this.logger, 'warn', 'AI_SERVER_UNAVAILABLE', { requestId: row.requestId, jobId: row.id, attemptId: attempt.id, errorCode: classified.code });
      }
      logAnalysisEvent(this.logger, result === 'retry' ? 'warn' : 'error', result === 'retry' ? 'ANALYSIS_RETRY_SCHEDULED' : result === 'cancelled' ? 'ANALYSIS_CANCELLED' : 'ANALYSIS_FAILED', {
        requestId: row.requestId,
        jobId: row.id,
        attemptId: attempt.id,
        attempt: attempt.attemptNumber,
        analysisType: row.jobType,
        status: result.toUpperCase(),
        errorCode: classified.code,
        durationMs: latency(),
      });
      if (result === 'retry') throw new RetryableJobError(classified.code);
      if (result === 'cancelled') return 'cancelled';
      if (result === 'late_discarded') return 'late_discarded';
      throw new UnrecoverableError(classified.code);
    }
  }

  /** 발행 트랜잭션이 커밋되기 전에 작업이 전달될 수 있으므로 PENDING이면 잠시 기다린다 */
  private async waitUntilPublished(data: AnalysisQueuePayload): Promise<AIJob | null> {
    const deadline = Date.now() + PENDING_WAIT_MS;
    for (;;) {
      const row = await this.prisma.aIJob.findFirst({ where: { id: data.aiJobId, organizationId: data.organizationId } });
      if (!row || row.status !== 'PENDING' || Date.now() > deadline) return row;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** 새 실행 시도를 만들고 작업을 RUNNING으로 전환한다. 다른 Worker가 먼저 가져갔으면 null */
  private async claim(row: AIJob): Promise<{ id: string; attemptNumber: number } | null> {
    const now = new Date();
    const attemptNumber = row.attempts + 1;
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (row.status === 'RUNNING') {
          // 임대 만료된 이전 시도 정리: RUNNING → RETRYING (이후 RUNNING)
          const took = await tx.aIJob.updateMany({
            where: { id: row.id, status: 'RUNNING', currentAttemptId: row.currentAttemptId, leaseExpiresAt: { lt: now } },
            data: { status: 'RETRYING', leaseExpiresAt: null },
          });
          if (took.count === 0) throw new ClaimLost();
          if (row.currentAttemptId) {
            await tx.aIExecution.updateMany({
              where: { id: row.currentAttemptId, status: 'RUNNING' },
              data: { status: 'FAILED', errorCode: 'WORKER_LOST', retryable: true, finishedAt: now },
            });
          }
        }
        const exec = await tx.aIExecution.create({
          data: { organizationId: row.organizationId, aiJobId: row.id, operation: OPERATION, attemptNumber, status: 'RUNNING', startedAt: now },
          select: { id: true },
        });
        const claimed = await tx.aIJob.updateMany({
          where: { id: row.id, status: { in: ['QUEUED', 'RETRYING'] }, attempts: row.attempts },
          data: {
            status: 'RUNNING',
            attempts: attemptNumber,
            currentAttemptId: exec.id,
            startedAt: row.startedAt ?? now,
            leaseExpiresAt: new Date(now.getTime() + this.config.aiJobLeaseMs),
            progress: 10,
            errorCode: null,
            errorMessage: null,
          },
        });
        if (claimed.count === 0) throw new ClaimLost();
        return { id: exec.id, attemptNumber };
      });
    } catch (error) {
      if (error instanceof ClaimLost) return null;
      // 같은 시도 번호를 다른 Worker가 먼저 만든 경우(고유 제약)
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
      throw error;
    }
  }

  /**
   * 실행 직전 재검증(대기 중 변경 반영): 기관·요청자 Membership·사용자 활성 상태, 환자 작업이면
   * 환자 활성 상태와 요청자-환자 관계(담당 치료사의 활성 담당 관계 또는 환자 본인), 필요한 동의.
   */
  private async precheck(row: AIJob): Promise<string | null> {
    if (!row.requestedByMembershipId) return 'REQUESTER_NOT_AUTHORIZED';
    const m = await this.prisma.membership.findFirst({
      where: {
        id: row.requestedByMembershipId,
        organizationId: row.organizationId,
        status: 'ACTIVE',
        user: { status: 'ACTIVE', deletedAt: null },
      },
      select: { role: true, therapist: { select: { id: true } } },
    });
    if (!m) return 'REQUESTER_NOT_AUTHORIZED';
    if ((row.jobType === 'PIPELINE_CHECK' || row.jobType === 'POSE_ESTIMATION') && m.role !== 'ADMIN' && m.role !== 'THERAPIST') return 'REQUESTER_NOT_AUTHORIZED';
    if (row.patientId) {
      const patient = await this.prisma.patient.findFirst({
        where: { id: row.patientId, organizationId: row.organizationId, deletedAt: null, status: { in: ['ACTIVE', 'ON_HOLD'] } },
        select: { membershipId: true },
      });
      if (!patient) return 'PATIENT_NOT_AVAILABLE';
      if (m.role === 'THERAPIST') {
        const assignment = m.therapist
          ? await this.prisma.careAssignment.findFirst({
              where: { organizationId: row.organizationId, patientId: row.patientId, therapistId: m.therapist.id, status: 'ACTIVE' },
              select: { id: true },
            })
          : null;
        if (!assignment) return 'CARE_ASSIGNMENT_ENDED';
      } else if (m.role === 'PATIENT') {
        if (patient.membershipId !== row.requestedByMembershipId) return 'REQUESTER_NOT_AUTHORIZED';
      } else {
        return 'REQUESTER_NOT_AUTHORIZED';
      }
      try {
        await this.consents.assertActive(row.organizationId, row.patientId, requiredConsents(row));
      } catch {
        return 'CONSENT_REVOKED';
      }
    }
    if (row.jobType === 'POSTURE_ANALYSIS' && row.motionSessionId) {
      // 대기 중 세션 취소·좌표 삭제 확인
      const s = await this.prisma.motionSession.findFirst({
        where: { id: row.motionSessionId, organizationId: row.organizationId, patientId: row.patientId ?? undefined, status: 'COMPLETED', sessionKind: 'POSE_CAPTURE' },
        select: { _count: { select: { seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } } } } } },
      });
      if (!s || s._count.seriesArtifacts === 0) return 'POSTURE_INPUT_UNAVAILABLE';
    }
    return null;
  }

  private async buildRequest(row: AIJob, attemptId: string, attemptNumber: number): Promise<AnalysisExecuteRequest> {
    const input = (row.inputPayload ?? {}) as { points?: number[][]; simulation?: { mode: 'NONE' | 'DELAY' | 'TRANSIENT_ERROR' | 'PERMANENT_ERROR'; delayMs?: number } };
    const req: AnalysisExecuteRequest = {
      schemaVersion: '1.0',
      requestId: row.requestId && /^[A-Za-z0-9._:-]{8,128}$/.test(row.requestId) ? row.requestId : null,
      jobId: row.id,
      attemptId,
      attemptNumber,
      organizationId: row.organizationId,
      analysisType: row.jobType,
    };
    if (row.jobType === 'PIPELINE_CHECK' && input.points?.length) req.input = { points: input.points };
    if (input.simulation && !this.config.isProduction) req.options = { simulation: input.simulation.mode, delayMs: input.simulation.delayMs ?? 0 };
    if (row.jobType === 'POSTURE_ANALYSIS' && row.motionSessionId) req.postureInput = await this.buildPostureInput(row);
    if (row.inputFileId) {
      const file = await this.prisma.mediaAsset.findFirst({ where: { id: row.inputFileId, organizationId: row.organizationId, status: 'READY' } });
      if (!file || !file.checksum) throw new Error('input file unavailable');
      req.inputFile = { bucket: file.bucket, key: file.storageKey, sizeBytes: Number(file.sizeBytes), sha256: file.checksum, mimeType: file.mimeType };
    }
    return req;
  }

  /** STEP 09: 저장된 좌표 chunk 참조(키·크기·SHA-256)와 촬영 메타데이터. 좌표 내용은 AI 서버가 저장소에서 직접 읽고 검증한다. */
  private async buildPostureInput(row: AIJob): Promise<NonNullable<AnalysisExecuteRequest['postureInput']>> {
    const s = await this.prisma.motionSession.findFirstOrThrow({
      where: { id: row.motionSessionId!, organizationId: row.organizationId },
      select: {
        id: true, captureView: true, facingDirection: true, captureProtocolVersion: true, cameraMirrored: true, inferenceSource: true, coordinateSchemaVersion: true,
        modelName: true, modelVariant: true, modelFileVersion: true, modelChecksum: true, sdkVersion: true,
        seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } }, orderBy: { sequenceNumber: 'asc' }, select: { storageKey: true, byteSize: true, checksum: true, sequenceNumber: true } },
      },
    });
    if (!s.seriesArtifacts.length || s.seriesArtifacts.some((a) => !a.checksum || !a.byteSize || !a.sequenceNumber)) throw new Error('posture input unavailable');
    return {
      motionSessionId: s.id,
      captureView: (s.captureView ?? 'UNKNOWN') as PostureCaptureView,
      facingDirection: (s.facingDirection ?? 'UNKNOWN') as FacingDirection,
      cameraMirrored: s.cameraMirrored,
      captureProtocolVersion: s.captureProtocolVersion ?? '1.0',
      algorithmVersion: row.configVersion ?? POSTURE_ALGORITHM_VERSION,
      landmarkSource: (s.inferenceSource ?? 'CLIENT_MODEL') as PoseInferenceSource,
      coordinateSchemaVersion: s.coordinateSchemaVersion ?? '1.0',
      poseModel: { name: s.modelName!, variant: s.modelVariant as PoseModelVariant, version: s.modelFileVersion!, checksum: s.modelChecksum!, sdkVersion: s.sdkVersion! },
      chunks: s.seriesArtifacts.map((a) => ({ bucket: this.config.storageBucket, key: a.storageKey, sizeBytes: a.byteSize!, sha256: a.checksum!, sequenceNumber: a.sequenceNumber! })),
    };
  }

  /** 실행 중 감시: 취소 요청 감지(→ HTTP 중단) + 임대 갱신 */
  private watch(jobId: string, attemptId: string, controller: AbortController): () => void {
    let stopped = false;
    let lastRenew = Date.now();
    const renewEvery = Math.max(1000, Math.floor(this.config.aiJobLeaseMs / 3));
    const timer = setInterval(() => {
      void (async () => {
        if (stopped) return;
        try {
          const cur = await this.prisma.aIJob.findUnique({ where: { id: jobId }, select: { status: true, currentAttemptId: true } });
          if (!cur || cur.currentAttemptId !== attemptId || cur.status === 'CANCEL_REQUESTED' || cur.status === 'CANCELLED') {
            controller.abort();
            return;
          }
          if (Date.now() - lastRenew >= renewEvery) {
            await this.prisma.aIJob.updateMany({
              where: { id: jobId, currentAttemptId: attemptId, status: 'RUNNING' },
              data: { leaseExpiresAt: new Date(Date.now() + this.config.aiJobLeaseMs) },
            });
            lastRenew = Date.now();
          }
        } catch {
          // DB 일시 오류: 다음 주기에 다시 확인
        }
      })();
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }

  private async saveResult(
    row: AIJob,
    attemptId: string,
    res: Awaited<ReturnType<AiIntegrationService['executeAnalysis']>>,
    latencyMs: number,
  ): Promise<'succeeded' | 'cancelled' | 'late_discarded' | 'consent_revoked' | 'input_mismatch'> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ status: string; current_attempt_id: string | null }[]>`
          SELECT status::text AS status, current_attempt_id FROM ai_jobs WHERE id = ${row.id}::uuid FOR UPDATE`;
        const now = new Date();
        if (!locked || locked.current_attempt_id !== attemptId) {
          await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: 'STALE_ATTEMPT', retryable: false, finishedAt: now, latencyMs } });
          return 'late_discarded';
        }
        if (locked.status === 'CANCEL_REQUESTED') {
          await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'CANCELLED', finishedAt: now, latencyMs } });
          await tx.aIJob.update({ where: { id: row.id }, data: { status: 'CANCELLED', cancelledAt: now, finishedAt: now, leaseExpiresAt: null } });
          return 'cancelled';
        }
        if (locked.status !== 'RUNNING') {
          await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: 'STALE_ATTEMPT', retryable: false, finishedAt: now, latencyMs } });
          return 'late_discarded';
        }
        const common = {
          organizationId: row.organizationId,
          aiJobId: row.id,
          executionId: attemptId,
          schemaVersion: res.schemaVersion ?? '1.0',
          engineName: res.engine.name,
          engineVersion: res.engine.version,
          metrics: res.metrics as unknown as Prisma.InputJsonValue,
          qualityFlags: res.qualityFlags,
          warnings: res.warnings,
          inferenceDurationMs: Math.round(res.execution.durationMs),
          totalProcessingDurationMs: latencyMs,
        };
        if (row.jobType === 'PIPELINE_CHECK') {
          // 개발용 진단 결과는 환자 분석 결과 테이블과 분리 저장한다
          await tx.pipelineCheckResult.create({ data: { ...common, device: res.engine.device } });
        } else if (row.jobType === 'POSE_ESTIMATION') {
          // STEP 08 서버 Pose 진단(허가된 테스트 이미지). 좌표는 서버 모델이 실제 계산한 값(validateExecuteResponse가 형식·모델 체크섬 검증)
          const pose = res.pose!;
          await tx.serverPoseResult.create({
            data: {
              organizationId: row.organizationId,
              aiJobId: row.id,
              executionId: attemptId,
              schemaVersion: res.schemaVersion ?? '1.0',
              modelName: pose.modelName,
              modelVariant: pose.modelVariant,
              modelFileVersion: pose.modelFileVersion,
              modelChecksum: pose.modelChecksum,
              sdkVersion: pose.sdkVersion,
              device: res.engine.device,
              frameWidth: pose.frameWidth,
              frameHeight: pose.frameHeight,
              detectedPoseCount: pose.detectedPoseCount,
              normalizedLandmarks: pose.normalized === null ? Prisma.DbNull : (pose.normalized as unknown as Prisma.InputJsonValue),
              worldLandmarks: pose.world === null ? Prisma.DbNull : (pose.world as unknown as Prisma.InputJsonValue),
              qualityFlags: pose.qualityFlags,
              inferenceDurationMs: Math.round(pose.inferenceDurationMs),
              totalProcessingDurationMs: latencyMs,
            },
          });
        } else if (row.jobType === 'POSTURE_ANALYSIS' && row.motionSessionId) {
          const guard = await this.postureSaveGuard(tx, row, res);
          if (guard) {
            await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: guard.toUpperCase(), retryable: false, finishedAt: now, latencyMs } });
            await tx.aIJob.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: now, leaseExpiresAt: null, errorCode: guard.toUpperCase() } });
            return guard;
          }
          const p = res.posture!;
          await tx.analysisResult.create({
            data: {
              ...common,
              // 대표값 요약(값이 있는 Metric만). 전체 결과(통계·품질·시계열·출처)는 details
              metrics: p.metrics.filter((m) => m.value !== null).map((m) => ({ code: m.code, value: m.value, unit: m.unit })) as unknown as Prisma.InputJsonValue,
              patientId: row.patientId!,
              analysisType: 'POSTURE_ANALYSIS',
              engineKind: res.engine.kind,
              modelName: null,
              modelVersion: null,
              motionSessionId: row.motionSessionId,
              algorithmVersion: p.algorithmVersion,
              metricDefinitionVersion: p.metricDefinitionVersion,
              qualityConfigVersion: p.qualityConfigVersion,
              captureProtocolVersion: p.captureProtocolVersion,
              captureView: p.captureView,
              qualityStatus: p.quality.status,
              inputManifestHash: p.inputManifestHash,
              configurationHash: p.configurationHash,
              details: p as unknown as Prisma.InputJsonValue,
            },
          });
        } else {
          if (!row.patientId) throw new Error('patient job without patient');
          await tx.analysisResult.create({
            data: {
              ...common,
              patientId: row.patientId,
              analysisType: row.jobType,
              engineKind: res.engine.kind,
              modelName: res.engine.modelName,
              modelVersion: res.engine.modelVersion,
            },
          });
        }
        await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'SUCCEEDED', finishedAt: now, latencyMs, retryable: null } });
        await tx.aIJob.update({ where: { id: row.id }, data: { status: 'SUCCEEDED', progress: 100, finishedAt: now, leaseExpiresAt: null, errorCode: null, errorMessage: null } });
        return 'succeeded';
      });
    } catch (error) {
      // 같은 작업의 결과가 이미 저장됨(중복 저장 방지 고유 제약)
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return 'late_discarded';
      throw error;
    }
  }

  /**
   * STEP 09 저장 직전 재검증(같은 트랜잭션):
   * - 동의 행을 FOR SHARE로 다시 읽는다(동시 철회가 먼저 커밋되면 조회에서 빠짐 → 저장하지 않음)
   * - 결과가 이 작업의 세션·원본 좌표 출처와 일치하는지(출처를 SERVER_MODEL로 바꾸는 응답 거부)
   */
  private async postureSaveGuard(tx: Prisma.TransactionClient, row: AIJob, res: AnalysisExecuteResponse): Promise<'consent_revoked' | 'input_mismatch' | null> {
    const types = requiredConsents(row);
    const rows = await tx.$queryRaw<Array<{ consent_type: string }>>`
      SELECT consent_type::text AS consent_type FROM consents
      WHERE organization_id = ${row.organizationId}::uuid AND patient_id = ${row.patientId}::uuid AND status = 'GRANTED'
      FOR SHARE`;
    const granted = new Set(rows.map((r) => r.consent_type));
    if (!types.every((t) => granted.has(t))) return 'consent_revoked';
    const session = await tx.motionSession.findFirst({ where: { id: row.motionSessionId!, organizationId: row.organizationId }, select: { inferenceSource: true, status: true } });
    const p = res.posture;
    if (!session || session.status !== 'COMPLETED' || !p || p.motionSessionId !== row.motionSessionId || p.provenance.landmarkSource !== session.inferenceSource) return 'input_mismatch';
    return null;
  }

  /** 시도 실패 처리: 재시도(RETRYING) 또는 최종 실패(FAILED). 현재 시도가 아니면 실행 기록만 남긴다. */
  private async finishAttempt(row: AIJob, attemptId: string, c: Classified, latencyMs: number): Promise<'retry' | 'failed' | 'cancelled' | 'late_discarded'> {
    return this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ status: string; current_attempt_id: string | null; attempts: number; max_attempts: number }[]>`
        SELECT status::text AS status, current_attempt_id, attempts, max_attempts FROM ai_jobs WHERE id = ${row.id}::uuid FOR UPDATE`;
      const now = new Date();
      await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: c.code.slice(0, 64), retryable: c.retryable, finishedAt: now, latencyMs } });
      if (!locked || locked.current_attempt_id !== attemptId) return 'late_discarded';
      if (locked.status === 'CANCEL_REQUESTED') {
        await tx.aIJob.update({ where: { id: row.id }, data: { status: 'CANCELLED', cancelledAt: now, finishedAt: now, leaseExpiresAt: null } });
        return 'cancelled';
      }
      if (locked.status !== 'RUNNING') return 'late_discarded';
      if (c.retryable && locked.attempts < locked.max_attempts) {
        await tx.aIJob.update({ where: { id: row.id }, data: { status: 'RETRYING', progress: 0, leaseExpiresAt: null, errorCode: c.code.slice(0, 64), errorMessage: messageFor(c.code) } });
        return 'retry';
      }
      await tx.aIJob.update({
        where: { id: row.id },
        data: { status: 'FAILED', finishedAt: now, leaseExpiresAt: null, errorCode: c.code.slice(0, 64), errorMessage: messageFor(c.code) },
      });
      return 'failed';
    });
  }

  private async failJob(jobId: string, attemptId: string | null, code: string): Promise<void> {
    await this.prisma.aIJob.updateMany({
      where: { id: jobId, status: { in: ['QUEUED', 'RETRYING', 'PENDING', 'RUNNING'] }, ...(attemptId ? { currentAttemptId: attemptId } : {}) },
      data: { status: 'FAILED', finishedAt: new Date(), leaseExpiresAt: null, errorCode: code, errorMessage: messageFor(code) },
    });
  }

  private async finalizeCancel(jobId: string, attemptId: string | null, latencyMs: number | null): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      if (attemptId) {
        await tx.aIExecution.updateMany({ where: { id: attemptId, status: 'RUNNING' }, data: { status: 'CANCELLED', finishedAt: now, latencyMs } });
      }
      await tx.aIJob.updateMany({ where: { id: jobId, status: 'CANCEL_REQUESTED' }, data: { status: 'CANCELLED', cancelledAt: now, finishedAt: now, leaseExpiresAt: null } });
    });
  }
}

class ClaimLost extends Error {}
