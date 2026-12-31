import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  EXERCISE_CAPTURE_PROTOCOL_VERSION,
  EXERCISE_MOTION_ALGORITHM_VERSION,
  type AnalyzedBodySide,
  type ExerciseCaptureView,
  type ExerciseMotionAnalysisInput,
  type ExerciseType,
  type ReferenceMotionSnapshot,
} from '@remove/shared-types';
import { GAIT_ALGORITHM_VERSION, NOTE_SECTION_OF, type GaitAnalysisInput, POSTURE_ALGORITHM_VERSION, type AnalysisExecuteRequest, type AnalysisExecuteResponse, type ConsentType, type FacingDirection, type PoseInferenceSource, type PoseModelVariant, type PostureCaptureView } from '@remove/shared-types';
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
import { KnowledgeJobHandler, type SaveFn } from '../knowledge/knowledge-job.handler.js';
import { isKnowledgeJobType, KNOWLEDGE_ERROR_MESSAGES } from '../knowledge/knowledge.constants.js';
import { AgentJobHandler } from '../agent/agent-job.handler.js';
import { AGENT_ERROR_MESSAGES, isAgentJobType } from '../agent/agent.constants.js';
import { ReportJobHandler } from '../reports/report-job.handler.js';
import { REPORT_ERROR_MESSAGES } from '../reports/reports.constants.js';
import { StorageService } from '../storage/storage.service.js';
import { JobError } from './job-error.js';
import { loadFinalizedNoteInput } from '../therapy-notes/note-input.js';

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
  EXERCISE_INPUT_UNAVAILABLE: '운동 동작 분석 입력(기록·분석 정의·기준 동작)을 사용할 수 없습니다.',
  EXERCISE_STORAGE_UNAVAILABLE: '분석 시계열을 저장할 저장소를 사용할 수 없습니다.',
  INVALID_EXERCISE_CONFIGURATION: '운동 분석 정의가 올바르지 않습니다.',
  ARTIFACT_CHECKSUM_MISMATCH: '분석 입력의 체크섬이 일치하지 않습니다.',
  EXERCISE_ANALYSIS_NOT_SUPPORTED: '이 운동·측면·촬영 방향 조합은 동작 분석을 지원하지 않습니다.',
  CLASSIFICATION_INPUT_UNAVAILABLE: '운동 분류 입력(좌표 기록)을 사용할 수 없습니다.',
  MODEL_UNAVAILABLE: '운동 분류 모델을 사용할 수 없습니다.',
  MODEL_VERSION_MISMATCH: '작업에 고정된 모델 버전과 서버 모델이 다릅니다.',
  GAIT_INPUT_UNAVAILABLE: '보행 분석 입력(좌표 기록·촬영 프로토콜)을 사용할 수 없습니다.',
  GAIT_STORAGE_UNAVAILABLE: '보행 분석 시계열을 저장할 저장소를 사용할 수 없습니다.',
  // STEP 15 LLM 치료 일지 초안
  NOTE_INPUT_CHANGED: '작업 요청 후 확정 전사본이 바뀌어 초안을 만들지 않았습니다. 다시 요청해 주세요.',
  NOTE_GENERATION_DISABLED: '치료 일지 초안 생성이 비활성화되어 있습니다.',
  LLM_PROVIDER_UNAVAILABLE: '로컬 LLM 실행 환경에 연결할 수 없습니다.',
  LLM_MODEL_NOT_ALLOWED: '허용되지 않았거나 검증되지 않은 LLM 모델입니다.',
  LLM_OUTPUT_INVALID: 'LLM 출력이 정해진 재시도 후에도 형식 검증을 통과하지 못했습니다.',
  NOTE_INPUT_INVALID: '치료 일지 생성 입력이 올바르지 않습니다(입력 과대·해시 불일치 등).',
};
const messageFor = (code: string) => ERROR_MESSAGES[code] ?? KNOWLEDGE_ERROR_MESSAGES[code] ?? AGENT_ERROR_MESSAGES[code] ?? REPORT_ERROR_MESSAGES[code] ?? '분석 작업이 실패했습니다.';

const REQUIRED_CONSENTS: Partial<Record<string, ConsentType[]>> = {
  POSTURE_ANALYSIS: ['CAMERA', 'AI_PROCESSING'],
  MOTION_ANALYSIS: ['CAMERA', 'AI_PROCESSING'],
  EXERCISE_CLASSIFICATION: ['CAMERA', 'AI_PROCESSING'],
  GAIT_ANALYSIS: ['CAMERA', 'AI_PROCESSING'],
  // STEP 14 상담 음성 전사: 목적별 음성 동의 4종(카메라·자세 AI 동의와 독립)
  TRANSCRIPTION: ['AUDIO_RECORDING', 'AUDIO_TRANSCRIPTION_PROCESSING', 'AUDIO_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE'],
  // STEP 15: 확정 전사본 저장 + 로컬 LLM 일지 초안 생성 동의
  NOTE_GENERATION: ['CONSULTATION_TRANSCRIPT_STORAGE', 'AI_THERAPY_NOTE_GENERATION'],
};

/** STEP 09·10: 저장된 좌표(motion session)로 분석하는 자세·운동 동작 작업은 좌표 저장 동의도 필요 */
const requiredConsents = (row: Pick<AIJob, 'jobType' | 'motionSessionId'>): ConsentType[] => [
  ...(REQUIRED_CONSENTS[row.jobType] ?? ['AI_PROCESSING']),
  ...((row.jobType === 'POSTURE_ANALYSIS' || row.jobType === 'MOTION_ANALYSIS' || row.jobType === 'EXERCISE_CLASSIFICATION' || row.jobType === 'GAIT_ANALYSIS') && row.motionSessionId ? (['LANDMARK_DATA_STORAGE'] as ConsentType[]) : []),
];

/** STEP 10 작업 입력(inputPayload) — 작업 생성 시 서버가 결정한 대상 */
interface ExercisePayload {
  definitionId?: string;
  referenceMotionId?: string | null;
  analyzedBodySide?: string;
  exerciseType?: string;
  /** STEP 11: 운동이 지정되지 않은 세션을 치료사가 확인한 분류 결과의 운동·측면으로 분석 */
  classificationConfirmationId?: string | null;
}
const exercisePayload = (row: AIJob): ExercisePayload => (row.inputPayload ?? {}) as ExercisePayload;
const isExerciseJob = (row: AIJob) => row.jobType === 'MOTION_ANALYSIS' && Boolean(row.motionSessionId);

/** STEP 11 작업 입력 — 작업 생성 시 고정한 모델(실행 중 다른 모델로 바뀌지 않음) */
interface ClassificationPayload {
  modelId?: string;
  modelPackageChecksum?: string;
  modelVersion?: string;
}
const classificationPayload = (row: AIJob): ClassificationPayload => (row.inputPayload ?? {}) as ClassificationPayload;
const isClassificationJob = (row: AIJob) => row.jobType === 'EXERCISE_CLASSIFICATION' && Boolean(row.motionSessionId);
/** STEP 12 보행 분석(좌표 기록 세션 대상). 프로토콜은 세션에 기록된 사용자 선택값 */
const isGaitJob = (row: AIJob) => row.jobType === 'GAIT_ANALYSIS' && Boolean(row.motionSessionId);

/** STEP 14 전사 작업 입력 — 작업 생성 시 고정한 녹음·모델 */
interface TranscriptionPayload {
  recordingId?: string;
  consultationId?: string;
  modelId?: string;
  modelRevision?: string;
  language?: 'ko' | 'en' | 'auto';
  domainPrompt?: boolean;
}
const transcriptionPayload = (row: AIJob): TranscriptionPayload => (row.inputPayload ?? {}) as TranscriptionPayload;
const isTranscriptionJob = (row: AIJob) => row.jobType === 'TRANSCRIPTION' && Boolean(row.consultationId) && Boolean(row.inputFileId);

