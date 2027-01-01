import { HttpStatus, Injectable } from '@nestjs/common';
import {
  EXERCISE_TYPES,
  type AnalyzedBodySide,
  type AssignedExerciseMatch,
  type ClassificationClass,
  type ClassificationConfirmationDecision,
  type ClassificationConfirmationView,
  type ClassificationModelEntry,
  type AiEvaluationSummary,
  type ClassificationModelsResponse,
  type ClassificationStatus,
  type CreateClassificationConfirmationRequest,
  type ExerciseClassificationOutput,
  type ExerciseClassificationResultDetail,
  type ExerciseClassificationResultSummary,
  type ExerciseType,
  type WindowPrediction,
} from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { DomainErrors, isUniqueViolation } from '../common/errors/domain-errors.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AiIntegrationService } from '../integrations/ai/ai-integration.service.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';

const CONFIRMATION_SELECT = {
  id: true,
  decision: true,
  predictedExerciseType: true,
  exerciseTemplateId: true,
  exerciseType: true,
  analyzedBodySide: true,
  note: true,
  createdAt: true,
  exerciseTemplate: { select: { name: true } },
  confirmedBy: { select: { user: { select: { displayName: true } } } },
} satisfies Prisma.ExerciseClassificationConfirmationSelect;
type ConfirmationRow = Prisma.ExerciseClassificationConfirmationGetPayload<{ select: typeof CONFIRMATION_SELECT }>;

const RESULT_SELECT = {
  id: true,
  aiJobId: true,
  patientId: true,
  motionSessionId: true,
  captureView: true,
  details: true,
  engineName: true,
  engineVersion: true,
  modelVersion: true,
  classificationModelId: true,
  classificationStatus: true,
  predictedExerciseType: true,
  createdAt: true,
  reviews: { orderBy: { createdAt: 'asc' as const }, select: { id: true, decision: true, note: true, createdAt: true, reviewer: { select: { user: { select: { displayName: true } } } } } },
  publication: { select: { publishedAt: true } },
  motionSession: { select: { startedAt: true, exerciseTemplateId: true } },
  classificationConfirmations: { orderBy: { createdAt: 'asc' as const }, select: CONFIRMATION_SELECT },
} satisfies Prisma.AnalysisResultSelect;
type ResultRow = Prisma.AnalysisResultGetPayload<{ select: typeof RESULT_SELECT }>;

/** 조회·확인·공개 시점의 동의 재확인(좌표 기반 분석 결과) */
const RESULT_CONSENTS = ['AI_PROCESSING', 'LANDMARK_DATA_STORAGE'] as const;
const reviewRequired = () => new AppException('CLASSIFICATION_REVIEW_REQUIRED', '검토를 완료한 분류 결과만 공개할 수 있습니다.', HttpStatus.CONFLICT);
const isExerciseType = (v: unknown): v is ExerciseType => typeof v === 'string' && (EXERCISE_TYPES as readonly string[]).includes(v);

/**
 * STEP 11 운동 종류 분류 결과 — 조회·치료사 확인(운동 선택)·검토·공개, 모델 정보(개인정보 없음).
 * - 결과(analysis_results)는 불변. 확인·검토·공개는 추가만 하는 이력이다.
 * - AI 예측만으로 세션·운동 버전·수행 기록(ExercisePerformance)·재활 계획을 바꾸지 않는다. 확인 결과는 STEP 10 분석 작업 생성에만 쓰인다.
 * - 치료사: 활성 담당 환자만. 환자: 본인 결과 중 공개된 것만. ADMIN: 결과·좌표 접근 불가(모델 정보만).
 * - 점수는 Softmax 출력이며 의료적 확신도·운동 정확도가 아니다.
 */
