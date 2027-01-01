import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  AI_JOB_ACTIVE_STATUSES,
  IDEMPOTENCY_KEY_PATTERN,
  type AIJobType,
  type AnalysisJobAccepted,
  type AnalysisJobView,
  type AnalysisResultView,
  type ConsentType,
  type ServerPoseResultView,
  EXERCISE_MOTION_ALGORITHM_VERSION,
  GAIT_ALGORITHM_VERSION,
  POSTURE_ALGORITHM_VERSION,
} from '@remove/shared-types';
import { LANDMARK_RESULT_CONSENTS } from '../analysis-results/analysis-result-access.service.js';
import { AuditService, auditActor } from '../audit/audit.service.js';
import { logAnalysisEvent } from '../common/logging/analysis-events.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { AppConfigService } from '../config/app-config.service.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AiIntegrationService } from '../integrations/ai/ai-integration.service.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { OUTBOX_EVENT_AI_JOB_REQUESTED, type AnalysisQueuePayload } from '../queue/queue.constants.js';
import { AiJobErrors } from './ai-job-errors.js';
import type { CreateAnalysisJobDto, CreatePipelineCheckDto, CreatePoseEstimationDto } from './dto/ai-job.dto.js';

type JobRow = Prisma.AIJobGetPayload<{ include: { result: { select: { id: true } }; pipelineCheckResult: { select: { id: true } }; serverPoseResult: { select: { id: true } } } }>;

/** 분석 유형별 필요 동의 (환자 데이터 작업) */
const REQUIRED_CONSENTS: Partial<Record<AIJobType, ConsentType[]>> = {
  // STEP 09: 저장된 좌표(LANDMARK_DATA_STORAGE)로 서버에서 기하 분석
  POSTURE_ANALYSIS: ['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE'],
  // STEP 10: 저장된 좌표로 서버에서 관절 각도·반복 분석
  MOTION_ANALYSIS: ['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE'],
  // STEP 11: 저장된 좌표로 서버 학습 모델이 운동 종류 분류
  EXERCISE_CLASSIFICATION: ['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE'],
  // STEP 12: 저장된 좌표로 서버에서 보행 기하·Signal 분석
  GAIT_ANALYSIS: ['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE'],
  TRANSCRIPTION: ['AUDIO_RECORDING', 'AI_PROCESSING'],
  // STEP 15: 확정 전사본 저장 동의 + 로컬 LLM 일지 초안 생성 동의(음성 동의와 독립 — 음성이 삭제돼도 확정 전사본으로 생성 가능)
  NOTE_GENERATION: ['CONSULTATION_TRANSCRIPT_STORAGE', 'AI_THERAPY_NOTE_GENERATION'],
};

/**
 * 백엔드가 실행 경로(대상 연결·입력 구성·결과 저장)를 구현한 환자 분석 유형.
 * STEP 07 시점에는 없다 — 실제 AI 엔진이 구현되는 STEP(08~)에서 추가한다. 비어 있는 동안 환자 분석 요청은
 * 권한·동의 확인 후 AI_ENGINE_UNAVAILABLE로 거부되며, 가짜 작업·결과를 만들지 않는다.
 */
/** 실제 엔진이 구현·테스트된 환자 분석 유형(STEP 09: POSTURE_ANALYSIS — 좌표 기록 세션 기반) */
export const SUPPORTED_PATIENT_JOB_TYPES: ReadonlySet<AIJobType> = new Set<AIJobType>(['POSTURE_ANALYSIS', 'MOTION_ANALYSIS', 'EXERCISE_CLASSIFICATION', 'GAIT_ANALYSIS']);

const MAX_POINTS = 64;

/** 정렬된 키로 직렬화해 같은 입력은 같은 해시가 되게 한다 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

const postureNotAnalyzable = (reason: string) =>
  new AppException('POSTURE_SESSION_NOT_ANALYZABLE', '자세 분석에 사용할 수 없는 기록입니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'motionSessionId', reason }]);

const exerciseNotAnalyzable = (reason: string) =>
  new AppException('EXERCISE_SESSION_NOT_ANALYZABLE', '운동 동작 분석에 사용할 수 없는 기록입니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'motionSessionId', reason }]);
const exerciseNotSupported = (reason: string) =>
  new AppException('EXERCISE_ANALYSIS_NOT_SUPPORTED', '이 운동·측면·촬영 방향 조합은 동작 분석을 지원하지 않습니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'motionSessionId', reason }]);
const motionAnalysisInProgress = () =>
  new AppException('RESOURCE_CONFLICT', '이미 진행 중인 분석이 있습니다. 완료된 뒤 다시 요청해주세요.', HttpStatus.CONFLICT, [{ field: 'motionSessionId', reason: 'ANALYSIS_IN_PROGRESS' }]);

const gaitNotAnalyzable = (reason: string) =>
  new AppException('GAIT_SESSION_NOT_ANALYZABLE', '보행 분석에 사용할 수 없는 기록입니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'motionSessionId', reason }]);
const gaitProtocolNotSet = () =>
  new AppException('GAIT_PROTOCOL_NOT_SET', '보행 촬영 프로토콜(진행 방향·보행 모드)이 기록되지 않은 세션입니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'motionSessionId', reason: 'WALKING_PROTOCOL_NOT_SET' }]);
const classificationNotAnalyzable = (reason: string) =>
  new AppException('CLASSIFICATION_SESSION_NOT_ANALYZABLE', '운동 분류에 사용할 수 없는 기록입니다.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'motionSessionId', reason }]);
/** 모델 없음·검증 실패·PyTorch 미설치 등(세부 사유 코드 포함, 내부 경로·파일명 없음) */
const modelUnavailable = (reason: string) =>
  new AppException('MODEL_UNAVAILABLE', '운동 분류 모델을 사용할 수 없습니다. 운동을 직접 선택해 주세요.', HttpStatus.UNPROCESSABLE_ENTITY, [{ field: 'analysisType', reason }]);
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * 비동기 AI 작업 API (API 프로세스).
 * - API 프로세스는 Redis/Queue에 직접 쓰지 않는다. AIJob과 OutboxEvent를 같은 트랜잭션에 기록하고 202를 반환한다.
 *   Queue 발행은 Worker 프로세스의 Outbox Publisher가 담당한다(DB 커밋과 Queue 발행의 불일치 방지).
 * - Idempotency-Key: 같은 사용자(Membership)·같은 키·같은 입력이면 기존 작업을 반환, 입력이 다르면 409.
 *   키 원문은 저장하지 않고 Membership과 함께 해시해 저장한다.
 */