/** STEP 15 일지 초안 작업 입력 — 작업 생성 시 고정한 확정 전사본·Revision·입력 해시·모델·Prompt 버전 */
interface NotePayload {
  transcriptId?: string;
  transcriptRevision?: number;
  inputHash?: string;
  modelId?: string;
  promptVersion?: string;
}
const notePayload = (row: AIJob): NotePayload => (row.inputPayload ?? {}) as NotePayload;
const isNoteJob = (row: AIJob) => row.jobType === 'NOTE_GENERATION' && Boolean(row.consultationId);

/** 저장 전에 올린 시계열 아티팩트 */
interface StoredTimeSeries {
  key: string;
  sha256: string;
  sizeBytes: number;
}

interface Classified {
  code: string;
  retryable: boolean;
}

/** 저장소 일시 오류 등 Worker 내부의 재시도 가능 실패(classifyAiError가 재시도로 분류) */
class RetryableAsAiError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'RetryableAsAiError';
  }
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
  if (error instanceof JobError) return { code: error.code, retryable: error.retryable };
  if (error instanceof RetryableAsAiError) return { code: error.code, retryable: true };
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
    // STEP 10 fix: 유니온 타입(StorageService | null)은 데코레이터 메타데이터가 Object로 기록돼 DI가 null을 주입했다 → 토큰을 명시
    @Optional() @Inject(StorageService) private readonly storage: StorageService | null = null,
    @Optional() @Inject(KnowledgeJobHandler) private readonly knowledge: KnowledgeJobHandler | null = null,
    @Optional() @Inject(AgentJobHandler) private readonly agent: AgentJobHandler | null = null,
    @Optional() @Inject(ReportJobHandler) private readonly reports: ReportJobHandler | null = null,
  ) {}

  /** 작업 내용을 따로 처리하는 유형(STEP 16 지식, STEP 17 Copilot, STEP 19 리포트) */
  private delegate(jobType: string): KnowledgeJobHandler | AgentJobHandler | ReportJobHandler | null {
    return isKnowledgeJobType(jobType) ? this.knowledge : isAgentJobType(jobType) ? this.agent : jobType === 'REPORT_GENERATION' ? this.reports : null;
  }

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

    if (isKnowledgeJobType(row.jobType) || isAgentJobType(row.jobType) || row.jobType === 'REPORT_GENERATION') return this.processDelegated(row, attempt, latency, outcomeTimer);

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
      const timeoutMs = isTranscriptionJob(row) ? await this.sttTimeoutMs(row) : isNoteJob(row) ? this.config.aiLlmTimeoutMs : undefined;
      const raw = await this.ai.executeAnalysis(request, row.requestId ?? row.id, controller.signal, timeoutMs);
      const checked = validateExecuteResponse(raw, {
        jobId: row.id,
        attemptId: attempt.id,
        analysisType: row.jobType,
        postureRequired: row.jobType === 'POSTURE_ANALYSIS' && Boolean(row.motionSessionId),
        exercise: isExerciseJob(row) ? this.expectedExercise(row, request) : undefined,
        classification: isClassificationJob(row)
          ? { motionSessionId: row.motionSessionId!, modelId: request.classificationInput!.modelId, modelPackageChecksum: request.classificationInput!.modelPackageChecksum, landmarkSource: request.classificationInput!.landmarkSource }
          : undefined,
        gait: isGaitJob(row)
          ? {
              motionSessionId: row.motionSessionId!,
              landmarkSource: request.gaitInput!.landmarkSource,
              captureView: request.gaitInput!.captureView,
              walkingDirection: request.gaitInput!.walkingDirection,
              walkingMode: request.gaitInput!.walkingMode,
            }
          : undefined,
        transcription: isTranscriptionJob(row)
          ? {
              consultationId: row.consultationId!,
              recordingId: request.transcriptionInput!.recordingId,
              audioSha256: request.inputFile!.sha256,
              modelId: request.transcriptionInput!.modelId,
              modelRevision: request.transcriptionInput!.modelRevision,
            }
          : undefined,
        therapyNote: isNoteJob(row)
          ? {
              consultationId: row.consultationId!,
              transcriptId: request.noteGenerationInput!.transcriptId,
              transcriptRevision: request.noteGenerationInput!.transcriptRevision,
              inputHash: request.noteGenerationInput!.inputHash,
              modelId: request.noteGenerationInput!.modelId,
              promptVersion: request.noteGenerationInput!.promptVersion,
              segmentIndexes: new Set(request.noteGenerationInput!.segments.map((x) => x.segmentIndex)),
              allowMock: !this.config.isProduction,
            }
          : undefined,
      });
      if (!checked.ok) {
        this.logger.warn({ message: 'ai_output_invalid', event: 'ANALYSIS_FAILED', jobId: row.id, attemptId: attempt.id, reason: checked.reason });
        throw new AiServerError('INVALID_OUTPUT');
      }
      stopWatch();
      // STEP 10: 대용량 시계열은 트랜잭션 밖에서 Object Storage에 먼저 올리고, 결과 행에는 키·SHA-256·크기만 저장
      let timeSeries: StoredTimeSeries | null = null;
      if (isExerciseJob(row)) timeSeries = await this.uploadTimeSeries(row, attempt.id, checked.value.exerciseMotion!.timeSeries, 'EXERCISE_STORAGE_UNAVAILABLE');
      // STEP 12: 보행 Signal·Waveform 시계열(있을 때만 — 프로토콜 미지원·관측 부족 결과는 시계열 없음)
      if (isGaitJob(row) && checked.value.gait?.timeSeries) timeSeries = await this.uploadTimeSeries(row, attempt.id, checked.value.gait.timeSeries, 'GAIT_STORAGE_UNAVAILABLE');
      let saved: Awaited<ReturnType<AnalysisProcessor['saveResult']>>;
      try {
        saved = await this.saveResult(row, attempt.id, checked.value, latency(), timeSeries);
      } catch (error) {
        if (timeSeries) await this.discardTimeSeries(timeSeries.key);
        throw error;
      }
      if (timeSeries && saved !== 'succeeded') await this.discardTimeSeries(timeSeries.key);
      if (saved === 'consent_revoked' || saved === 'input_mismatch' || saved === 'care_assignment_ended') {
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
      return this.handleExecutionError(error, row, attempt, latency, outcomeTimer);
    }
  }

  /** STEP 16 지식·STEP 17 Copilot 작업: 내용은 각 Handler, 저장 확정·fencing·재시도는 다른 작업과 같은 규칙 */
  private async processDelegated(row: AIJob, attempt: { id: string; attemptNumber: number }, latency: () => number, outcomeTimer: (outcome: string) => void): Promise<ProcessOutcome> {
    const controller = new AbortController();
    const stopWatch = this.watch(row.id, attempt.id, controller);
    try {
      const handler = this.delegate(row.jobType);
      if (!handler) throw new Error('job handler missing');
      const save = await handler.execute(row, attempt.id, { requestId: row.requestId ?? row.id, signal: controller.signal });
      stopWatch();
      const saved = await this.commitDelegated(row, attempt.id, save, latency());
      const outcome = saved === 'succeeded' || saved === 'cancelled' || saved === 'late_discarded' ? saved : 'failed';
      outcomeTimer(outcome);
      this.metrics.recordOutcome(row.jobType, outcome);
      logAnalysisEvent(this.logger, outcome === 'succeeded' ? 'log' : 'warn', outcome === 'succeeded' ? 'ANALYSIS_COMPLETED' : outcome === 'cancelled' ? 'ANALYSIS_CANCELLED' : outcome === 'failed' ? 'ANALYSIS_FAILED' : 'ANALYSIS_LATE_RESULT_DISCARDED', {
        requestId: row.requestId,
        jobId: row.id,
        attemptId: attempt.id,
        attempt: attempt.attemptNumber,
        analysisType: row.jobType,
        status: outcome.toUpperCase(),
        ...(outcome === 'failed' ? { errorCode: saved } : {}),
        durationMs: latency(),
      });
      if (outcome === 'failed') throw new UnrecoverableError(saved);
      return outcome;
    } catch (error) {
      stopWatch();
      return this.handleExecutionError(error, row, attempt, latency, outcomeTimer);
    }
  }

  /** 반환값이 succeeded·cancelled·late_discarded가 아니면 실패 코드 */
  private async commitDelegated(row: AIJob, attemptId: string, save: SaveFn, latencyMs: number): Promise<string> {
    return this.prisma.$transaction(
      async (tx) => {
        const [locked] = await tx.$queryRaw<{ status: string; current_attempt_id: string | null }[]>`
          SELECT status::text AS status, current_attempt_id FROM ai_jobs WHERE id = ${row.id}::uuid FOR UPDATE`;
        const now = new Date();
        if (!locked || locked.current_attempt_id !== attemptId || (locked.status !== 'RUNNING' && locked.status !== 'CANCEL_REQUESTED')) {
          await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: 'STALE_ATTEMPT', retryable: false, finishedAt: now, latencyMs } });
          return 'late_discarded';
        }
        if (locked.status === 'CANCEL_REQUESTED') {
          await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'CANCELLED', finishedAt: now, latencyMs } });
          await tx.aIJob.update({ where: { id: row.id }, data: { status: 'CANCELLED', cancelledAt: now, finishedAt: now, leaseExpiresAt: null } });
          return 'cancelled';
        }
        const code = await save(tx);
        if (code) {
          await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: code, retryable: false, finishedAt: now, latencyMs } });
          await tx.aIJob.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: now, leaseExpiresAt: null, errorCode: code, errorMessage: messageFor(code) } });
          await this.delegate(row.jobType)?.onFinalFailure(tx, row, code);
          return code;
        }
        await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'SUCCEEDED', finishedAt: now, latencyMs } });
        await tx.aIJob.update({ where: { id: row.id }, data: { status: 'SUCCEEDED', progress: 100, finishedAt: now, leaseExpiresAt: null, errorCode: null, errorMessage: null } });
        return 'succeeded';
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }

  /** 실행 중 오류 → 취소·재시도·최종 실패 */
  private async handleExecutionError(error: unknown, row: AIJob, attempt: { id: string; attemptNumber: number }, latency: () => number, outcomeTimer: (outcome: string) => void): Promise<ProcessOutcome> {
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
    if (isKnowledgeJobType(row.jobType)) return this.knowledge ? this.knowledge.precheck(row, m.role) : 'KNOWLEDGE_DISABLED';
    if (isAgentJobType(row.jobType)) return this.agent ? this.agent.precheck(row, m.role) : 'AGENT_DISABLED';
    if (row.jobType === 'REPORT_GENERATION') return this.reports && row.reportVersionId ? this.reports.precheck(row, m.role) : 'REPORT_NOT_AVAILABLE';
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
    if (isExerciseJob(row)) {
      // 대기 중 세션 취소·좌표 삭제·정의/기준 폐기 확인(폐기된 정의·기준으로는 새로 분석하지 않는다)
      const p = exercisePayload(row);
      const s = await this.prisma.motionSession.findFirst({
        where: { id: row.motionSessionId!, organizationId: row.organizationId, patientId: row.patientId ?? undefined, status: 'COMPLETED', sessionKind: 'POSE_CAPTURE' },
        select: { analyzedBodySide: true, _count: { select: { seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } } } } } },
      });
      if (!s || s._count.seriesArtifacts === 0 || !p.definitionId) return 'EXERCISE_INPUT_UNAVAILABLE';
      if (!(await this.exerciseSideStillValid(row, s.analyzedBodySide))) return 'EXERCISE_INPUT_UNAVAILABLE';
      const def = await this.prisma.exerciseAnalysisDefinition.findFirst({ where: { id: p.definitionId, organizationId: row.organizationId, retiredAt: null }, select: { id: true } });
      if (!def) return 'EXERCISE_INPUT_UNAVAILABLE';
      if (p.referenceMotionId) {
        const ref = await this.prisma.exerciseReferenceMotion.findFirst({
          where: { id: p.referenceMotionId, organizationId: row.organizationId, definitionId: p.definitionId, retiredAt: null, approvalStatus: { in: ['APPROVED', 'TECHNICAL_DEMO_ONLY'] } },
          select: { id: true },
        });
        if (!ref) return 'EXERCISE_INPUT_UNAVAILABLE';
      }
    }
    if (isClassificationJob(row)) {
      const p = classificationPayload(row);
      const s = await this.prisma.motionSession.findFirst({
        where: { id: row.motionSessionId!, organizationId: row.organizationId, patientId: row.patientId ?? undefined, status: 'COMPLETED', sessionKind: 'POSE_CAPTURE' },
        select: { _count: { select: { seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } } } } } },
      });
      if (!s || s._count.seriesArtifacts === 0 || !p.modelId || !p.modelPackageChecksum) return 'CLASSIFICATION_INPUT_UNAVAILABLE';
    }
    if (isTranscriptionJob(row)) {
      // 대기 중 녹음 삭제 요청·음성 삭제·파일 상태 확인(삭제 요청된 녹음은 전사하지 않음)
      const p = transcriptionPayload(row);
      const rec = p.recordingId
        ? await this.prisma.consultationRecording.findFirst({
            where: { id: p.recordingId, organizationId: row.organizationId, consultationId: row.consultationId!, fileId: row.inputFileId, deletionRequestedAt: null, audioDeletedAt: null },
            select: { file: { select: { status: true } } },
          })
        : null;
      if (!rec || rec.file?.status !== 'READY' || !p.modelId || !p.modelRevision) return 'TRANSCRIPTION_INPUT_UNAVAILABLE';
    }
    if (isNoteJob(row)) {
      // 대기 중 기능 비활성·전사본 재검토(Revision 변경)·대체 확인 — 작업 생성 시 고정한 입력과 다르면 실행하지 않는다
      if (!this.config.noteGenerationEnabled) return 'NOTE_GENERATION_DISABLED';
      const p = notePayload(row);
      const input = p.transcriptId ? await loadFinalizedNoteInput(this.prisma, row.organizationId, p.transcriptId) : null;
      if (!input?.ok || input.value.consultationId !== row.consultationId || input.value.transcriptRevision !== p.transcriptRevision || input.value.inputHash !== p.inputHash) {
        return 'NOTE_INPUT_CHANGED';
      }
      if (!p.modelId || !p.promptVersion) return 'NOTE_INPUT_CHANGED';
    }
    if (isGaitJob(row)) {
      // 대기 중 세션 취소·좌표 삭제·프로토콜 누락 확인
      const s = await this.prisma.motionSession.findFirst({
        where: { id: row.motionSessionId!, organizationId: row.organizationId, patientId: row.patientId ?? undefined, status: 'COMPLETED', sessionKind: 'POSE_CAPTURE' },
        select: { walkingDirection: true, walkingMode: true, _count: { select: { seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } } } } } },
      });
      if (!s || s._count.seriesArtifacts === 0 || !s.walkingDirection || !s.walkingMode) return 'GAIT_INPUT_UNAVAILABLE';
    }
    return null;
  }

  /**
   * STEP 10 작업의 측면 확인: 세션에 기록된 측면 또는(STEP 11) 치료사 확인 이력의 측면이 작업 생성 시 값과 같아야 한다.
   * 확인 이력은 추가만 가능하므로 작업이 참조한 확인 행이 그대로인지만 본다.
   */
  private async exerciseSideStillValid(row: AIJob, sessionSide: string | null, tx: Prisma.TransactionClient = this.prisma): Promise<boolean> {
    const p = exercisePayload(row);
    if (!p.classificationConfirmationId) return sessionSide === p.analyzedBodySide;
    const c = await tx.exerciseClassificationConfirmation.findFirst({
      where: { id: p.classificationConfirmationId, organizationId: row.organizationId, analysisResult: { motionSessionId: row.motionSessionId } },
      select: { analyzedBodySide: true, decision: true },
    });
    return Boolean(c && c.decision !== 'REJECTED_PREDICTION' && c.analyzedBodySide === p.analyzedBodySide);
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
    if (isExerciseJob(row)) req.exerciseInput = await this.buildExerciseInput(row);
    if (isClassificationJob(row)) req.classificationInput = await this.buildClassificationInput(row);
    if (isGaitJob(row)) req.gaitInput = await this.buildGaitInput(row);
    if (isTranscriptionJob(row)) {
      const p = transcriptionPayload(row);
      req.transcriptionInput = {
        consultationId: row.consultationId!,
        recordingId: p.recordingId!,
        modelId: p.modelId as 'whisper-tiny' | 'whisper-base' | 'whisper-small',
        modelRevision: p.modelRevision!,
        language: p.language ?? 'ko',
        domainPrompt: Boolean(p.domainPrompt),
        vadFilter: true,
      };
    }
    if (isNoteJob(row)) {
      const p = notePayload(row);
      const input = await loadFinalizedNoteInput(this.prisma, row.organizationId, p.transcriptId!);
      if (!input.ok || input.value.inputHash !== p.inputHash) throw new Error('note input changed');
      req.noteGenerationInput = {
        consultationId: row.consultationId!,
        transcriptId: input.value.transcriptId,
        transcriptRevision: input.value.transcriptRevision,
        reviewStatus: 'FINALIZED',
        transcriptLanguage: 'ko',
        modelId: p.modelId!,
        promptVersion: p.promptVersion!,
        inputHash: input.value.inputHash,
        segments: input.value.segments,
      };
    }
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

  /**
   * STEP 10: 운동 동작 분석 입력. 정의·기준은 DB의 불변 버전 행을 그대로 스냅샷으로 보낸다(AI 서버가 해시·체크섬을 다시 검증).
   * 좌표 내용은 AI 서버가 저장소에서 직접 읽는다(키·크기·SHA-256만 전달).
   */
  private async buildExerciseInput(row: AIJob): Promise<ExerciseMotionAnalysisInput> {
    const p = exercisePayload(row);
    const s = await this.prisma.motionSession.findFirstOrThrow({
      where: { id: row.motionSessionId!, organizationId: row.organizationId },
      select: {
        id: true, captureView: true, facingDirection: true, captureProtocolVersion: true, cameraMirrored: true, inferenceSource: true, coordinateSchemaVersion: true,
        modelName: true, modelVariant: true, modelFileVersion: true, modelChecksum: true, sdkVersion: true, analyzedBodySide: true,
        seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } }, orderBy: { sequenceNumber: 'asc' }, select: { storageKey: true, byteSize: true, checksum: true, sequenceNumber: true } },
      },
    });
    if (!s.seriesArtifacts.length || s.seriesArtifacts.some((a) => !a.checksum || !a.byteSize || !a.sequenceNumber)) throw new Error('exercise input unavailable');
    const def = await this.prisma.exerciseAnalysisDefinition.findFirstOrThrow({
      where: { id: p.definitionId!, organizationId: row.organizationId },
      select: { id: true, exerciseType: true, definitionVersion: true, configurationHash: true, config: true, exerciseTemplate: { select: { id: true, version: true } } },
    });
    let reference: ReferenceMotionSnapshot | null = null;
    if (p.referenceMotionId) {
      const r = await this.prisma.exerciseReferenceMotion.findFirstOrThrow({
        where: { id: p.referenceMotionId, organizationId: row.organizationId, definitionId: def.id },
        include: { definition: { select: { definitionVersion: true } } },
      });
      reference = {
        referenceId: r.id,
        referenceVersion: r.referenceVersion,
        exerciseType: r.exerciseType as ExerciseType,
        exerciseDefinitionVersion: r.definition.definitionVersion,
        exerciseVersionId: r.exerciseTemplateId,
        bodySide: r.bodySide as AnalyzedBodySide,
        captureView: r.captureView as ExerciseCaptureView,
        coordinateSystem: 'IMAGE_CARTESIAN_PX',
        angleConvention: r.angleConvention as ReferenceMotionSnapshot['angleConvention'],
        angleMetric: r.angleMetric,
        samplingIntervalMs: r.samplingIntervalMs,
        samples: r.samples as number[],
        smoothingConfig: r.smoothingConfig as Record<string, unknown>,
        algorithmVersion: r.algorithmVersion,
        source: r.source as ReferenceMotionSnapshot['source'],
        checksum: r.checksum,
        approvalStatus: r.approvalStatus as ReferenceMotionSnapshot['approvalStatus'],
      };
    }
    return {
      motionSessionId: s.id,
      exerciseType: def.exerciseType as ExerciseType,
      // 작업 생성 시 고정한 측면(세션 값 또는 STEP 11 치료사 확인 값 — 실행 직전 재검증)
      analyzedBodySide: (p.analyzedBodySide ?? s.analyzedBodySide) as AnalyzedBodySide,
      captureView: (s.captureView ?? 'UNKNOWN') as ExerciseCaptureView,
      facingDirection: (s.facingDirection ?? 'UNKNOWN') as FacingDirection,
      cameraMirrored: s.cameraMirrored,
      captureProtocolVersion: s.captureProtocolVersion ?? EXERCISE_CAPTURE_PROTOCOL_VERSION,
      algorithmVersion: row.configVersion ?? EXERCISE_MOTION_ALGORITHM_VERSION,
      landmarkSource: (s.inferenceSource ?? 'CLIENT_MODEL') as PoseInferenceSource,
      coordinateSchemaVersion: s.coordinateSchemaVersion ?? '1.0',
      poseModel: { name: s.modelName!, variant: s.modelVariant as PoseModelVariant, version: s.modelFileVersion!, checksum: s.modelChecksum!, sdkVersion: s.sdkVersion! },
      definition: {
        definitionId: def.id,
        definitionVersion: def.definitionVersion,
        configurationHash: def.configurationHash,
        exerciseVersionId: def.exerciseTemplate.id,
        exerciseVersion: def.exerciseTemplate.version,
        config: def.config as Record<string, unknown>,
      },
      reference,
      chunks: s.seriesArtifacts.map((a) => ({ bucket: this.config.storageBucket, key: a.storageKey, sizeBytes: a.byteSize!, sha256: a.checksum!, sequenceNumber: a.sequenceNumber! })),
    };
  }

  /**
   * STEP 11: 운동 분류 입력. 좌표 chunk 참조(키·크기·SHA-256)·Pose 모델 정보 + 작업 생성 시 고정한 분류 모델.
   * 원본 좌표 출처(inferenceSource)를 그대로 보낸다(AI 서버가 분류했다고 SERVER_MODEL로 바꾸지 않음).
   */
  private async buildClassificationInput(row: AIJob): Promise<NonNullable<AnalysisExecuteRequest['classificationInput']>> {
    const p = classificationPayload(row);
    const s = await this.prisma.motionSession.findFirstOrThrow({
      where: { id: row.motionSessionId!, organizationId: row.organizationId },
      select: {
        id: true, captureView: true, inferenceSource: true, coordinateSchemaVersion: true, modelName: true, modelVariant: true, modelFileVersion: true, modelChecksum: true, sdkVersion: true,
        seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } }, orderBy: { sequenceNumber: 'asc' }, select: { storageKey: true, byteSize: true, checksum: true, sequenceNumber: true } },
      },
    });
    if (!s.seriesArtifacts.length || s.seriesArtifacts.some((a) => !a.checksum || !a.byteSize || !a.sequenceNumber) || !p.modelId || !p.modelPackageChecksum) throw new Error('classification input unavailable');
    return {
      motionSessionId: s.id,
      captureView: (s.captureView ?? 'UNKNOWN') as NonNullable<AnalysisExecuteRequest['classificationInput']>['captureView'],
      landmarkSource: (s.inferenceSource ?? 'CLIENT_MODEL') as PoseInferenceSource,
      coordinateSchemaVersion: s.coordinateSchemaVersion ?? '1.0',
      poseModel: { name: s.modelName!, variant: s.modelVariant as PoseModelVariant, version: s.modelFileVersion!, checksum: s.modelChecksum!, sdkVersion: s.sdkVersion! },
      chunks: s.seriesArtifacts.map((a) => ({ bucket: this.config.storageBucket, key: a.storageKey, sizeBytes: a.byteSize!, sha256: a.checksum!, sequenceNumber: a.sequenceNumber! })),
      modelId: p.modelId,
      modelPackageChecksum: p.modelPackageChecksum,
    };
  }

  /**
   * STEP 12: 보행 분석 입력. 촬영 프로토콜(촬영 방향·진행 방향·보행 모드·미러 표시)과 좌표 출처는 세션 행에서 결정한다.
   * 좌표 내용은 AI 서버가 저장소에서 직접 읽고 검증한다(키·크기·SHA-256만 전달). MediaPipe는 다시 실행하지 않는다.
   */
  private async buildGaitInput(row: AIJob): Promise<GaitAnalysisInput> {
    const s = await this.prisma.motionSession.findFirstOrThrow({
      where: { id: row.motionSessionId!, organizationId: row.organizationId },
      select: {
        id: true, captureView: true, captureProtocolVersion: true, cameraMirrored: true, inferenceSource: true, coordinateSchemaVersion: true, walkingDirection: true, walkingMode: true,
        modelName: true, modelVariant: true, modelFileVersion: true, modelChecksum: true, sdkVersion: true,
        seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } }, orderBy: { sequenceNumber: 'asc' }, select: { storageKey: true, byteSize: true, checksum: true, sequenceNumber: true } },
      },
    });
    if (!s.seriesArtifacts.length || s.seriesArtifacts.some((a) => !a.checksum || !a.byteSize || !a.sequenceNumber) || !s.walkingDirection || !s.walkingMode) throw new Error('gait input unavailable');
    return {
      motionSessionId: s.id,
      captureView: (s.captureView ?? 'UNKNOWN') as GaitAnalysisInput['captureView'],
      walkingDirection: s.walkingDirection as GaitAnalysisInput['walkingDirection'],
      walkingMode: s.walkingMode as GaitAnalysisInput['walkingMode'],
      cameraMirrored: s.cameraMirrored,
      captureProtocolVersion: s.captureProtocolVersion ?? '1.0',
      algorithmVersion: row.configVersion ?? GAIT_ALGORITHM_VERSION,
      landmarkSource: (s.inferenceSource ?? 'CLIENT_MODEL') as PoseInferenceSource,
      coordinateSchemaVersion: s.coordinateSchemaVersion ?? '1.0',
      poseModel: { name: s.modelName!, variant: s.modelVariant as PoseModelVariant, version: s.modelFileVersion!, checksum: s.modelChecksum!, sdkVersion: s.sdkVersion! },
      chunks: s.seriesArtifacts.map((a) => ({ bucket: this.config.storageBucket, key: a.storageKey, sizeBytes: a.byteSize!, sha256: a.checksum!, sequenceNumber: a.sequenceNumber! })),
    };
  }

  /** 응답 검증 기대값: 요청에 보낸 세션·정의 해시·측면·운동·기준과 같아야 한다 */
  private expectedExercise(row: AIJob, request: AnalysisExecuteRequest): NonNullable<Parameters<typeof validateExecuteResponse>[1]['exercise']> {
    const inp = request.exerciseInput!;
    return {
      motionSessionId: row.motionSessionId!,
      definitionHash: inp.definition.configurationHash,
      analyzedBodySide: inp.analyzedBodySide,
      exerciseType: inp.exerciseType,
      referenceId: inp.reference?.referenceId ?? null,
    };
  }

  /** 시계열(열 배열)을 gzip JSON으로 저장. 저장소가 없으면 결과를 저장하지 않는다(시계열 없는 결과를 만들지 않음) */
  private async uploadTimeSeries(row: AIJob, attemptId: string, ts: unknown, unavailableCode: 'EXERCISE_STORAGE_UNAVAILABLE' | 'GAIT_STORAGE_UNAVAILABLE'): Promise<StoredTimeSeries> {
    if (!this.storage || !this.storage.configured) throw new RetryableAsAiError(unavailableCode);
    const body = gzipSync(Buffer.from(JSON.stringify({ schemaVersion: '1.0', aiJobId: row.id, motionSessionId: row.motionSessionId, timeSeries: ts }), 'utf8'));
    const key = `organizations/${row.organizationId}/motion-sessions/${row.motionSessionId}/analysis/${attemptId}-timeseries.json.gz`;
    try {
      await this.storage.putObject(key, body, 'application/gzip');
    } catch (error) {
      // 원인 진단용: 오류 종류·코드만 기록(키·자격 증명·좌표는 남기지 않음)
      const e = error as { name?: string; code?: string; reason?: string; message?: string };
      this.logger.error({ message: 'analysis_time_series_upload_failed', event: 'STORAGE_UPLOAD_FAILED', jobId: row.id, jobType: row.jobType, errorName: e.name, errorCode: e.code ?? e.reason, sizeBytes: body.length });
      throw new RetryableAsAiError(unavailableCode);
    }
    return { key, sha256: createHash('sha256').update(body).digest('hex'), sizeBytes: body.length };
  }

  /** 결과가 저장되지 않은 시계열 객체 정리(실패해도 결과에는 영향 없음 — 참조 없는 객체는 유지보수 배치 대상) */
  private async discardTimeSeries(key: string): Promise<void> {
    try {
      await this.storage?.delete(key);
    } catch {
      this.logger.warn({ message: 'exercise_time_series_cleanup_failed', event: 'STORAGE_CLEANUP_FAILED' });
    }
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
    timeSeries: StoredTimeSeries | null = null,
  ): Promise<'succeeded' | 'cancelled' | 'late_discarded' | 'consent_revoked' | 'input_mismatch' | 'care_assignment_ended'> {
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
        } else if (isExerciseJob(row)) {
          const guard = await this.exerciseSaveGuard(tx, row, res);
          if (guard || !timeSeries) {
            const code = (guard ?? 'input_mismatch').toUpperCase();
            await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: code, retryable: false, finishedAt: now, latencyMs } });
            await tx.aIJob.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: now, leaseExpiresAt: null, errorCode: code } });
            return guard ?? 'input_mismatch';
          }
          const e = res.exerciseMotion!;
          const p = exercisePayload(row);
          // 대용량 시계열은 Object Storage(timeSeriesObjectKey). details에는 요약·반복·비교 결과만(ExercisePerformance는 변경하지 않음)
          const { timeSeries: _omit, ...details } = e;
          await tx.analysisResult.create({
            data: {
              ...common,
              patientId: row.patientId!,
              analysisType: 'MOTION_ANALYSIS',
              engineKind: res.engine.kind,
              modelName: null,
              modelVersion: null,
              motionSessionId: row.motionSessionId,
              algorithmVersion: e.algorithmVersion,
              metricDefinitionVersion: e.definitionVersion,
              qualityConfigVersion: e.definitionVersion,
              captureProtocolVersion: e.captureProtocol.captureProtocolVersion,
              captureView: e.captureProtocol.captureView,
              qualityStatus: e.qualityStatus,
              inputManifestHash: e.inputArtifactHash,
              configurationHash: e.definitionHash,
              exerciseType: e.exerciseType,
              analyzedBodySide: e.analyzedBodySide,
              exerciseDefinitionId: p.definitionId!,
              referenceMotionId: p.referenceMotionId ?? null,
              timeSeriesObjectKey: timeSeries.key,
              timeSeriesSha256: timeSeries.sha256,
              timeSeriesSizeBytes: timeSeries.sizeBytes,
              details: details as unknown as Prisma.InputJsonValue,
            },
          });
        } else if (isClassificationJob(row)) {
          const guard = await this.classificationSaveGuard(tx, row, res);
          if (guard) {
            await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: guard.toUpperCase(), retryable: false, finishedAt: now, latencyMs } });
            await tx.aIJob.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: now, leaseExpiresAt: null, errorCode: guard.toUpperCase() } });
            return guard;
          }
          const c = res.exerciseClassification!;
          const sess = await tx.motionSession.findFirstOrThrow({ where: { id: row.motionSessionId!, organizationId: row.organizationId }, select: { captureView: true } });
          // 분류 결과는 별도의 불변 결과(STEP 10 기하 분석 결과와 분리). 세션·운동 버전·수행 기록·재활 계획은 바꾸지 않는다
          await tx.analysisResult.create({
            data: {
              ...common,
              patientId: row.patientId!,
              analysisType: 'EXERCISE_CLASSIFICATION',
              engineKind: res.engine.kind,
              modelName: c.classificationModelId,
              modelVersion: c.classificationModelVersion,
              motionSessionId: row.motionSessionId,
              captureView: sess.captureView ?? 'UNKNOWN',
              inputManifestHash: c.inputArtifactHash,
              classificationModelId: c.classificationModelId,
              classificationModelChecksum: c.classificationModelChecksum,
              classificationStatus: c.classificationStatus,
              predictedExerciseType: c.classificationStatus === 'CLASSIFIED' ? c.predictedExerciseType : null,
              details: c as unknown as Prisma.InputJsonValue,
            },
          });
        } else if (isGaitJob(row)) {
          const guard = await this.gaitSaveGuard(tx, row, res);
          const g = res.gait!;
          // 시계열이 있는 결과인데 업로드 정보가 없으면 저장하지 않는다(시계열 없는 결과를 만들지 않음)
          if (guard || (g.timeSeries && !timeSeries)) {
            const code = (guard ?? 'input_mismatch').toUpperCase();
            await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: code, retryable: false, finishedAt: now, latencyMs } });
            await tx.aIJob.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: now, leaseExpiresAt: null, errorCode: code } });
            return guard ?? 'input_mismatch';
          }
          // 이벤트·주기·요약은 불변 결과(details), 대용량 Signal·Waveform은 Object Storage(timeSeries*)
          const { timeSeries: _omit, ...details } = g;
          await tx.analysisResult.create({
            data: {
              ...common,
              patientId: row.patientId!,
              analysisType: 'GAIT_ANALYSIS',
              engineKind: res.engine.kind,
              modelName: null,
              modelVersion: null,
              motionSessionId: row.motionSessionId,
              algorithmVersion: g.algorithmVersion,
              captureProtocolVersion: g.captureProtocol.captureProtocolVersion,
              captureView: g.captureProtocol.captureView,
              walkingDirection: g.captureProtocol.walkingDirection,
              walkingMode: g.captureProtocol.walkingMode,
              qualityStatus: g.qualityStatus,
              inputManifestHash: g.inputArtifactHash,
              configurationHash: g.algorithmConfigHash,
              timeSeriesObjectKey: timeSeries?.key ?? null,
              timeSeriesSha256: timeSeries?.sha256 ?? null,
              timeSeriesSizeBytes: timeSeries?.sizeBytes ?? null,
              details: details as unknown as Prisma.InputJsonValue,
            },
          });
        } else if (isTranscriptionJob(row)) {
          const guard = await this.transcriptionSaveGuard(tx, row);
          if (guard) {
            await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: guard.toUpperCase(), retryable: false, finishedAt: now, latencyMs } });
            await tx.aIJob.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: now, leaseExpiresAt: null, errorCode: guard.toUpperCase() } });
            return guard;
          }
          await this.saveTranscription(tx, row, res, common);
        } else if (isNoteJob(row)) {
          const guard = await this.noteSaveGuard(tx, row);
          if (guard) {
            await tx.aIExecution.update({ where: { id: attemptId }, data: { status: 'FAILED', errorCode: guard.toUpperCase(), retryable: false, finishedAt: now, latencyMs } });
            await tx.aIJob.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: now, leaseExpiresAt: null, errorCode: guard.toUpperCase() } });
            return guard;
          }
          await this.saveTherapyNote(tx, row, res, common);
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

  /**
   * STEP 10 저장 직전 재검증(같은 트랜잭션): 동의(FOR SHARE) + 세션·좌표 출처·정의(해시)·측면 일치.
   * 정의 행은 FOR SHARE로 읽어 동시 폐기와 경합하지 않게 한다.
   */
  private async exerciseSaveGuard(tx: Prisma.TransactionClient, row: AIJob, res: AnalysisExecuteResponse): Promise<'consent_revoked' | 'input_mismatch' | null> {
    const types = requiredConsents(row);
    const rows = await tx.$queryRaw<Array<{ consent_type: string }>>`
      SELECT consent_type::text AS consent_type FROM consents
      WHERE organization_id = ${row.organizationId}::uuid AND patient_id = ${row.patientId}::uuid AND status = 'GRANTED'
      FOR SHARE`;
    const granted = new Set(rows.map((r) => r.consent_type));
    if (!types.every((t) => granted.has(t))) return 'consent_revoked';
    const p = exercisePayload(row);
    const e = res.exerciseMotion;
    const session = await tx.motionSession.findFirst({ where: { id: row.motionSessionId!, organizationId: row.organizationId }, select: { inferenceSource: true, status: true, analyzedBodySide: true } });
    const [def] = await tx.$queryRaw<Array<{ configuration_hash: string }>>`
      SELECT configuration_hash FROM exercise_analysis_definitions
      WHERE id = ${p.definitionId ?? null}::uuid AND organization_id = ${row.organizationId}::uuid
      FOR SHARE`;
    if (!session || session.status !== 'COMPLETED' || !e || !def) return 'input_mismatch';
    if (e.motionSessionId !== row.motionSessionId || e.inputSource !== session.inferenceSource) return 'input_mismatch';
    if (e.definitionId !== p.definitionId || e.definitionHash !== def.configuration_hash) return 'input_mismatch';
    if (e.analyzedBodySide !== p.analyzedBodySide || !(await this.exerciseSideStillValid(row, session.analyzedBodySide, tx))) return 'input_mismatch';
    return null;
  }

  /** STEP 11 저장 직전 재검증(같은 트랜잭션): 동의(FOR SHARE) + 세션·좌표 출처 + 고정한 모델 일치 */
  private async classificationSaveGuard(tx: Prisma.TransactionClient, row: AIJob, res: AnalysisExecuteResponse): Promise<'consent_revoked' | 'input_mismatch' | null> {
    const types = requiredConsents(row);
    const rows = await tx.$queryRaw<Array<{ consent_type: string }>>`
      SELECT consent_type::text AS consent_type FROM consents
      WHERE organization_id = ${row.organizationId}::uuid AND patient_id = ${row.patientId}::uuid AND status = 'GRANTED'
      FOR SHARE`;
    const granted = new Set(rows.map((r) => r.consent_type));
    if (!types.every((t) => granted.has(t))) return 'consent_revoked';
    const p = classificationPayload(row);
    const c = res.exerciseClassification;
    const session = await tx.motionSession.findFirst({ where: { id: row.motionSessionId!, organizationId: row.organizationId }, select: { inferenceSource: true, status: true } });
    if (!session || session.status !== 'COMPLETED' || !c) return 'input_mismatch';
    if (c.motionSessionId !== row.motionSessionId || c.inputSource !== session.inferenceSource) return 'input_mismatch';
    if (c.classificationModelId !== p.modelId || c.classificationModelChecksum !== p.modelPackageChecksum) return 'input_mismatch';
    return null;
  }

  /** STEP 12 저장 직전 재검증(같은 트랜잭션): 동의(FOR SHARE) + 세션 상태·좌표 출처·촬영 프로토콜 일치 */
  private async gaitSaveGuard(tx: Prisma.TransactionClient, row: AIJob, res: AnalysisExecuteResponse): Promise<'consent_revoked' | 'input_mismatch' | null> {
    const types = requiredConsents(row);
    const rows = await tx.$queryRaw<Array<{ consent_type: string }>>`
      SELECT consent_type::text AS consent_type FROM consents
      WHERE organization_id = ${row.organizationId}::uuid AND patient_id = ${row.patientId}::uuid AND status = 'GRANTED'
      FOR SHARE`;
    const granted = new Set(rows.map((r) => r.consent_type));
    if (!types.every((t) => granted.has(t))) return 'consent_revoked';
    const g = res.gait;
    const session = await tx.motionSession.findFirst({
      where: { id: row.motionSessionId!, organizationId: row.organizationId },
      select: { inferenceSource: true, status: true, captureView: true, walkingDirection: true, walkingMode: true },
    });
    if (!session || session.status !== 'COMPLETED' || !g) return 'input_mismatch';
    if (g.motionSessionId !== row.motionSessionId || g.inputSource !== session.inferenceSource) return 'input_mismatch';
    const cp = g.captureProtocol;
    if (cp.captureView !== (session.captureView ?? 'UNKNOWN') || cp.walkingDirection !== session.walkingDirection || cp.walkingMode !== session.walkingMode) return 'input_mismatch';
    return null;
  }

  /** STEP 14: STT HTTP Timeout = min(상한, 60초 + 음성 길이 × 3). 길이는 브라우저 보고값 또는 크기 기반 보수적 추정(32 kbit/s) */
  private async sttTimeoutMs(row: AIJob): Promise<number> {
    const p = transcriptionPayload(row);
    const rec = p.recordingId ? await this.prisma.consultationRecording.findFirst({ where: { id: p.recordingId, organizationId: row.organizationId }, select: { clientDurationMs: true, sizeBytes: true } }) : null;
    const byClient = rec?.clientDurationMs ?? 0;
    const bySize = rec?.sizeBytes ? (Number(rec.sizeBytes) * 8) / 32_000 * 1000 : 0;
    const durationMs = Math.max(byClient, Math.min(bySize, this.config.consultationAudioMaxSeconds * 1000));
    // 파일 크기 추정 길이는 소수가 될 수 있다 — 정수 ms로 올림(AbortSignal.timeout은 정수만 허용)
    return Math.ceil(Math.min(this.config.aiSttTimeoutMs, 60_000 + durationMs * 3));
  }

  /**
   * STEP 14 저장 직전 재검증(같은 트랜잭션): 음성 동의 4종(FOR SHARE) + 요청 치료사의 담당 관계(FOR SHARE) + 녹음이 삭제 요청되지 않았는지.
   * 결과 저장 직전에 담당 관계가 끝났거나 동의가 철회되면 저장하지 않는다.
   */
  private async transcriptionSaveGuard(tx: Prisma.TransactionClient, row: AIJob): Promise<'consent_revoked' | 'input_mismatch' | 'care_assignment_ended' | null> {
    const types = requiredConsents(row);
    const rows = await tx.$queryRaw<Array<{ consent_type: string }>>`
      SELECT consent_type::text AS consent_type FROM consents
      WHERE organization_id = ${row.organizationId}::uuid AND patient_id = ${row.patientId}::uuid AND status = 'GRANTED'
      FOR SHARE`;
    const granted = new Set(rows.map((r) => r.consent_type));
    if (!types.every((t) => granted.has(t))) return 'consent_revoked';
    const assign = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT ca.id FROM care_assignments ca JOIN therapists t ON t.id = ca.therapist_id
      WHERE ca.organization_id = ${row.organizationId}::uuid AND ca.patient_id = ${row.patientId}::uuid AND ca.status = 'ACTIVE'
        AND t.membership_id = ${row.requestedByMembershipId}::uuid
      FOR SHARE OF ca`;
    if (assign.length === 0) return 'care_assignment_ended';
    const p = transcriptionPayload(row);
    const [rec] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM consultation_recordings
      WHERE id = ${p.recordingId ?? null}::uuid AND organization_id = ${row.organizationId}::uuid AND deletion_requested_at IS NULL AND audio_deleted_at IS NULL
      FOR UPDATE`;
    if (!rec) return 'input_mismatch';
    return null;
  }

  /**
   * STEP 14 Raw AI Transcript 저장: transcripts(버전 +1) + transcript_segments(불변). AI 결과 행(analysis_results)에는
   * 전사 텍스트를 두지 않고 메타데이터만(삭제 정책 시 텍스트가 남지 않도록). 녹음은 검토 필요(REVIEW_REQUIRED) — 자동 확정 없음.
   */
  private async saveTranscription(tx: Prisma.TransactionClient, row: AIJob, res: AnalysisExecuteResponse, common: Record<string, unknown>): Promise<void> {
    const t = res.transcription!;
    const p = transcriptionPayload(row);
    const { segments, transcriptionText: _text, vadSegments, ...meta } = t;
    await tx.analysisResult.create({
      data: {
        ...(common as Prisma.AnalysisResultUncheckedCreateInput),
        patientId: row.patientId!,
        analysisType: 'TRANSCRIPTION',
        engineKind: res.engine.kind,
        modelName: res.engine.modelName,
        modelVersion: res.engine.modelVersion,
        qualityStatus: t.qualityStatus,
        inputManifestHash: t.audioArtifactHash,
        configurationHash: t.decodingConfigHash,
        details: { ...meta, segmentCount: segments.length, vadSegmentCount: vadSegments.length, textStoredIn: 'transcripts' } as unknown as Prisma.InputJsonValue,
      },
    });
    const last = await tx.transcript.findFirst({ where: { consultationId: row.consultationId! }, orderBy: { version: 'desc' }, select: { version: true } });
    const transcript = await tx.transcript.create({
      data: {
        organizationId: row.organizationId,
        consultationId: row.consultationId!,
        origin: 'STT',
        language: (t.language ?? p.language ?? 'ko').slice(0, 10),
        transcriptText: t.transcriptionText,
        status: 'COMPLETED',
        processingTimeMs: Math.round(t.processingTimeMs),
        version: (last?.version ?? 0) + 1,
        recordingId: p.recordingId!,
        aiJobId: row.id,
        reviewStatus: 'REVIEW_REQUIRED',
        qualityStatus: t.qualityStatus,
        qualityFlags: t.qualityFlags as unknown as Prisma.InputJsonValue,
        modelId: String(t.model.modelId),
        modelRevision: String(t.model.modelRevision),
        decodingConfigHash: t.decodingConfigHash,
        decodingConfig: t.decodingConfig as unknown as Prisma.InputJsonValue,
        sourceArtifactHash: t.audioArtifactHash,
        audioDurationMs: Math.round(t.audioDurationMs),
        speechDurationMs: Math.round(t.speechDurationMs),
        realTimeFactor: t.realTimeFactor,
      },
    });
    if (segments.length) {
      await tx.transcriptSegment.createMany({
        data: segments.map((s) => {
          // DB에는 표시 가능한 값만(음수·역전은 0·시작값으로) — 원본이 불확실하면 TIMESTAMP_UNCERTAIN Flag가 이미 붙어 있다
          const start = Math.max(0, s.startMs ?? 0);
          return {
            organizationId: row.organizationId,
            transcriptId: transcript.id,
            segmentIndex: s.segmentIndex,
            startOffsetMs: start,
            endOffsetMs: Math.max(start, s.endMs ?? start),
            text: s.text,
            speakerLabel: 'UNKNOWN',
            confidence: null,
            avgLogprob: s.avgLogprob,
            noSpeechProb: s.noSpeechProb,
            compressionRatio: s.compressionRatio,
            qualityFlags: s.qualityFlags as unknown as Prisma.InputJsonValue,
            criticalSpans: s.criticalSpans as unknown as Prisma.InputJsonValue,
            words: s.words as unknown as Prisma.InputJsonValue,
          };
        }),
      });
    }
    await tx.consultationRecording.update({ where: { id: p.recordingId! }, data: { status: 'REVIEW_REQUIRED' } });
  }

  /**
   * STEP 15 저장 직전 재검증(같은 트랜잭션): 동의(FOR SHARE) + 요청 치료사 담당 관계(FOR SHARE) +
   * 전사본이 여전히 FINALIZED이고 Revision이 작업 생성 시와 같은지(FOR SHARE — 동시 재검토와 경합 방지).
   */
  private async noteSaveGuard(tx: Prisma.TransactionClient, row: AIJob): Promise<'consent_revoked' | 'input_mismatch' | 'care_assignment_ended' | null> {
    const types = requiredConsents(row);
    const rows = await tx.$queryRaw<Array<{ consent_type: string }>>`
      SELECT consent_type::text AS consent_type FROM consents
      WHERE organization_id = ${row.organizationId}::uuid AND patient_id = ${row.patientId}::uuid AND status = 'GRANTED'
      FOR SHARE`;
    const granted = new Set(rows.map((r) => r.consent_type));
    if (!types.every((t) => granted.has(t))) return 'consent_revoked';
    const assign = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT ca.id FROM care_assignments ca JOIN therapists t ON t.id = ca.therapist_id
      WHERE ca.organization_id = ${row.organizationId}::uuid AND ca.patient_id = ${row.patientId}::uuid AND ca.status = 'ACTIVE'
        AND t.membership_id = ${row.requestedByMembershipId}::uuid
      FOR SHARE OF ca`;
    if (assign.length === 0) return 'care_assignment_ended';
    const p = notePayload(row);
    const [t] = await tx.$queryRaw<Array<{ current_revision: number; review_status: string }>>`
      SELECT current_revision, review_status::text AS review_status FROM transcripts
      WHERE id = ${p.transcriptId ?? null}::uuid AND organization_id = ${row.organizationId}::uuid AND consultation_id = ${row.consultationId}::uuid
      FOR SHARE`;
    if (!t || t.review_status !== 'FINALIZED' || t.current_revision !== p.transcriptRevision) return 'input_mismatch';
    return null;
  }

  /**
   * STEP 15 일지 초안 저장: therapy_notes(PENDING_REVIEW — 자동 확정 없음) + 근거(불변) + Revision 0(AI 초안).
   * analysis_results에는 메타데이터만(일지 본문·전사 원문 없음). 같은 상담의 이전 노트는 바꾸지 않고 parent로만 연결한다.
   */
  private async saveTherapyNote(tx: Prisma.TransactionClient, row: AIJob, res: AnalysisExecuteResponse, common: Record<string, unknown>): Promise<void> {
    const n = res.therapyNote!;
    const p = notePayload(row);
    await tx.analysisResult.create({
      data: {
        ...(common as Prisma.AnalysisResultUncheckedCreateInput),
        patientId: row.patientId!,
        analysisType: 'NOTE_GENERATION',
        engineKind: 'LLM',
        modelName: res.engine.modelName,
        modelVersion: res.engine.modelVersion,
        inputManifestHash: n.inputHash,
        configurationHash: n.generationConfigHash,
        details: {
          provider: n.provider,
          promptVersion: n.promptVersion,
          promptHash: n.promptHash,
          validationSummary: n.validationSummary,
          tokenUsage: n.tokenUsage,
          chunkCount: n.chunkCount,
          textStoredIn: 'therapy_notes',
        } as unknown as Prisma.InputJsonValue,
      },
    });
    const therapist = await tx.therapist.findFirstOrThrow({ where: { organizationId: row.organizationId, membershipId: row.requestedByMembershipId! }, select: { id: true } });
    const last = await tx.therapyNote.findFirst({ where: { organizationId: row.organizationId, consultationId: row.consultationId! }, orderBy: { version: 'desc' }, select: { id: true, version: true } });
    const sections = Object.fromEntries(
      (['subjective', 'objective', 'assessment', 'plan'] as const).map((k) => [
        k,
        { status: n.soap[k].status, items: n.soap[k].items.map((i) => ({ text: i.text, factIds: i.factIds, origin: 'AI', needsReview: i.needsReview })) },
      ]),
    ) as Record<string, Prisma.InputJsonValue>;
    const note = await tx.therapyNote.create({
      data: {
        organizationId: row.organizationId,
        consultationId: row.consultationId!,
        patientId: row.patientId!,
        therapistId: therapist.id,
        transcriptId: p.transcriptId!,
        parentNoteId: last?.id ?? null,
        version: (last?.version ?? 0) + 1,
        subjective: sections.subjective,
        objective: sections.objective,
        assessment: sections.assessment,
        plan: sections.plan,
        status: 'PENDING_REVIEW',
        evidenceReferences: n.facts.flatMap((f) => f.evidence.map((e) => ({ factId: f.factId, segmentIndex: e.segmentIndex }))) as unknown as Prisma.InputJsonValue,
        validationWarnings: { rejectedFacts: n.rejectedFacts, inputFlags: n.inputFlags, warnings: n.warnings } as unknown as Prisma.InputJsonValue,
        promptVersion: n.promptVersion,
        aiJobId: row.id,
        transcriptRevision: n.transcriptRevision,
        inputHash: n.inputHash,
        facts: n.facts as unknown as Prisma.InputJsonValue,
        isMock: n.provider.isMock,
        generationMetadata: {
          providerType: n.provider.providerType,
          modelId: n.provider.modelId,
          upstreamModel: n.provider.upstreamModel,
          modelDigest: n.provider.modelDigest,
          runtimeVersion: n.provider.runtimeVersion,
          promptVersion: n.promptVersion,
          promptHash: n.promptHash,
          generationConfig: n.generationConfig,
          generationConfigHash: n.generationConfigHash,
          chunkCount: n.chunkCount,
          llmCallCount: n.llmCallCount,
          tokenUsage: n.tokenUsage,
          validationSummary: n.validationSummary,
          timings: n.timings,
          warnings: n.warnings,
          engineVersion: n.engineVersion,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    const evidence = n.facts.flatMap((f) =>
      f.evidence.map((e) => ({
        organizationId: row.organizationId,
        noteId: note.id,
        factId: f.factId,
        section: NOTE_SECTION_OF[f.category],
        segmentIndex: e.segmentIndex,
        quote: e.quote.slice(0, 500),
        validationStatus: f.validationStatus,
        validationFlags: f.validationFlags as unknown as Prisma.InputJsonValue,
      })),
    );
    if (evidence.length) await tx.therapyNoteEvidence.createMany({ data: evidence });
    await tx.therapyNoteRevision.create({
      data: { organizationId: row.organizationId, noteId: note.id, version: 0, revisionType: 'AI_GENERATED', sections: sections as unknown as Prisma.InputJsonValue, editedByMembershipId: null },
    });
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
      await this.delegate(row.jobType)?.onFinalFailure(tx, row, c.code);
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