@Injectable()
export class ExerciseClassificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly audit: AuditService,
    private readonly ai: AiIntegrationService,
  ) {}

  // ── 결과 ─────────────────────────────────────────

  async forPatient(ctx: AuthContext, patientId: string, requestId?: string): Promise<ExerciseClassificationResultSummary[]> {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.analysisResult.findMany({
      where: { organizationId: ctx.organizationId, patientId, analysisType: 'EXERCISE_CLASSIFICATION', motionSessionId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: RESULT_SELECT,
    });
    const assigned = await this.assignedTypes(ctx.organizationId, rows);
    return rows.map((r) => this.summary(r, assigned));
  }

  async mine(ctx: AuthContext): Promise<ExerciseClassificationResultSummary[]> {
    if (!ctx.patientId) throw AuthErrors.roleForbidden();
    if (!(await this.consentsActive(ctx.organizationId, ctx.patientId))) return [];
    const rows = await this.prisma.analysisResult.findMany({
      where: { organizationId: ctx.organizationId, patientId: ctx.patientId, analysisType: 'EXERCISE_CLASSIFICATION', motionSessionId: { not: null }, publication: { isNot: null } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: RESULT_SELECT,
    });
    const assigned = await this.assignedTypes(ctx.organizationId, rows);
    return rows.map((r) => this.summary(r, assigned));
  }

  async get(ctx: AuthContext, id: string, requestId?: string): Promise<ExerciseClassificationResultDetail> {
    const r = await this.viewable(ctx, id, requestId);
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'EXERCISE_CLASSIFICATION_VIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { part: 'detail', role: ctx.role } });
    return this.detail(r, await this.assignedTypes(ctx.organizationId, [r]));
  }

  async windows(ctx: AuthContext, id: string, requestId?: string): Promise<WindowPrediction[]> {
    const r = await this.viewable(ctx, id, requestId);
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'EXERCISE_CLASSIFICATION_VIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { part: 'windows', role: ctx.role } });
    return this.output(r).windowPredictions;
  }

  /**
   * 치료사 확인: 예측 수용(CONFIRMED_PREDICTION) · 다른 운동 선택(MANUAL_SELECTION) · 예측 거부(REJECTED_PREDICTION).
   * 선택한 운동 버전은 사용 중 분석 정의가 측면·촬영 방향을 지원해야 한다(STEP 10 분석에 그대로 쓰이므로).
   */
  async confirm(ctx: AuthContext, id: string, body: CreateClassificationConfirmationRequest, requestId?: string): Promise<ExerciseClassificationResultDetail> {
    const r = await this.load(ctx, id);
    if (!r || ctx.role !== 'THERAPIST' || !(await this.consentsActive(ctx.organizationId, r.patientId))) {
      await this.policy.deny(ctx, id, 'CONFIRM_EXERCISE_CLASSIFICATION', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    const out = this.output(r);
    let exerciseType: ExerciseType | null = null;
    let templateId: string | null = null;
    let side: AnalyzedBodySide | null = null;
    if (body.decision === 'REJECTED_PREDICTION') {
      if (body.exerciseTemplateId || body.analyzedBodySide) throw DomainErrors.validation('decision', 'rejected_prediction_has_no_exercise');
    } else {
      if (!body.exerciseTemplateId || !body.analyzedBodySide) throw DomainErrors.validation('exerciseTemplateId', 'exercise_and_side_required');
      const def = await this.prisma.exerciseAnalysisDefinition.findFirst({
        where: { organizationId: ctx.organizationId, exerciseTemplateId: body.exerciseTemplateId, retiredAt: null, exerciseTemplate: { versionStatus: 'PUBLISHED', isActive: true } },
        select: { exerciseType: true, config: true },
      });
      if (!def || !isExerciseType(def.exerciseType)) throw DomainErrors.validation('exerciseTemplateId', 'no_active_analysis_definition');
      const cfg = (def.config ?? {}) as { supportedSides?: string[]; supportedCaptureViews?: Record<string, string[]> };
      if (!cfg.supportedSides?.includes(body.analyzedBodySide)) throw DomainErrors.validation('analyzedBodySide', 'side_not_supported');
      if (!cfg.supportedCaptureViews?.[body.analyzedBodySide]?.includes(r.captureView ?? 'UNKNOWN')) throw DomainErrors.validation('analyzedBodySide', 'capture_view_not_supported_for_side');
      if (body.decision === 'CONFIRMED_PREDICTION') {
        // 예측 수용은 확정(CLASSIFIED)된 운동 클래스와 같은 종류의 운동만
        if (out.classificationStatus !== 'CLASSIFIED' || out.predictedExerciseType !== def.exerciseType) throw DomainErrors.validation('decision', 'prediction_does_not_match_selected_exercise');
      }
      exerciseType = def.exerciseType;
      templateId = body.exerciseTemplateId;
      side = body.analyzedBodySide;
    }
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
      await this.consents.assertActive(ctx.organizationId, r.patientId, [...RESULT_CONSENTS], tx);
      await tx.exerciseClassificationConfirmation.create({
        data: {
          organizationId: ctx.organizationId,
          analysisResultId: r.id,
          confirmedByMembershipId: ctx.membershipId,
          decision: body.decision,
          predictedExerciseType: out.predictedExerciseType,
          exerciseTemplateId: templateId,
          exerciseType,
          analyzedBodySide: side,
          note: body.note?.trim() || null,
        },
      });
      await this.audit.write(tx, {
        ...auditActor(ctx, requestId),
        action: 'EXERCISE_CLASSIFICATION_CONFIRMED',
        resourceType: 'AnalysisResult',
        resourceId: r.id,
        metadata: { decision: body.decision, predicted: out.predictedExerciseType, selected: exerciseType, hasNote: Boolean(body.note) },
      });
    });
    return this.detail((await this.load(ctx, id))!, await this.assignedTypes(ctx.organizationId, [r]));
  }

  async review(ctx: AuthContext, id: string, decision: 'REVIEWED' | 'REJECTED', note: string | null, requestId?: string): Promise<ExerciseClassificationResultDetail> {
    const r = await this.load(ctx, id);
    if (!r || ctx.role !== 'THERAPIST' || !(await this.consentsActive(ctx.organizationId, r.patientId))) {
      await this.policy.deny(ctx, id, 'REVIEW_EXERCISE_CLASSIFICATION', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
      await tx.analysisResultReview.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, reviewerMembershipId: ctx.membershipId, decision, note } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_CLASSIFICATION_REVIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { decision, hasNote: Boolean(note) } });
    });
    return this.detail((await this.load(ctx, id))!, await this.assignedTypes(ctx.organizationId, [r]));
  }

  async publish(ctx: AuthContext, id: string, requestId?: string): Promise<ExerciseClassificationResultDetail> {
    const r = await this.load(ctx, id);
    if (!r || ctx.role !== 'THERAPIST') {
      await this.policy.deny(ctx, id, 'PUBLISH_EXERCISE_CLASSIFICATION', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    if (!r.publication) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
          await this.consents.assertActive(ctx.organizationId, r.patientId, [...RESULT_CONSENTS], tx);
          const latest = await tx.analysisResultReview.findFirst({ where: { analysisResultId: r.id }, orderBy: { createdAt: 'desc' }, select: { decision: true } });
          if (latest?.decision !== 'REVIEWED') throw reviewRequired();
          await tx.analysisResultPublication.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, publishedByMembershipId: ctx.membershipId } });
          await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_CLASSIFICATION_PUBLISHED', resourceType: 'AnalysisResult', resourceId: r.id });
        });
      } catch (e) {
        if (!isUniqueViolation(e)) throw e; // 동시 공개: 먼저 커밋된 공개 유지
      }
    }
    return this.detail((await this.load(ctx, id))!, await this.assignedTypes(ctx.organizationId, [r]));
  }

  // ── 모델 정보(개인정보 없음 — 모델 파일·경로·학습 데이터 원본은 제공하지 않음) ──

  async models(requestId: string): Promise<ClassificationModelsResponse> {
    try {
      return await this.ai.getClassificationModels(requestId);
    } catch (e) {
      if (!(e instanceof AiServerError)) throw e;
      throw new AppException('MODEL_UNAVAILABLE', '분류 모델 상태를 확인할 수 없습니다. 잠시 후 다시 시도하세요.', HttpStatus.SERVICE_UNAVAILABLE, [{ field: 'model', reason: 'AI_SERVER_UNREACHABLE' }]);
    }
  }

  async evaluations(requestId: string): Promise<AiEvaluationSummary> {
    try {
      return await this.ai.getEvaluationSummary(requestId);
    } catch (e) {
      if (!(e instanceof AiServerError)) throw e;
      throw new AppException('MODEL_UNAVAILABLE', '평가 결과를 불러올 수 없습니다. 잠시 후 다시 시도하세요.', HttpStatus.SERVICE_UNAVAILABLE, [{ field: 'evaluation', reason: 'AI_SERVER_UNREACHABLE' }]);
    }
  }

  async model(version: string, requestId: string): Promise<ClassificationModelEntry> {
    const all = await this.models(requestId);
    const m = all.models.find((x) => x.modelVersion === version || x.modelId === version);
    if (!m) throw AuthErrors.notFound();
    return m;
  }

  // ── 내부 ──

  private async consentsActive(organizationId: string, patientId: string): Promise<boolean> {
    try {
      await this.consents.assertActive(organizationId, patientId, [...RESULT_CONSENTS]);
      return true;
    } catch {
      return false;
    }
  }

  private async load(ctx: AuthContext, id: string): Promise<ResultRow | null> {
    return this.prisma.analysisResult.findFirst({
      where: { id, organizationId: ctx.organizationId, analysisType: 'EXERCISE_CLASSIFICATION', motionSessionId: { not: null } },
      select: RESULT_SELECT,
    });
  }

  /** 접근 + 동의 재확인. 거부·없음·미공개·동의 철회는 구분하지 않고 404 */
  private async viewable(ctx: AuthContext, id: string, requestId?: string): Promise<ResultRow> {
    const r = await this.load(ctx, id);
    let ok = false;
    if (r && ctx.role === 'THERAPIST') ok = await this.policy.can(ctx, r.patientId, 'VIEW_CLINICAL');
    else if (r && ctx.role === 'PATIENT') ok = r.patientId === ctx.patientId && Boolean(r.publication);
    if (ok && r) ok = await this.consentsActive(ctx.organizationId, r.patientId);
    if (!r || !ok) {
      await this.policy.deny(ctx, id, 'VIEW_EXERCISE_CLASSIFICATION', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    return r;
  }

  /** 세션에 이미 지정된 운동(촬영 시 사용자 선택)의 분석 종류 — 예측과 비교만(자동 변경 없음) */
  private async assignedTypes(organizationId: string, rows: ResultRow[]): Promise<Map<string, ExerciseType>> {
    const ids = [...new Set(rows.map((r) => r.motionSession?.exerciseTemplateId).filter((v): v is string => Boolean(v)))];
    if (!ids.length) return new Map();
    const defs = await this.prisma.exerciseAnalysisDefinition.findMany({ where: { organizationId, exerciseTemplateId: { in: ids } }, select: { exerciseTemplateId: true, exerciseType: true }, orderBy: { createdAt: 'asc' } });
    return new Map(defs.filter((d) => isExerciseType(d.exerciseType)).map((d) => [d.exerciseTemplateId, d.exerciseType as ExerciseType]));
  }

  private output(r: ResultRow): ExerciseClassificationOutput {
    return r.details as unknown as ExerciseClassificationOutput;
  }

  private summary(r: ResultRow, assigned: Map<string, ExerciseType>): ExerciseClassificationResultSummary {
    const o = this.output(r);
    const assignedType = r.motionSession?.exerciseTemplateId ? (assigned.get(r.motionSession.exerciseTemplateId) ?? null) : null;
    const predicted = (r.predictedExerciseType ?? null) as ClassificationClass | null;
    let match: AssignedExerciseMatch = 'NOT_CLASSIFIED';
    if (r.classificationStatus === 'CLASSIFIED' && predicted) match = assignedType ? (assignedType === predicted ? 'MATCH' : 'EXERCISE_TYPE_MISMATCH') : 'NO_ASSIGNED_EXERCISE';
    const last = r.reviews.at(-1);
    const conf = r.classificationConfirmations.at(-1);
    return {
      id: r.id,
      aiJobId: r.aiJobId,
      patientId: r.patientId,
      motionSessionId: r.motionSessionId!,
      captureView: r.captureView ?? 'UNKNOWN',
      classificationStatus: r.classificationStatus as ClassificationStatus,
      predictedExerciseType: predicted,
      predictedScore: o.predictedScore,
      modelId: r.classificationModelId ?? o.classificationModelId,
      modelVersion: r.modelVersion,
      modelStatus: o.modelStatus,
      syntheticTrainingOnly: o.trainingDataSource.length > 0 && o.trainingDataSource.every((s) => s === 'SYNTHETIC'),
      assignedExerciseType: assignedType,
      assignedMatch: match,
      latestConfirmation: conf ? toConfirmationView(conf) : null,
      reviewStatus: last ? (last.decision as 'REVIEWED' | 'REJECTED') : 'NOT_REVIEWED',
      publication: r.publication ? 'PUBLISHED' : 'PRIVATE',
      createdAt: r.createdAt.toISOString(),
    };
  }

  private detail(r: ResultRow, assigned: Map<string, ExerciseType>): ExerciseClassificationResultDetail {
    return {
      ...this.summary(r, assigned),
      result: this.output(r),
      engineName: r.engineName,
      engineVersion: r.engineVersion,
      publishedAt: r.publication?.publishedAt.toISOString() ?? null,
      sessionStartedAt: r.motionSession?.startedAt?.toISOString() ?? null,
      confirmations: r.classificationConfirmations.map(toConfirmationView),
      reviews: r.reviews.map((v) => ({ id: v.id, decision: v.decision as 'REVIEWED' | 'REJECTED', note: v.note, reviewerName: v.reviewer.user.displayName, createdAt: v.createdAt.toISOString() })),
    };
  }
}

function toConfirmationView(c: ConfirmationRow): ClassificationConfirmationView {
  return {
    id: c.id,
    decision: c.decision as ClassificationConfirmationDecision,
    predictedExerciseType: (c.predictedExerciseType ?? null) as ClassificationClass | null,
    exerciseTemplateId: c.exerciseTemplateId,
    exerciseName: c.exerciseTemplate?.name ?? null,
    exerciseType: (c.exerciseType ?? null) as ExerciseType | null,
    analyzedBodySide: (c.analyzedBodySide ?? null) as AnalyzedBodySide | null,
    note: c.note,
    confirmedByName: c.confirmedBy.user.displayName,
    createdAt: c.createdAt.toISOString(),
  };
}