@Injectable()
export class AiJobsService {
  private readonly logger = new Logger('AiJobs');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly config: AppConfigService,
    private readonly metrics: MetricsService,
    private readonly ai: AiIntegrationService,
  ) {}

  // ── 생성 ────────────────────────────────────────────

  async createPipelineCheck(ctx: AuthContext, dto: CreatePipelineCheckDto, idempotencyKey: string | undefined, requestId: string): Promise<AnalysisJobAccepted> {
    if (!this.config.devPipelineCheckEnabled) throw AiJobErrors.featureDisabled();
    const points = this.validatePoints(dto.points);
    if (points.length === 0 && !dto.inputFileId) throw DomainErrors.validation('points', 'points_or_inputFileId_required');
    if (dto.inputFileId) await this.assertDiagnosticFile(ctx, dto.inputFileId);

    const inputPayload: Record<string, unknown> = {
      points: points.length ? points : undefined,
      simulation: dto.simulation && dto.simulation.mode !== 'NONE' ? { mode: dto.simulation.mode, delayMs: dto.simulation.delayMs ?? 0 } : undefined,
    };
    return this.createJob(ctx, {
      jobType: 'PIPELINE_CHECK',
      patientId: null,
      inputFileId: dto.inputFileId ?? null,
      inputPayload,
      idempotencyKey,
      requestId,
    });
  }

  /**
   * STEP 08 서버 Pose 진단(POSE_ESTIMATION). 허가된 테스트 이미지(DIAGNOSTIC_TEST)만 입력으로 받는다.
   * 환자 대상이 아니며(patientId 없음) 실시간 카메라 프레임을 서버로 보내는 경로가 아니다.
   */
  async createPoseEstimation(ctx: AuthContext, dto: CreatePoseEstimationDto, idempotencyKey: string | undefined, requestId: string): Promise<AnalysisJobAccepted> {
    if (!this.config.aiPoseEngineEnabled) throw AiJobErrors.featureDisabled();
    await this.assertDiagnosticFile(ctx, dto.inputFileId);
    const file = await this.prisma.mediaAsset.findFirstOrThrow({ where: { id: dto.inputFileId, organizationId: ctx.organizationId }, select: { mimeType: true } });
    if (file.mimeType !== 'image/jpeg' && file.mimeType !== 'image/png') throw AiJobErrors.fileTypeNotAllowed();
    return this.createJob(ctx, { jobType: 'POSE_ESTIMATION', patientId: null, inputFileId: dto.inputFileId, inputPayload: {}, idempotencyKey, requestId });
  }

  async createPatientJob(ctx: AuthContext, dto: CreateAnalysisJobDto, _idempotencyKey: string | undefined, requestId: string): Promise<AnalysisJobAccepted> {
    // 1) 권한: 담당 치료사만(서버 AuthContext·DB 담당 관계 기준) — 거부는 404
    await this.policy.resolve(ctx, dto.patientId, 'WRITE_CLINICAL', requestId);
    // 2) 동의
    await this.consents.assertActive(ctx.organizationId, dto.patientId, REQUIRED_CONSENTS[dto.analysisType] ?? ['AI_PROCESSING']);
    // 3) 엔진: STEP 07에는 환자 데이터 분석 엔진이 없다(가짜 작업을 만들지 않는다).
    //    지원 유형이 추가되는 STEP에서 대상 연결(assessment/motionSession)과 createJob()을 이 위치에 구현한다.
    if (!SUPPORTED_PATIENT_JOB_TYPES.has(dto.analysisType)) throw AiJobErrors.engineUnavailable(dto.analysisType);
    if (dto.analysisType === 'POSTURE_ANALYSIS') return this.createPostureJob(ctx, dto, _idempotencyKey, requestId);
    if (dto.analysisType === 'MOTION_ANALYSIS') return this.createExerciseMotionJob(ctx, dto, _idempotencyKey, requestId);
    if (dto.analysisType === 'EXERCISE_CLASSIFICATION') return this.createClassificationJob(ctx, dto, _idempotencyKey, requestId);
    if (dto.analysisType === 'GAIT_ANALYSIS') return this.createGaitJob(ctx, dto, _idempotencyKey, requestId);
    throw AiJobErrors.engineUnavailable(dto.analysisType); // 방어 코드: 지원 유형의 실행 경로 미구현
  }

  /**
   * STEP 09 자세 분석 작업. 분석 대상(환자·좌표·촬영 메타데이터)은 서버가 세션에서 결정한다.
   * - 완료(COMPLETED)된 POSE_CAPTURE 세션 + 저장된 chunk + 촬영 방향(UNKNOWN 불가)만
   * - 같은 세션·같은 알고리즘 버전의 진행 중/성공 작업이 있으면 그 작업을 돌려준다(중복 결과 방지). reanalyze=true면 새 작업
   */
  private async createPostureJob(ctx: AuthContext, dto: CreateAnalysisJobDto, idempotencyKey: string | undefined, requestId: string): Promise<AnalysisJobAccepted> {
    if (!dto.motionSessionId || dto.assessmentId || dto.inputFileId) throw DomainErrors.validation('motionSessionId', 'posture_requires_motion_session_only');
    const session = await this.prisma.motionSession.findFirst({
      where: { id: dto.motionSessionId, organizationId: ctx.organizationId, patientId: dto.patientId, sessionKind: 'POSE_CAPTURE' },
      select: { id: true, status: true, captureView: true, _count: { select: { seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } } } } } },
    });
    if (!session) throw AuthErrors.notFound();
    if (session.status !== 'COMPLETED') throw postureNotAnalyzable('SESSION_NOT_COMPLETED');
    if (session._count.seriesArtifacts === 0) throw postureNotAnalyzable('NO_STORED_LANDMARKS');
    if (!session.captureView || session.captureView === 'UNKNOWN') throw postureNotAnalyzable('CAPTURE_VIEW_UNKNOWN');
    if (!dto.reanalyze) {
      const existing = await this.prisma.aIJob.findFirst({
        where: { organizationId: ctx.organizationId, motionSessionId: session.id, jobType: 'POSTURE_ANALYSIS', configVersion: POSTURE_ALGORITHM_VERSION, status: { notIn: ['FAILED', 'CANCELLED'] } },
        orderBy: { createdAt: 'desc' },
        include: { result: { select: { id: true } }, pipelineCheckResult: { select: { id: true } }, serverPoseResult: { select: { id: true } } },
      });
      if (existing) return { job: this.toView(existing), replayed: true };
    } else {
      // 세션당 진행 중 분석은 하나(DB 부분 유니크 인덱스) — 재분석은 이전 작업이 끝난 뒤에
      const active = await this.prisma.aIJob.findFirst({ where: { organizationId: ctx.organizationId, motionSessionId: session.id, jobType: 'POSTURE_ANALYSIS', status: { in: [...AI_JOB_ACTIVE_STATUSES] } }, select: { id: true } });
      if (active) throw new AppException('RESOURCE_CONFLICT', '이미 진행 중인 분석이 있습니다. 완료된 뒤 다시 요청해주세요.', HttpStatus.CONFLICT, [{ field: 'motionSessionId', reason: 'ANALYSIS_IN_PROGRESS' }]);
    }
    return this.createJob(ctx, {
      jobType: 'POSTURE_ANALYSIS',
      patientId: dto.patientId,
      inputFileId: null,
      motionSessionId: session.id,
      configVersion: POSTURE_ALGORITHM_VERSION,
      inputPayload: { motionSessionId: session.id, algorithmVersion: POSTURE_ALGORITHM_VERSION, reanalyze: Boolean(dto.reanalyze), nonce: dto.reanalyze ? randomUUID() : undefined },
      idempotencyKey,
      requestId,
    });
  }

  /**
   * STEP 10 운동 동작 분석 작업. 운동·측면·촬영 방향은 세션에 기록된 값(사용자 선택)을 쓰고 서버가 정의·기준을 결정한다.
   * - 완료된 POSE_CAPTURE 세션 + 저장된 chunk + exerciseTemplateId + analyzedBodySide + 촬영 방향(UNKNOWN 불가)
   * - 사용 중(미폐기) 분석 정의가 그 측면·촬영 방향을 지원해야 한다
   * - 기준 동작: 지정값(같은 정의·측면·방향·사용 가능 상태) 또는 자동 선택. 없으면 비교 없이 분석(가짜 비교 없음)
   * - 같은 세션·정의·기준·알고리즘 버전의 진행 중/성공 작업이 있으면 그 작업 반환. reanalyze=true면 새 작업
   * - 세션당 진행 중 MOTION_ANALYSIS는 하나: 사전 확인 + 유니크 위반 모두 409(500으로 새지 않게)
   * - ExercisePerformance·재활 계획은 건드리지 않는다
   */
  private async createExerciseMotionJob(ctx: AuthContext, dto: CreateAnalysisJobDto, idempotencyKey: string | undefined, requestId: string): Promise<AnalysisJobAccepted> {
    if (!dto.motionSessionId || dto.assessmentId || dto.inputFileId) throw DomainErrors.validation('motionSessionId', 'motion_analysis_requires_motion_session_only');
    const session = await this.prisma.motionSession.findFirst({
      where: { id: dto.motionSessionId, organizationId: ctx.organizationId, patientId: dto.patientId, sessionKind: 'POSE_CAPTURE' },
      select: {
        id: true,
        status: true,
        captureView: true,
        exerciseTemplateId: true,
        analyzedBodySide: true,
        _count: { select: { seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } } } } },
      },
    });
    if (!session) throw AuthErrors.notFound();
    if (session.status !== 'COMPLETED') throw exerciseNotAnalyzable('SESSION_NOT_COMPLETED');
    if (session._count.seriesArtifacts === 0) throw exerciseNotAnalyzable('NO_STORED_LANDMARKS');
    // STEP 11: 운동이 지정되지 않은 세션은 치료사가 확인한 분류 결과(추가만 가능한 이력)의 운동·측면을 쓴다.
    //   AI 예측만으로는 지정되지 않으며, 세션 행은 바꾸지 않는다.
    let exerciseTemplateId = session.exerciseTemplateId;
    let analyzedBodySide = session.analyzedBodySide;
    let classificationConfirmationId: string | null = null;
    if (dto.classificationConfirmationId) {
      if (session.exerciseTemplateId) throw DomainErrors.validation('classificationConfirmationId', 'session_already_has_exercise');
      const c = await this.prisma.exerciseClassificationConfirmation.findFirst({
        where: { id: dto.classificationConfirmationId, organizationId: ctx.organizationId, analysisResult: { motionSessionId: session.id, patientId: dto.patientId } },
        select: { id: true, decision: true, exerciseTemplateId: true, analyzedBodySide: true },
      });
      if (!c || c.decision === 'REJECTED_PREDICTION' || !c.exerciseTemplateId) throw DomainErrors.validation('classificationConfirmationId', 'confirmation_not_usable');
      exerciseTemplateId = c.exerciseTemplateId;
      analyzedBodySide = c.analyzedBodySide;
      classificationConfirmationId = c.id;
    }
    if (!exerciseTemplateId) throw exerciseNotAnalyzable('EXERCISE_NOT_SELECTED');
    if (analyzedBodySide !== 'LEFT' && analyzedBodySide !== 'RIGHT') throw exerciseNotAnalyzable('BODY_SIDE_NOT_SELECTED');
    if (!session.captureView || session.captureView === 'UNKNOWN') throw exerciseNotAnalyzable('CAPTURE_VIEW_UNKNOWN');

    const definition = await this.prisma.exerciseAnalysisDefinition.findFirst({
      where: { organizationId: ctx.organizationId, exerciseTemplateId, retiredAt: null },
      select: { id: true, exerciseType: true, config: true },
    });
    if (!definition) throw exerciseNotSupported('NO_ACTIVE_DEFINITION');
    const cfg = (definition.config ?? {}) as { supportedSides?: string[]; supportedCaptureViews?: Record<string, string[]> };
    if (!cfg.supportedSides?.includes(analyzedBodySide)) throw exerciseNotSupported('SIDE_NOT_SUPPORTED');
    if (!cfg.supportedCaptureViews?.[analyzedBodySide]?.includes(session.captureView)) throw exerciseNotSupported('VIEW_NOT_SUPPORTED_FOR_SIDE');

    const usable = { organizationId: ctx.organizationId, definitionId: definition.id, bodySide: analyzedBodySide, captureView: session.captureView, retiredAt: null, approvalStatus: { in: ['APPROVED', 'TECHNICAL_DEMO_ONLY'] } };
    let referenceMotionId: string | null = null;
    if (dto.referenceMotionId) {
      const ref = await this.prisma.exerciseReferenceMotion.findFirst({ where: { ...usable, id: dto.referenceMotionId }, select: { id: true } });
      if (!ref) throw DomainErrors.validation('referenceMotionId', 'reference_not_usable_for_session');
      referenceMotionId = ref.id;
    } else {
      // 승인된 기준 우선, 그다음 기술 데모 기준. 같은 상태면 최신 버전
      const refs = await this.prisma.exerciseReferenceMotion.findMany({ where: usable, select: { id: true, approvalStatus: true, referenceVersion: true }, orderBy: { referenceVersion: 'desc' } });
      referenceMotionId = (refs.find((r) => r.approvalStatus === 'APPROVED') ?? refs[0])?.id ?? null;
    }

    const activeWhere = { organizationId: ctx.organizationId, motionSessionId: session.id, jobType: 'MOTION_ANALYSIS' as const, status: { in: [...AI_JOB_ACTIVE_STATUSES] } };
    if (!dto.reanalyze) {
      const candidates = await this.prisma.aIJob.findMany({
        where: { organizationId: ctx.organizationId, motionSessionId: session.id, jobType: 'MOTION_ANALYSIS', configVersion: EXERCISE_MOTION_ALGORITHM_VERSION, status: { notIn: ['FAILED', 'CANCELLED'] } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { result: { select: { id: true } }, pipelineCheckResult: { select: { id: true } }, serverPoseResult: { select: { id: true } } },
      });
      const same = candidates.find((j) => {
        const p = (j.inputPayload ?? {}) as Record<string, unknown>;
        return p.definitionId === definition.id && (p.referenceMotionId ?? null) === referenceMotionId && p.analyzedBodySide === analyzedBodySide && (p.classificationConfirmationId ?? null) === classificationConfirmationId;
      });
      if (same) return { job: this.toView(same), replayed: true };
    }
    const active = await this.prisma.aIJob.findFirst({ where: activeWhere, select: { id: true } });
    if (active) throw motionAnalysisInProgress();
    try {
      return await this.createJob(ctx, {
        jobType: 'MOTION_ANALYSIS',
        patientId: dto.patientId,
        inputFileId: null,
        motionSessionId: session.id,
        configVersion: EXERCISE_MOTION_ALGORITHM_VERSION,
        inputPayload: {
          motionSessionId: session.id,
          definitionId: definition.id,
          exerciseType: definition.exerciseType,
          referenceMotionId,
          analyzedBodySide,
          classificationConfirmationId,
          algorithmVersion: EXERCISE_MOTION_ALGORITHM_VERSION,
          reanalyze: Boolean(dto.reanalyze),
          nonce: dto.reanalyze ? randomUUID() : undefined,
        },
        idempotencyKey,
        requestId,
      });
    } catch (error) {
      // 동시 요청이 부분 유니크 인덱스(세션당 진행 중 하나)에 걸린 경우
      if (isUniqueViolation(error)) throw motionAnalysisInProgress();
      throw error;
    }
  }

  /**
   * STEP 11 운동 종류 분류 작업. 완료된 좌표 기록 세션만, 서버 설정의 사용 가능 모델을 작업에 고정(pinning)한다.
   * - 모델이 없거나 검증 실패면 422 MODEL_UNAVAILABLE(가짜 결과·랜덤 가중치 없음). 클라이언트는 모델을 지정할 수 없다
   * - 같은 세션·같은 모델(패키지 체크섬)의 진행 중/성공 작업이 있으면 그 작업 반환. reanalyze=true면 새 작업
   * - 세션당 진행 중 분석은 하나(409)
   */
  private async createClassificationJob(ctx: AuthContext, dto: CreateAnalysisJobDto, idempotencyKey: string | undefined, requestId: string): Promise<AnalysisJobAccepted> {
    if (!dto.motionSessionId || dto.assessmentId || dto.inputFileId || dto.referenceMotionId || dto.classificationConfirmationId) throw DomainErrors.validation('motionSessionId', 'classification_requires_motion_session_only');
    const session = await this.prisma.motionSession.findFirst({
      where: { id: dto.motionSessionId, organizationId: ctx.organizationId, patientId: dto.patientId, sessionKind: 'POSE_CAPTURE' },
      select: { id: true, status: true, _count: { select: { seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } } } } } },
    });
    if (!session) throw AuthErrors.notFound();
    if (session.status !== 'COMPLETED') throw classificationNotAnalyzable('SESSION_NOT_COMPLETED');
    if (session._count.seriesArtifacts === 0) throw classificationNotAnalyzable('NO_STORED_LANDMARKS');
    let models;
    try {
      models = await this.ai.getClassificationModels(requestId);
    } catch {
      throw modelUnavailable('AI_SERVER_UNREACHABLE');
    }
    if (!models.available || !models.activeModelId || !models.activePackageChecksum) throw modelUnavailable(models.unavailableReason ?? 'MODEL_UNAVAILABLE');
    const pinned = { modelId: models.activeModelId, modelPackageChecksum: models.activePackageChecksum, modelVersion: models.activeModelVersion, modelStatus: models.activeStatus };
    if (!dto.reanalyze) {
      const candidates = await this.prisma.aIJob.findMany({
        where: { organizationId: ctx.organizationId, motionSessionId: session.id, jobType: 'EXERCISE_CLASSIFICATION', status: { notIn: ['FAILED', 'CANCELLED'] } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: { result: { select: { id: true } }, pipelineCheckResult: { select: { id: true } }, serverPoseResult: { select: { id: true } } },
      });
      const same = candidates.find((j) => ((j.inputPayload ?? {}) as Record<string, unknown>).modelPackageChecksum === pinned.modelPackageChecksum);
      if (same) return { job: this.toView(same), replayed: true };
    }
    const active = await this.prisma.aIJob.findFirst({ where: { organizationId: ctx.organizationId, motionSessionId: session.id, status: { in: [...AI_JOB_ACTIVE_STATUSES] } }, select: { id: true } });
    if (active) throw motionAnalysisInProgress();
    try {
      return await this.createJob(ctx, {
        jobType: 'EXERCISE_CLASSIFICATION',
        patientId: dto.patientId,
        inputFileId: null,
        motionSessionId: session.id,
        configVersion: pinned.modelVersion ?? pinned.modelId.slice(0, 40),
        inputPayload: { motionSessionId: session.id, ...pinned, reanalyze: Boolean(dto.reanalyze), nonce: dto.reanalyze ? randomUUID() : undefined },
        idempotencyKey,
        requestId,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw motionAnalysisInProgress();
      throw error;
    }
  }

  /**
   * STEP 12 보행 분석 작업. 촬영 프로토콜(촬영 방향·진행 방향·보행 모드)은 세션에 기록된 사용자 선택값을 서버가 그대로 쓴다.
   * - 완료된 POSE_CAPTURE 세션 + 저장된 chunk + 보행 프로토콜 기록(walkingDirection·walkingMode)
   * - 프로토콜이 MVP 지원 범위(측면 직선 OVERGROUND)가 아니어도 작업은 만든다 — 엔진이 UNSUPPORTED_PROTOCOL 결과로 기록
   * - STEP 11 분류 모델을 사용하지 않는다(보행은 지원 클래스가 아님)
   * - 같은 세션·같은 알고리즘 버전의 진행 중/성공 작업이 있으면 그 작업 반환. reanalyze=true면 새 작업
   * - 세션당 진행 중 GAIT_ANALYSIS는 하나(409)
   */
  private async createGaitJob(ctx: AuthContext, dto: CreateAnalysisJobDto, idempotencyKey: string | undefined, requestId: string): Promise<AnalysisJobAccepted> {
    if (!dto.motionSessionId || dto.assessmentId || dto.inputFileId || dto.referenceMotionId || dto.classificationConfirmationId) throw DomainErrors.validation('motionSessionId', 'gait_requires_motion_session_only');
    const session = await this.prisma.motionSession.findFirst({
      where: { id: dto.motionSessionId, organizationId: ctx.organizationId, patientId: dto.patientId, sessionKind: 'POSE_CAPTURE' },
      select: { id: true, status: true, walkingDirection: true, walkingMode: true, _count: { select: { seriesArtifacts: { where: { deletedAt: null, batchId: { not: null } } } } } },
    });
    if (!session) throw AuthErrors.notFound();
    if (session.status !== 'COMPLETED') throw gaitNotAnalyzable('SESSION_NOT_COMPLETED');
    if (session._count.seriesArtifacts === 0) throw gaitNotAnalyzable('NO_STORED_LANDMARKS');
    if (!session.walkingDirection || !session.walkingMode) throw gaitProtocolNotSet();
    const where = { organizationId: ctx.organizationId, motionSessionId: session.id, jobType: 'GAIT_ANALYSIS' as const };
    if (!dto.reanalyze) {
      const existing = await this.prisma.aIJob.findFirst({
        where: { ...where, configVersion: GAIT_ALGORITHM_VERSION, status: { notIn: ['FAILED', 'CANCELLED'] } },
        orderBy: { createdAt: 'desc' },
        include: { result: { select: { id: true } }, pipelineCheckResult: { select: { id: true } }, serverPoseResult: { select: { id: true } } },
      });
      if (existing) return { job: this.toView(existing), replayed: true };
    }
    const active = await this.prisma.aIJob.findFirst({ where: { ...where, status: { in: [...AI_JOB_ACTIVE_STATUSES] } }, select: { id: true } });
    if (active) throw motionAnalysisInProgress();
    try {
      return await this.createJob(ctx, {
        jobType: 'GAIT_ANALYSIS',
        patientId: dto.patientId,
        inputFileId: null,
        motionSessionId: session.id,
        configVersion: GAIT_ALGORITHM_VERSION,
        inputPayload: { motionSessionId: session.id, algorithmVersion: GAIT_ALGORITHM_VERSION, reanalyze: Boolean(dto.reanalyze), nonce: dto.reanalyze ? randomUUID() : undefined },
        idempotencyKey,
        requestId,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw motionAnalysisInProgress();
      throw error;
    }
  }

  private validatePoints(points: number[][] | undefined): number[][] {
    if (!points) return [];
    if (points.length > MAX_POINTS) throw DomainErrors.validation('points', 'max_64');
    return points.map((p, i) => {
      if (!Array.isArray(p) || p.length < 2 || p.length > 3) throw DomainErrors.validation(`points.${i}`, 'dimension_2_or_3');
      return p.map((v) => {
        if (typeof v !== 'number' || !Number.isFinite(v) || v < -10 || v > 10) throw DomainErrors.validation(`points.${i}`, 'finite_between_-10_10');
        return v;
      });
    });
  }

  private async assertDiagnosticFile(ctx: AuthContext, fileId: string): Promise<void> {
    const file = await this.prisma.mediaAsset.findFirst({
      where: { id: fileId, organizationId: ctx.organizationId, purpose: 'DIAGNOSTIC_TEST', deletedAt: null },
      select: { status: true, ownerUserId: true },
    });
    if (!file || (file.ownerUserId !== ctx.userId && ctx.role !== 'ADMIN')) throw AuthErrors.notFound();
    if (file.status !== 'READY') throw AiJobErrors.fileNotReady();
  }

  private resolveIdempotency(ctx: AuthContext, key: string | undefined): { stored: string; explicit: boolean } {
    if (key === undefined || key === '') return { stored: `auto:${randomUUID()}`, explicit: false };
    if (!IDEMPOTENCY_KEY_PATTERN.test(key)) throw AiJobErrors.invalidIdempotencyKey();
    return { stored: `idem:${sha256(`${ctx.membershipId}:${key}`)}`.slice(0, 100), explicit: true };
  }

  /**
   * STEP 14 상담 음성 전사 작업(TRANSCRIPTION). 권한·동의·녹음 상태는 ConsultationsService가 확인한 뒤 호출한다.
   * 모델 ID·Revision을 작업 입력에 고정한다(실행 중 다른 모델로 바뀌지 않음). 재전사는 새 작업·새 Raw Transcript.
   */
  async createTranscriptionJob(
    ctx: AuthContext,
    input: { patientId: string; consultationId: string; recordingId: string; fileId: string; modelId: string; modelRevision: string; language: 'ko' | 'en' | 'auto'; domainPrompt: boolean; idempotencyKey: string; requestId: string },
  ): Promise<AnalysisJobAccepted> {
    return this.createJob(ctx, {
      jobType: 'TRANSCRIPTION',
      patientId: input.patientId,
      inputFileId: input.fileId,
      consultationId: input.consultationId,
      configVersion: input.modelRevision.slice(0, 40),
      inputPayload: { recordingId: input.recordingId, consultationId: input.consultationId, modelId: input.modelId, modelRevision: input.modelRevision, language: input.language, domainPrompt: input.domainPrompt },
      idempotencyKey: input.idempotencyKey,
      requestId: input.requestId,
    });
  }

  /**
   * STEP 15 치료 일지 초안 작업(NOTE_GENERATION). 권한·동의·확정 전사본 확인은 TherapyNotesService가 한 뒤 호출한다.
   * 입력 전사본 Revision·입력 해시·모델 ID·Prompt 버전을 고정한다(실행 직전 다시 확인 — 바뀌었으면 실행하지 않음).
   */
  async createNoteGenerationJob(
    ctx: AuthContext,
    input: { patientId: string; consultationId: string; transcriptId: string; transcriptRevision: number; inputHash: string; modelId: string; promptVersion: string; idempotencyKey: string; requestId: string },
  ): Promise<AnalysisJobAccepted> {
    return this.createJob(ctx, {
      jobType: 'NOTE_GENERATION',
      patientId: input.patientId,
      inputFileId: null,
      consultationId: input.consultationId,
      configVersion: input.promptVersion.slice(0, 40),
      inputPayload: {
        consultationId: input.consultationId,
        transcriptId: input.transcriptId,
        transcriptRevision: input.transcriptRevision,
        inputHash: input.inputHash,
        modelId: input.modelId,
        promptVersion: input.promptVersion,
      },
      idempotencyKey: input.idempotencyKey,
      requestId: input.requestId,
    });
  }

  /** STEP 16 지식 작업(문서 처리·재색인·답변). prepare는 작업 생성과 같은 트랜잭션에서 실행한다. 기관별 진행 중 작업 수를 제한한다. */
  async createKnowledgeJob(
    ctx: AuthContext,
    input: {
      jobType: 'KNOWLEDGE_INDEXING' | 'KNOWLEDGE_EMBEDDING_REBUILD' | 'KNOWLEDGE_ANSWER_GENERATION';
      target: { knowledgeDocumentId: string } | { knowledgeQuestionId: string } | { knowledgeIndexId: string };
      inputPayload: Record<string, unknown>;
      idempotencyKey: string | undefined;
      requestId: string;
      prepare?: (tx: Prisma.TransactionClient) => Promise<void>;
    },
  ): Promise<AnalysisJobAccepted> {
    return this.createJob(ctx, {
      ...input,
      patientId: null,
      inputFileId: null,
      // 답변 생성은 한 번에 수 분이 걸리므로 재시도를 한 번만 한다
      maxAttempts: input.jobType === 'KNOWLEDGE_ANSWER_GENERATION' ? Math.min(2, this.config.aiJobMaxAttempts) : undefined,
      prepare: async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`knowledge-jobs:${ctx.organizationId}`}, 0))`;
        const active = await tx.aIJob.count({ where: { organizationId: ctx.organizationId, jobType: input.jobType, status: { in: [...AI_JOB_ACTIVE_STATUSES] } } });
        if (active >= this.config.knowledgeOrgMaxActiveJobs) throw new AppException('KNOWLEDGE_BUSY', '기관에서 진행 중인 작업이 많습니다. 끝난 뒤 다시 시도해 주세요.', HttpStatus.TOO_MANY_REQUESTS);
        await input.prepare?.(tx);
      },
    });
  }

  /** STEP 17 Copilot 실행·재개. prepare에서 실행 상태 변경을 같은 트랜잭션으로 묶는다. Queue에는 작업 ID만 간다. */
  async createAgentJob(
    ctx: AuthContext,
    input: {
      jobType: 'AGENT_WORKFLOW_RUN' | 'AGENT_WORKFLOW_RESUME';
      agentRunId: string;
      patientId: string | null;
      inputPayload: Record<string, unknown>;
      idempotencyKey: string | undefined;
      requestId: string;
      prepare: (tx: Prisma.TransactionClient) => Promise<void>;
    },
  ): Promise<AnalysisJobAccepted> {
    const { agentRunId, ...rest } = input;
    // 중단되면 Checkpoint에서 이어서 하므로 재시도 비용이 작다
    return this.createJob(ctx, { ...rest, inputFileId: null, target: { agentRunId }, maxAttempts: Math.min(3, this.config.aiJobMaxAttempts) });
  }

  /** STEP 19 리포트 PDF. prepare에서 승인(상태 변경)을 같은 트랜잭션으로 묶는다. */
  async createReportJob(ctx: AuthContext, input: { reportVersionId: string; patientId: string; requestId: string; prepare: (tx: Prisma.TransactionClient) => Promise<void> }): Promise<AnalysisJobAccepted> {
    const { reportVersionId, ...rest } = input;
    return this.createJob(ctx, { ...rest, jobType: 'REPORT_GENERATION', idempotencyKey: undefined, inputFileId: null, inputPayload: {}, target: { reportVersionId } });
  }

  private async createJob(
    ctx: AuthContext,
    input: {
      jobType: AIJobType;
      patientId: string | null;
      inputFileId: string | null;
      inputPayload: Record<string, unknown>;
      idempotencyKey: string | undefined;
      requestId: string;
      motionSessionId?: string | null;
      configVersion?: string | null;
      consultationId?: string | null;
      target?: { knowledgeDocumentId?: string; knowledgeQuestionId?: string; knowledgeIndexId?: string; agentRunId?: string; reportVersionId?: string };
      maxAttempts?: number;
      prepare?: (tx: Prisma.TransactionClient) => Promise<void>;
    },
  ): Promise<AnalysisJobAccepted> {
    const idem = this.resolveIdempotency(ctx, input.idempotencyKey);
    const payloadHash = sha256(canonical({ jobType: input.jobType, patientId: input.patientId, inputFileId: input.inputFileId, input: input.inputPayload }));

    if (idem.explicit) {
      const replay = await this.findReplay(ctx, idem.stored, payloadHash);
      if (replay) return replay;
    }

    try {
      const job = await this.prisma.$transaction(async (tx) => {
        await input.prepare?.(tx);
        const created = await tx.aIJob.create({
          data: {
            organizationId: ctx.organizationId,
            requestedByUserId: ctx.userId,
            requestedByMembershipId: ctx.membershipId,
            patientId: input.patientId,
            jobType: input.jobType,
            status: 'PENDING',
            idempotencyKey: idem.stored,
            payloadHash,
            inputPayload: JSON.parse(JSON.stringify(input.inputPayload)) as Prisma.InputJsonValue,
            inputFileId: input.inputFileId,
            motionSessionId: input.motionSessionId ?? null,
            consultationId: input.consultationId ?? null,
            ...input.target,
            configVersion: input.configVersion ?? null,
            maxAttempts: input.maxAttempts ?? this.config.aiJobMaxAttempts,
            requestId: input.requestId.slice(0, 128),
          },
          include: { result: { select: { id: true } }, pipelineCheckResult: { select: { id: true } }, serverPoseResult: { select: { id: true } } },
        });
        const payload: AnalysisQueuePayload = { aiJobId: created.id, organizationId: ctx.organizationId, requestId: input.requestId.slice(0, 128), schemaVersion: '1.0' };
        await tx.outboxEvent.create({
          data: {
            organizationId: ctx.organizationId,
            aggregateType: 'AIJob',
            aggregateId: created.id,
            eventType: OUTBOX_EVENT_AI_JOB_REQUESTED,
            payload: payload as unknown as Prisma.InputJsonValue,
          },
        });
        await this.audit.write(tx, {
          ...auditActor(ctx, input.requestId),
          action: 'AI_JOB_REQUESTED',
          resourceType: 'AIJob',
          resourceId: created.id,
          metadata: { jobType: input.jobType, hasInputFile: Boolean(input.inputFileId) },
        });
        return created;
      });
      this.metrics.aiJobsCreated.inc({ job_type: input.jobType });
      logAnalysisEvent(this.logger, 'log', 'ANALYSIS_REQUESTED', { requestId: input.requestId, jobId: job.id, analysisType: input.jobType, status: 'PENDING' });
      return { job: this.toView(job), replayed: false };
    } catch (error) {
      // 같은 키의 동시 요청: 먼저 커밋된 작업을 반환(또는 입력이 다르면 409)
      if (idem.explicit && isUniqueViolation(error)) {
        const replay = await this.findReplay(ctx, idem.stored, payloadHash);
        if (replay) return replay;
      }
      throw error;
    }
  }

  private async findReplay(ctx: AuthContext, storedKey: string, payloadHash: string): Promise<AnalysisJobAccepted | null> {
    const existing = await this.prisma.aIJob.findUnique({
      where: { organizationId_idempotencyKey: { organizationId: ctx.organizationId, idempotencyKey: storedKey } },
      include: { result: { select: { id: true } }, pipelineCheckResult: { select: { id: true } }, serverPoseResult: { select: { id: true } } },
    });
    if (!existing) return null;
    if (existing.payloadHash !== payloadHash || existing.requestedByUserId !== ctx.userId) throw AiJobErrors.idempotencyReused();
    return { job: this.toView(existing), replayed: true };
  }

  // ── 조회·취소 ───────────────────────────────────────

  /** 작업 접근 검사. 다른 기관·권한 없음은 존재 여부를 숨기고 404 */
  private async loadAccessible(ctx: AuthContext, jobId: string, requestId?: string): Promise<JobRow> {
    const job = await this.prisma.aIJob.findFirst({
      where: { id: jobId, organizationId: ctx.organizationId },
      include: { result: { select: { id: true } }, pipelineCheckResult: { select: { id: true } }, serverPoseResult: { select: { id: true } } },
    });
    if (job && (await this.canAccess(ctx, job))) return job;
    await this.policy.deny(ctx, jobId, 'VIEW_AI_JOB', requestId, 'AIJob');
    throw AuthErrors.notFound();
  }

  private async canAccess(ctx: AuthContext, job: JobRow): Promise<boolean> {
    if (job.jobType === 'PIPELINE_CHECK' || job.jobType === 'POSE_ESTIMATION') {
      // 개발·테스트 진단 작업(합성 연결 검증·허가된 테스트 이미지 Pose): 요청자 본인 또는 같은 기관 ADMIN. 환자 역할에는 노출하지 않는다.
      return ctx.role === 'ADMIN' || (ctx.role === 'THERAPIST' && job.requestedByUserId === ctx.userId);
    }
    if (job.jobType === 'KNOWLEDGE_INDEXING' || job.jobType === 'KNOWLEDGE_EMBEDDING_REBUILD' || job.jobType === 'KNOWLEDGE_ANSWER_GENERATION' || job.jobType === 'AGENT_WORKFLOW_RUN' || job.jobType === 'AGENT_WORKFLOW_RESUME') {
      // STEP 16·17: 작업 상태·취소는 요청자 본인만(내용은 각 기능 API가 따로 확인)
      return job.requestedByUserId === ctx.userId && job.requestedByMembershipId === ctx.membershipId;
    }
    if (!job.patientId) return false;
    return this.policy.can(ctx, job.patientId, 'VIEW_ANALYSIS');
  }

  async get(ctx: AuthContext, jobId: string, requestId?: string): Promise<AnalysisJobView> {
    return this.toView(await this.loadAccessible(ctx, jobId, requestId));
  }

  async listMine(ctx: AuthContext, limit = 20): Promise<AnalysisJobView[]> {
    const rows = await this.prisma.aIJob.findMany({
      where: { organizationId: ctx.organizationId, requestedByUserId: ctx.userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { result: { select: { id: true } }, pipelineCheckResult: { select: { id: true } }, serverPoseResult: { select: { id: true } } },
    });
    return rows.map((r) => this.toView(r));
  }

  async getResult(ctx: AuthContext, jobId: string, requestId?: string): Promise<AnalysisResultView> {
    const job = await this.loadAccessible(ctx, jobId, requestId);
    // 환자 역할: 치료사 검토·공개 흐름(이후 STEP) 전까지 결과를 반환하지 않는다
    if (ctx.role === 'PATIENT') throw AuthErrors.notFound();
    // ADMIN: 환자 임상 분석 결과(측정값)를 보지 않는다(작업 상태만) — STEP 09
    if (ctx.role === 'ADMIN' && job.patientId) throw AuthErrors.roleForbidden();
    if (job.status !== 'SUCCEEDED') throw AiJobErrors.resultNotReady();
    // 서버 Pose 진단 결과는 좌표 형식이 달라 전용 조회(getPoseResult)로만 제공한다
    if (job.jobType === 'POSE_ESTIMATION') throw AuthErrors.notFound();
    if (job.jobType === 'PIPELINE_CHECK') {
      const r = await this.prisma.pipelineCheckResult.findFirst({ where: { aiJobId: job.id, organizationId: ctx.organizationId } });
      if (!r) throw AiJobErrors.resultNotReady();
      await this.audit.record({ ...auditActor(ctx, requestId), action: 'AI_RESULT_VIEWED', resourceType: 'PipelineCheckResult', resourceId: r.id, metadata: { jobType: job.jobType } });
      return {
        id: r.id,
        aiJobId: r.aiJobId,
        analysisType: 'PIPELINE_CHECK',
        resultSource: 'SYNTHETIC_TEST',
        engineName: r.engineName,
        engineVersion: r.engineVersion,
        engineKind: 'NUMERIC_CHECK',
        modelName: null,
        modelVersion: null,
        device: r.device as AnalysisResultView['device'],
        metrics: r.metrics as unknown as AnalysisResultView['metrics'],
        qualityFlags: r.qualityFlags as unknown as string[],
        warnings: r.warnings as unknown as string[],
        inferenceDurationMs: r.inferenceDurationMs,
        totalProcessingDurationMs: r.totalProcessingDurationMs,
        reviewStatus: null,
        createdAt: r.createdAt.toISOString(),
      };
    }
    const result = await this.prisma.analysisResult.findFirst({ where: { aiJobId: job.id, organizationId: ctx.organizationId } });
    if (!result) throw AiJobErrors.resultNotReady();
    // 좌표로 계산한 결과는 결과 조회 API와 같은 동의가 있어야 한다(철회 → 404)
    if (result.motionSessionId) {
      for (const c of LANDMARK_RESULT_CONSENTS) {
        if (await this.consents.hasActive(ctx.organizationId, result.patientId, c)) continue;
        await this.policy.deny(ctx, result.id, 'VIEW_ANALYSIS_RESULT', requestId, 'AnalysisResult');
        throw AuthErrors.notFound();
      }
    }
    await this.audit.record({
      ...auditActor(ctx, requestId),
      action: 'AI_RESULT_VIEWED',
      resourceType: 'AnalysisResult',
      resourceId: result.id,
      metadata: { jobType: job.jobType },
    });
    return {
      id: result.id,
      aiJobId: result.aiJobId,
      analysisType: result.analysisType,
      resultSource: 'PATIENT_DATA',
      engineName: result.engineName,
      engineVersion: result.engineVersion,
      engineKind: result.engineKind as AnalysisResultView['engineKind'],
      modelName: result.modelName,
      modelVersion: result.modelVersion,
      device: null,
      metrics: result.metrics as unknown as AnalysisResultView['metrics'],
      qualityFlags: result.qualityFlags as unknown as string[],
      warnings: result.warnings as unknown as string[],
      inferenceDurationMs: result.inferenceDurationMs,
      totalProcessingDurationMs: result.totalProcessingDurationMs,
      reviewStatus: result.reviewStatus,
      createdAt: result.createdAt.toISOString(),
    };
  }

  async getPoseResult(ctx: AuthContext, jobId: string, requestId?: string): Promise<ServerPoseResultView> {
    const job = await this.loadAccessible(ctx, jobId, requestId);
    if (job.jobType !== 'POSE_ESTIMATION') throw AuthErrors.notFound();
    if (job.status !== 'SUCCEEDED') throw AiJobErrors.resultNotReady();
    const r = await this.prisma.serverPoseResult.findFirst({ where: { aiJobId: job.id, organizationId: ctx.organizationId } });
    if (!r) throw AiJobErrors.resultNotReady();
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'AI_RESULT_VIEWED', resourceType: 'ServerPoseResult', resourceId: r.id, metadata: { jobType: job.jobType } });
    return {
      id: r.id,
      aiJobId: r.aiJobId,
      source: 'SERVER_MODEL',
      modelName: r.modelName,
      modelVariant: r.modelVariant as ServerPoseResultView['modelVariant'],
      modelVersion: r.modelFileVersion,
      modelChecksum: r.modelChecksum,
      sdkVersion: r.sdkVersion,
      frameWidth: r.frameWidth,
      frameHeight: r.frameHeight,
      detectedPoseCount: r.detectedPoseCount,
      normalized: (r.normalizedLandmarks as ServerPoseResultView['normalized']) ?? null,
      world: (r.worldLandmarks as ServerPoseResultView['world']) ?? null,
      qualityFlags: r.qualityFlags as unknown as ServerPoseResultView['qualityFlags'],
      inferenceDurationMs: r.inferenceDurationMs,
      createdAt: r.createdAt.toISOString(),
    };
  }

  /**
   * 취소.
   * - PENDING/QUEUED/RETRYING: 즉시 CANCELLED. Queue에 남은 작업은 Worker가 꺼낸 뒤 상태를 보고 건너뛴다.
   * - RUNNING: CANCEL_REQUESTED. Worker가 진행 중 HTTP 요청을 중단하고 CANCELLED로 전환하며, 늦게 도착한 결과는 버린다.
   * - 이미 취소 요청/취소됨: 멱등(현재 상태 반환). 종료(SUCCEEDED/FAILED): 409.
   */
  async cancel(ctx: AuthContext, jobId: string, requestId?: string): Promise<AnalysisJobView> {
    const job = await this.loadAccessible(ctx, jobId, requestId);
    if (job.jobType !== 'PIPELINE_CHECK' && job.jobType !== 'POSE_ESTIMATION' && job.patientId && !(await this.policy.can(ctx, job.patientId, 'WRITE_CLINICAL'))) {
      await this.policy.deny(ctx, jobId, 'CANCEL_AI_JOB', requestId, 'AIJob');
      throw AuthErrors.notFound();
    }
    if (job.status === 'CANCELLED' || job.status === 'CANCEL_REQUESTED') return this.toView(job);
    if (!AI_JOB_ACTIVE_STATUSES.includes(job.status)) throw AiJobErrors.notCancellable();

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const immediate = await tx.aIJob.updateMany({
        where: { id: job.id, status: { in: ['PENDING', 'QUEUED', 'RETRYING'] } },
        data: { status: 'CANCELLED', cancelRequestedAt: now, cancelledAt: now, finishedAt: now, leaseExpiresAt: null },
      });
      if (immediate.count === 0) {
        const running = await tx.aIJob.updateMany({
          where: { id: job.id, status: 'RUNNING' },
          data: { status: 'CANCEL_REQUESTED', cancelRequestedAt: now },
        });
        if (running.count === 0) {
          // 그 사이 상태가 바뀜(종료 또는 다른 취소 요청)
          const current = await tx.aIJob.findUniqueOrThrow({ where: { id: job.id }, select: { status: true } });
          if (current.status !== 'CANCELLED' && current.status !== 'CANCEL_REQUESTED') throw AiJobErrors.notCancellable();
        }
      }
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'AI_JOB_CANCEL_REQUESTED',
        resourceType: 'AIJob',
        resourceId: job.id,
        metadata: { jobType: job.jobType, fromStatus: job.status },
      });
      return tx.aIJob.findUniqueOrThrow({ where: { id: job.id }, include: { result: { select: { id: true } }, pipelineCheckResult: { select: { id: true } }, serverPoseResult: { select: { id: true } } } });
    });
    if (updated.status === 'CANCELLED') this.metrics.recordOutcome(updated.jobType, 'cancelled');
    return this.toView(updated);
  }

  toView(job: JobRow): AnalysisJobView {
    return {
      id: job.id,
      jobType: job.jobType,
      status: job.status,
      progress: job.progress,
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
      patientId: job.patientId,
      inputFileId: job.inputFileId,
      createdAt: job.createdAt.toISOString(),
      queuedAt: iso(job.queuedAt),
      startedAt: iso(job.startedAt),
      finishedAt: iso(job.finishedAt),
      cancelRequestedAt: iso(job.cancelRequestedAt),
      cancelledAt: iso(job.cancelledAt),
      error: job.status === 'FAILED' && job.errorCode ? { code: job.errorCode, retryable: false } : null,
      resultAvailable: job.status === 'SUCCEEDED' && Boolean(job.result ?? job.pipelineCheckResult ?? job.serverPoseResult),
    };
  }
}
