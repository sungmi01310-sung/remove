import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import {
  EXERCISE_METRICS,
  canonicalJson,
  referenceChecksumPayload,
  validateExerciseDefinitionConfig,
  type AnalyzedBodySide,
  type ExerciseAnalysisCatalogItem,
  type ExerciseAnalysisDefinitionView,
  type ExerciseCaptureView,
  type ExerciseComparisonStatus,
  type ExerciseComparisonView,
  type ExerciseDefinitionConfig,
  type ExerciseMetricComparison,
  type ExerciseMotionAnalysisOutput,
  type ExerciseQualityStatus,
  type ExerciseReferenceMotionView,
  type ExerciseResultDetail,
  type ExerciseResultSummary,
  type ExerciseReviewDecision,
  type ExerciseTimeSeries,
  type ExerciseTimeSeriesView,
  type ExerciseType,
  type ReferenceApprovalStatus,
  type ReferenceMotionSource,
  type ThresholdSource,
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
import { StorageService } from '../storage/storage.service.js';

const RESULT_SELECT = {
  id: true,
  organizationId: true,
  aiJobId: true,
  patientId: true,
  motionSessionId: true,
  captureView: true,
  algorithmVersion: true,
  qualityStatus: true,
  details: true,
  engineName: true,
  engineVersion: true,
  exerciseType: true,
  analyzedBodySide: true,
  exerciseDefinitionId: true,
  referenceMotionId: true,
  timeSeriesObjectKey: true,
  timeSeriesSha256: true,
  timeSeriesSizeBytes: true,
  createdAt: true,
  reviews: { orderBy: { createdAt: 'asc' as const }, select: { id: true, decision: true, note: true, createdAt: true, reviewer: { select: { user: { select: { displayName: true } } } } } },
  publication: { select: { publishedAt: true } },
  motionSession: { select: { startedAt: true } },
} satisfies Prisma.AnalysisResultSelect;
type ResultRow = Prisma.AnalysisResultGetPayload<{ select: typeof RESULT_SELECT }>;

const DEFINITION_SELECT = {
  id: true,
  exerciseTemplateId: true,
  exerciseType: true,
  definitionVersion: true,
  configurationHash: true,
  thresholdSource: true,
  config: true,
  createdAt: true,
  retiredAt: true,
  exerciseTemplate: { select: { name: true, version: true } },
} satisfies Prisma.ExerciseAnalysisDefinitionSelect;
type DefinitionRow = Prisma.ExerciseAnalysisDefinitionGetPayload<{ select: typeof DEFINITION_SELECT }>;

/** 결과 조회·공개 시점의 동의 재확인(좌표 기반 분석 결과) */
const RESULT_CONSENTS = ['AI_PROCESSING', 'LANDMARK_DATA_STORAGE'] as const;
/** 시계열 객체 최대 크기(압축 해제 후) — 엔진 시계열 상한(200,000 프레임)의 여유 범위 */
const MAX_TIME_SERIES_BYTES = 64 * 1024 * 1024;
const SEMVER = /^[0-9]+\.[0-9]+\.[0-9]+$/;

const COMPARISON_NOTE =
  '2D 영상 추정 좌표로 계산한 각도·반복 수치의 차이입니다. 반복 측정 변동성이 평가되지 않았으므로 작은 차이를 의미 있는 변화로 해석하지 않으며, 치료 효과·회복·정상 여부를 뜻하지 않습니다.';

const reviewRequired = () => new AppException('EXERCISE_REVIEW_REQUIRED', '치료사 검토가 끝난 결과만 공개할 수 있습니다.', HttpStatus.CONFLICT);
const timeSeriesUnavailable = () => new AppException('EXERCISE_TIME_SERIES_UNAVAILABLE', '분석 시계열을 불러올 수 없습니다.', HttpStatus.SERVICE_UNAVAILABLE);
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/**
 * STEP 10 운동 동작 분석 — 분석 정의·기준 동작(불변 버전) 관리, 결과 조회·치료사 검토·환자 공개·과거 결과 비교.
 * - 결과(analysis_results)는 불변. 검토·공개는 별도 이력에 추가만 한다(STEP 09 테이블 재사용).
 * - 치료사: 활성 담당 환자만. 환자: 본인 결과 중 공개된 것만. ADMIN: 역할 가드에서 403(좌표·임상 결과 접근 불가).
 * - 동의(AI_PROCESSING·LANDMARK_DATA_STORAGE)는 조회·시계열·공개 시점에 다시 확인한다.
 * - 결과 수치는 진단·정상 판정·점수가 아니다. ExercisePerformance·재활 계획은 수정하지 않는다.
 */
@Injectable()
export class ExerciseAnalysisService {
  private readonly logger = new Logger('ExerciseAnalysis');

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  // ── 지원 운동 목록·분석 정의 ─────────────────────────────

  /** 사용 중 정의가 있는 게시된 운동 버전(촬영 화면 선택지) */
  async catalog(ctx: AuthContext): Promise<ExerciseAnalysisCatalogItem[]> {
    const rows = await this.prisma.exerciseAnalysisDefinition.findMany({
      where: { organizationId: ctx.organizationId, retiredAt: null, exerciseTemplate: { versionStatus: 'PUBLISHED', isActive: true } },
      orderBy: [{ exerciseType: 'asc' }, { createdAt: 'asc' }],
      select: DEFINITION_SELECT,
    });
    return rows.map((d) => {
      const c = d.config as unknown as ExerciseDefinitionConfig;
      return {
        exerciseTemplateId: d.exerciseTemplateId,
        exerciseName: d.exerciseTemplate.name,
        exerciseVersion: d.exerciseTemplate.version,
        exerciseType: d.exerciseType as ExerciseType,
        definitionId: d.id,
        definitionVersion: d.definitionVersion,
        thresholdSource: d.thresholdSource as ThresholdSource,
        supportedSides: c.supportedSides,
        supportedCaptureViews: c.supportedCaptureViews,
        primaryMetric: c.primaryMetric,
        angleConvention: c.angleConvention,
        requiredLandmarks: c.requiredLandmarks,
      };
    });
  }

  async listDefinitions(ctx: AuthContext, exerciseTemplateId?: string): Promise<ExerciseAnalysisDefinitionView[]> {
    const rows = await this.prisma.exerciseAnalysisDefinition.findMany({
      where: { organizationId: ctx.organizationId, ...(exerciseTemplateId ? { exerciseTemplateId } : {}) },
      orderBy: [{ exerciseTemplateId: 'asc' }, { createdAt: 'desc' }],
      take: 200,
      select: DEFINITION_SELECT,
    });
    return rows.map(toDefinitionView);
  }

  async getDefinition(ctx: AuthContext, id: string): Promise<ExerciseAnalysisDefinitionView> {
    const d = await this.prisma.exerciseAnalysisDefinition.findFirst({ where: { id, organizationId: ctx.organizationId }, select: DEFINITION_SELECT });
    if (!d) throw AuthErrors.notFound();
    return toDefinitionView(d);
  }

  /**
   * 치료사 정의 새 버전. 기존 사용 중 정의는 같은 트랜잭션에서 폐기(retired_at)하고, 행 자체는 바꾸지 않는다(불변 버전).
   * 과거 결과는 당시 정의 ID·해시를 그대로 참조한다.
   */
  async createDefinition(ctx: AuthContext, exerciseTemplateId: string, config: unknown, requestId?: string): Promise<ExerciseAnalysisDefinitionView> {
    const errors = validateExerciseDefinitionConfig(config);
    if (errors.length) throw DomainErrors.validation('config', errors.slice(0, 5).join(','));
    const cfg = config as ExerciseDefinitionConfig;
    if (cfg.thresholdSource !== 'THERAPIST_DEFINED_CONFIG') throw DomainErrors.validation('config.thresholdSource', 'must_be_THERAPIST_DEFINED_CONFIG');
    if (!SEMVER.test(cfg.analysisDefinitionVersion)) throw DomainErrors.validation('config.analysisDefinitionVersion', 'semver');
    const template = await this.prisma.exerciseTemplate.findFirst({ where: { id: exerciseTemplateId, organizationId: ctx.organizationId }, select: { id: true, versionStatus: true } });
    if (!template) throw AuthErrors.notFound();
    if (template.versionStatus !== 'PUBLISHED') throw DomainErrors.validation('exerciseTemplateId', 'exercise_version_not_published');
    const configurationHash = sha256(canonicalJson(cfg));
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const active = await tx.exerciseAnalysisDefinition.findFirst({ where: { organizationId: ctx.organizationId, exerciseTemplateId, retiredAt: null }, select: { id: true, exerciseType: true } });
        // 운동 버전의 동작 종류는 바뀌지 않는다(다른 운동이면 새 운동 버전으로 등록)
        if (active && active.exerciseType !== cfg.exerciseType) throw DomainErrors.validation('config.exerciseType', 'differs_from_active_definition');
        if (active) await tx.exerciseAnalysisDefinition.update({ where: { id: active.id }, data: { retiredAt: new Date() } });
        const row = await tx.exerciseAnalysisDefinition.create({
          data: {
            organizationId: ctx.organizationId,
            exerciseTemplateId,
            exerciseType: cfg.exerciseType,
            definitionVersion: cfg.analysisDefinitionVersion,
            schemaVersion: cfg.schemaVersion,
            config: JSON.parse(canonicalJson(cfg)) as Prisma.InputJsonValue,
            configurationHash,
            thresholdSource: cfg.thresholdSource,
            createdByMembershipId: ctx.membershipId,
          },
          select: DEFINITION_SELECT,
        });
        await this.audit.write(tx, {
          ...auditActor(ctx, requestId),
          action: 'EXERCISE_ANALYSIS_DEFINITION_CREATED',
          resourceType: 'ExerciseAnalysisDefinition',
          resourceId: row.id,
          metadata: { exerciseType: cfg.exerciseType, definitionVersion: cfg.analysisDefinitionVersion, retiredPrevious: Boolean(active) },
        });
        return row;
      });
      return toDefinitionView(created);
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new AppException('RESOURCE_CONFLICT', '같은 버전의 분석 정의가 이미 있습니다.', HttpStatus.CONFLICT, [{ field: 'config.analysisDefinitionVersion', reason: 'duplicate' }]);
      }
      throw e;
    }
  }

  // ── 기준 동작(Reference) ─────────────────────────────

  async listReferences(ctx: AuthContext, definitionId?: string): Promise<ExerciseReferenceMotionView[]> {
    const rows = await this.prisma.exerciseReferenceMotion.findMany({
      where: { organizationId: ctx.organizationId, ...(definitionId ? { definitionId } : {}) },
      orderBy: [{ definitionId: 'asc' }, { bodySide: 'asc' }, { captureView: 'asc' }, { referenceVersion: 'desc' }],
      take: 200,
    });
    return rows.map(toReferenceView);
  }

  /**
   * 치료사가 승인한 기준 동작 새 버전(각도 표본 배열). 체크섬은 서버가 계산한다.
   * 표본은 같은 정의의 Primary Metric 각도(0~180°)여야 하며, 측면·촬영 방향은 정의가 지원하는 조합만.
   */
  async createReference(
    ctx: AuthContext,
    input: { definitionId: string; bodySide: AnalyzedBodySide; captureView: ExerciseCaptureView; samplingIntervalMs: number; samples: number[] },
    requestId?: string,
  ): Promise<ExerciseReferenceMotionView> {
    const def = await this.prisma.exerciseAnalysisDefinition.findFirst({ where: { id: input.definitionId, organizationId: ctx.organizationId, retiredAt: null }, select: DEFINITION_SELECT });
    if (!def) throw AuthErrors.notFound();
    const cfg = def.config as unknown as ExerciseDefinitionConfig;
    if (!cfg.supportedSides.includes(input.bodySide)) throw DomainErrors.validation('bodySide', 'side_not_supported');
    if (!cfg.supportedCaptureViews[input.bodySide]?.includes(input.captureView)) throw DomainErrors.validation('captureView', 'view_not_supported_for_side');
    if (!Number.isFinite(input.samplingIntervalMs) || input.samplingIntervalMs <= 0 || input.samplingIntervalMs > 1000) throw DomainErrors.validation('samplingIntervalMs', 'range_0_1000');
    if (input.samples.length < 2 || input.samples.length > 2000) throw DomainErrors.validation('samples', 'length_2_2000');
    if (input.samples.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 180)) throw DomainErrors.validation('samples', 'angle_0_180');
    const metric = EXERCISE_METRICS[def.exerciseType as ExerciseType];
    const checksum = sha256(referenceChecksumPayload(metric.metric, input.samples, input.samplingIntervalMs));
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const last = await tx.exerciseReferenceMotion.findFirst({
          where: { organizationId: ctx.organizationId, exerciseTemplateId: def.exerciseTemplateId, bodySide: input.bodySide, captureView: input.captureView },
          orderBy: { referenceVersion: 'desc' },
          select: { referenceVersion: true },
        });
        const created = await tx.exerciseReferenceMotion.create({
          data: {
            organizationId: ctx.organizationId,
            exerciseTemplateId: def.exerciseTemplateId,
            definitionId: def.id,
            exerciseType: def.exerciseType,
            referenceVersion: (last?.referenceVersion ?? 0) + 1,
            bodySide: input.bodySide,
            captureView: input.captureView,
            angleMetric: metric.metric,
            angleConvention: metric.convention,
            coordinateSystem: 'IMAGE_CARTESIAN_PX',
            samplingIntervalMs: input.samplingIntervalMs,
            samples: input.samples,
            smoothingConfig: cfg.smoothing as unknown as Prisma.InputJsonValue,
            algorithmVersion: '1.0.0',
            source: 'THERAPIST_APPROVED_REFERENCE',
            checksum,
            approvalStatus: 'APPROVED',
            createdByMembershipId: ctx.membershipId,
          },
        });
        await this.audit.write(tx, {
          ...auditActor(ctx, requestId),
          action: 'EXERCISE_REFERENCE_MOTION_CREATED',
          resourceType: 'ExerciseReferenceMotion',
          resourceId: created.id,
          metadata: { exerciseType: def.exerciseType, bodySide: input.bodySide, captureView: input.captureView, sampleCount: input.samples.length },
        });
        return created;
      });
      return toReferenceView(row);
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppException('RESOURCE_CONFLICT', '동시에 같은 기준 동작 버전이 생성되었습니다. 다시 시도해주세요.', HttpStatus.CONFLICT);
      throw e;
    }
  }

  /** 기준 동작 폐기(새 분석에서 자동 선택·지정 불가). 과거 결과의 참조는 유지된다 */
  async retireReference(ctx: AuthContext, id: string, requestId?: string): Promise<ExerciseReferenceMotionView> {
    const ref = await this.prisma.exerciseReferenceMotion.findFirst({ where: { id, organizationId: ctx.organizationId } });
    if (!ref) throw AuthErrors.notFound();
    if (ref.retiredAt) return toReferenceView(ref);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.exerciseReferenceMotion.update({ where: { id }, data: { retiredAt: new Date() } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_REFERENCE_MOTION_RETIRED', resourceType: 'ExerciseReferenceMotion', resourceId: id });
      return updated;
    });
    return toReferenceView(row);
  }

  // ── 결과 ─────────────────────────────────────────

  async forPatient(ctx: AuthContext, patientId: string, requestId?: string): Promise<ExerciseResultSummary[]> {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.analysisResult.findMany({
      where: { organizationId: ctx.organizationId, patientId, analysisType: 'MOTION_ANALYSIS', motionSessionId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: RESULT_SELECT,
    });
    return rows.map((r) => this.summary(r));
  }

  async mine(ctx: AuthContext): Promise<ExerciseResultSummary[]> {
    if (!ctx.patientId) throw AuthErrors.roleForbidden();
    if (!(await this.consentsActive(ctx.organizationId, ctx.patientId))) return [];
    const rows = await this.prisma.analysisResult.findMany({
      where: { organizationId: ctx.organizationId, patientId: ctx.patientId, analysisType: 'MOTION_ANALYSIS', motionSessionId: { not: null }, publication: { isNot: null } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: RESULT_SELECT,
    });
    return rows.map((r) => this.summary(r));
  }

  async get(ctx: AuthContext, id: string, requestId?: string): Promise<ExerciseResultDetail> {
    const r = await this.viewable(ctx, id, requestId);
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'EXERCISE_ANALYSIS_VIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { part: 'detail', role: ctx.role } });
    return this.detail(r);
  }

  /** 반복 목록(결과 상세에 포함된 값과 같다 — 목록 화면용 경량 응답) */
  async repetitions(ctx: AuthContext, id: string, requestId?: string): Promise<ExerciseMotionAnalysisOutput['repetitions']> {
    const r = await this.viewable(ctx, id, requestId);
    return this.analysis(r).repetitions;
  }

  /** 시계열: Object Storage에서 읽어 저장 시 기록한 SHA-256·크기와 대조한 뒤 반환(불일치면 반환하지 않음) */
  async timeSeries(ctx: AuthContext, id: string, requestId?: string): Promise<ExerciseTimeSeriesView> {
    const r = await this.viewable(ctx, id, requestId);
    if (!r.timeSeriesObjectKey || !r.timeSeriesSha256 || !this.storage.configured) throw timeSeriesUnavailable();
    let buf: Buffer;
    try {
      const { body } = await this.storage.getStream(r.timeSeriesObjectKey);
      const parts: Buffer[] = [];
      let total = 0;
      for await (const chunk of body) {
        const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        total += b.length;
        if (total > MAX_TIME_SERIES_BYTES) throw new Error('too large');
        parts.push(b);
      }
      buf = Buffer.concat(parts);
    } catch {
      throw timeSeriesUnavailable();
    }
    if (buf.length !== r.timeSeriesSizeBytes || sha256(buf) !== r.timeSeriesSha256) {
      this.logger.error({ message: 'exercise_time_series_integrity_failed', event: 'ARTIFACT_CHECKSUM_MISMATCH', resultId: r.id });
      throw timeSeriesUnavailable();
    }
    let parsed: { aiJobId?: string; motionSessionId?: string; timeSeries?: ExerciseTimeSeries };
    try {
      parsed = JSON.parse(gunzipSync(buf, { maxOutputLength: MAX_TIME_SERIES_BYTES }).toString('utf8')) as typeof parsed;
    } catch {
      throw timeSeriesUnavailable();
    }
    if (parsed.aiJobId !== r.aiJobId || parsed.motionSessionId !== r.motionSessionId || !parsed.timeSeries) throw timeSeriesUnavailable();
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'EXERCISE_ANALYSIS_VIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { part: 'timeSeries', role: ctx.role } });
    return { resultId: r.id, timeSeries: parsed.timeSeries };
  }

  async review(ctx: AuthContext, id: string, decision: ExerciseReviewDecision, note: string | null, requestId?: string): Promise<ExerciseResultDetail> {
    const r = await this.load(ctx, id);
    // 동의가 철회된 결과는 조회와 같이 검토도 할 수 없다(존재를 숨기는 404)
    if (!r || ctx.role !== 'THERAPIST' || !(await this.consentsActive(ctx.organizationId, r.patientId))) {
      await this.policy.deny(ctx, id, 'REVIEW_EXERCISE_RESULT', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
      await tx.analysisResultReview.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, reviewerMembershipId: ctx.membershipId, decision, note } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_ANALYSIS_REVIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { decision, hasNote: Boolean(note) } });
    });
    return this.detail((await this.load(ctx, id))!);
  }

  async publish(ctx: AuthContext, id: string, requestId?: string): Promise<ExerciseResultDetail> {
    const r = await this.load(ctx, id);
    if (!r || ctx.role !== 'THERAPIST') {
      await this.policy.deny(ctx, id, 'PUBLISH_EXERCISE_RESULT', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    if (r.publication) return this.detail(r); // 멱등
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
        // 공개 시점 동의 재확인(같은 트랜잭션)
        await this.consents.assertActive(ctx.organizationId, r.patientId, [...RESULT_CONSENTS], tx);
        const latest = await tx.analysisResultReview.findFirst({ where: { analysisResultId: r.id }, orderBy: { createdAt: 'desc' }, select: { decision: true } });
        if (latest?.decision !== 'REVIEWED') throw reviewRequired();
        await tx.analysisResultPublication.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, publishedByMembershipId: ctx.membershipId } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'EXERCISE_ANALYSIS_PUBLISHED', resourceType: 'AnalysisResult', resourceId: r.id });
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e; // 동시 공개: 먼저 커밋된 공개 유지
    }
    return this.detail((await this.load(ctx, id))!);
  }

  /** previousId가 없으면 같은 환자·운동·측면의 직전 결과(환자는 공개된 결과만) */
  async compare(ctx: AuthContext, currentId: string, previousId: string | undefined, requestId?: string): Promise<ExerciseComparisonView> {
    const current = await this.viewable(ctx, currentId, requestId);
    let previous: ResultRow | null;
    if (previousId) {
      previous = await this.viewable(ctx, previousId, requestId);
    } else {
      previous = await this.prisma.analysisResult.findFirst({
        where: {
          organizationId: ctx.organizationId,
          patientId: current.patientId,
          analysisType: 'MOTION_ANALYSIS',
          motionSessionId: { not: null },
          exerciseType: current.exerciseType,
          analyzedBodySide: current.analyzedBodySide,
          createdAt: { lt: current.createdAt },
          ...(ctx.role === 'PATIENT' ? { publication: { isNot: null } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        select: RESULT_SELECT,
      });
      if (!previous) throw AuthErrors.notFound();
    }
    if (previous.patientId !== current.patientId || previous.id === current.id) throw AuthErrors.notFound();
    return compareExercise(this.analysis(previous), this.analysis(current), previous.id, current.id, this.reviewStatus(previous), this.reviewStatus(current));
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
      where: { id, organizationId: ctx.organizationId, analysisType: 'MOTION_ANALYSIS', motionSessionId: { not: null } },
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
      await this.policy.deny(ctx, id, 'VIEW_EXERCISE_RESULT', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    return r;
  }

  private analysis(r: ResultRow): Omit<ExerciseMotionAnalysisOutput, 'timeSeries'> {
    return r.details as unknown as Omit<ExerciseMotionAnalysisOutput, 'timeSeries'>;
  }

  private reviewStatus(r: ResultRow): ExerciseResultSummary['reviewStatus'] {
    const last = r.reviews.at(-1);
    return last ? (last.decision as ExerciseReviewDecision) : 'NOT_REVIEWED';
  }

  private summary(r: ResultRow): ExerciseResultSummary {
    const a = this.analysis(r);
    return {
      id: r.id,
      aiJobId: r.aiJobId,
      patientId: r.patientId,
      motionSessionId: r.motionSessionId!,
      exerciseType: (r.exerciseType ?? a.exerciseType) as ExerciseType,
      analyzedBodySide: (r.analyzedBodySide ?? a.analyzedBodySide) as AnalyzedBodySide,
      captureView: (r.captureView ?? a.captureProtocol.captureView) as ExerciseCaptureView,
      algorithmVersion: r.algorithmVersion ?? a.algorithmVersion,
      definitionVersion: a.definitionVersion,
      thresholdSource: a.thresholdSource,
      inputSource: a.inputSource,
      qualityStatus: (r.qualityStatus ?? a.qualityStatus) as ExerciseQualityStatus,
      repetitionCount: a.repetitionSummary.repetitionCount,
      countStatus: a.repetitionSummary.countStatus,
      primaryMetric: a.jointAngleSummary.primaryMetric,
      observedAngleRange: a.movementRangeSummary.smoothed.observedAngleRange,
      referenceComparisonStatus: a.referenceComparison.status,
      reviewStatus: this.reviewStatus(r),
      publication: r.publication ? 'PUBLISHED' : 'PRIVATE',
      createdAt: r.createdAt.toISOString(),
    };
  }

  private detail(r: ResultRow): ExerciseResultDetail {
    return {
      ...this.summary(r),
      analysis: this.analysis(r),
      engineName: r.engineName,
      engineVersion: r.engineVersion,
      publishedAt: r.publication?.publishedAt.toISOString() ?? null,
      sessionStartedAt: r.motionSession?.startedAt?.toISOString() ?? null,
      timeSeriesAvailable: Boolean(r.timeSeriesObjectKey && r.timeSeriesSha256),
      reviews: r.reviews.map((v) => ({ id: v.id, decision: v.decision as ExerciseReviewDecision, note: v.note, reviewerName: v.reviewer.user.displayName, createdAt: v.createdAt.toISOString() })),
    };
  }
}

function toDefinitionView(d: DefinitionRow): ExerciseAnalysisDefinitionView {
  return {
    id: d.id,
    exerciseTemplateId: d.exerciseTemplateId,
    exerciseName: d.exerciseTemplate.name,
    exerciseVersion: d.exerciseTemplate.version,
    exerciseType: d.exerciseType as ExerciseType,
    definitionVersion: d.definitionVersion,
    configurationHash: d.configurationHash,
    thresholdSource: d.thresholdSource as ThresholdSource,
    config: d.config as unknown as ExerciseDefinitionConfig,
    createdAt: d.createdAt.toISOString(),
    retiredAt: d.retiredAt?.toISOString() ?? null,
    active: d.retiredAt === null,
  };
}

function toReferenceView(r: Prisma.ExerciseReferenceMotionGetPayload<object>): ExerciseReferenceMotionView {
  return {
    id: r.id,
    definitionId: r.definitionId,
    exerciseTemplateId: r.exerciseTemplateId,
    exerciseType: r.exerciseType as ExerciseType,
    referenceVersion: r.referenceVersion,
    bodySide: r.bodySide as AnalyzedBodySide,
    captureView: r.captureView as ExerciseCaptureView,
    angleMetric: r.angleMetric,
    samplingIntervalMs: r.samplingIntervalMs,
    samples: r.samples as number[],
    source: r.source as ReferenceMotionSource,
    approvalStatus: r.approvalStatus as ReferenceApprovalStatus,
    checksum: r.checksum,
    createdAt: r.createdAt.toISOString(),
    retiredAt: r.retiredAt?.toISOString() ?? null,
  };
}

const major = (v: string) => v.split('.')[0];

/**
 * 비교 가능 조건:
 * - NOT_COMPARABLE: 운동·측면·촬영 방향·Primary Metric이 다름, 알고리즘 주 버전이 다름
 * - COMPARISON_LIMITED: 분석 정의(임계값) 버전·해시 다름, 알고리즘 세부 버전·Pose 모델 다름, 품질 VALID 아님, 검토 제외 결과 포함
 * Metric별: 값이 없으면 NOT_COMPARABLE. delta = current − previous(수치 차이만 — 개선·악화로 해석하지 않는다).
 */
export function compareExercise(
  prev: Omit<ExerciseMotionAnalysisOutput, 'timeSeries'>,
  cur: Omit<ExerciseMotionAnalysisOutput, 'timeSeries'>,
  previousId: string,
  currentId: string,
  prevReview: string,
  curReview: string,
): ExerciseComparisonView {
  const hard: string[] = [];
  const soft: string[] = [];
  if (prev.exerciseType !== cur.exerciseType) hard.push('DIFFERENT_EXERCISE');
  if (prev.analyzedBodySide !== cur.analyzedBodySide) hard.push('DIFFERENT_BODY_SIDE');
  if (prev.captureProtocol.captureView !== cur.captureProtocol.captureView) hard.push('DIFFERENT_CAPTURE_VIEW');
  if (prev.jointAngleSummary.primaryMetric !== cur.jointAngleSummary.primaryMetric) hard.push('DIFFERENT_METRIC');
  if (major(prev.algorithmVersion) !== major(cur.algorithmVersion)) hard.push('INCOMPATIBLE_ALGORITHM_VERSION');
  else if (prev.algorithmVersion !== cur.algorithmVersion) soft.push('DIFFERENT_ALGORITHM_VERSION');
  if (prev.definitionHash !== cur.definitionHash) soft.push('DIFFERENT_ANALYSIS_DEFINITION');
  if (prev.inputModelProvenance.poseModelVariant !== cur.inputModelProvenance.poseModelVariant || prev.inputModelProvenance.poseModelChecksum !== cur.inputModelProvenance.poseModelChecksum) {
    soft.push('DIFFERENT_POSE_MODEL');
  }
  if (prev.qualityStatus !== 'VALID' || cur.qualityStatus !== 'VALID') soft.push('LIMITED_SESSION_QUALITY');
  if (prevReview === 'REJECTED' || curReview === 'REJECTED') soft.push('REJECTED_BY_REVIEW');
  const sessionStatus: ExerciseComparisonStatus = hard.length ? 'NOT_COMPARABLE' : soft.length ? 'COMPARISON_LIMITED' : 'COMPARABLE';

  type Picked = Record<'REPETITION_COUNT' | 'OBSERVED_ANGLE_RANGE' | 'MAXIMUM_ANGLE' | 'MINIMUM_ANGLE' | 'MEDIAN_REPETITION_DURATION' | 'REFERENCE_MEDIAN_NORMALIZED_DISTANCE', { unit: string; value: number | null }>;
  const pick = (o: Omit<ExerciseMotionAnalysisOutput, 'timeSeries'>): Picked => ({
    REPETITION_COUNT: { unit: 'count', value: o.repetitionSummary.countStatus === 'DETERMINED' ? o.repetitionSummary.repetitionCount : null },
    OBSERVED_ANGLE_RANGE: { unit: 'deg', value: o.movementRangeSummary.smoothed.observedAngleRange },
    MAXIMUM_ANGLE: { unit: 'deg', value: o.movementRangeSummary.smoothed.maximumAngle },
    MINIMUM_ANGLE: { unit: 'deg', value: o.movementRangeSummary.smoothed.minimumAngle },
    MEDIAN_REPETITION_DURATION: { unit: 'ms', value: o.tempoSummary.medianRepetitionDurationMs },
    REFERENCE_MEDIAN_NORMALIZED_DISTANCE: { unit: 'ratio', value: o.referenceComparison.status === 'COMPARED' ? o.referenceComparison.medianNormalizedDistance : null },
  });
  const p = pick(prev);
  const c = pick(cur);
  const metrics: ExerciseMetricComparison[] = (Object.keys(c) as Array<keyof typeof c>).map((code) => {
    const reasons: string[] = [];
    let status: ExerciseComparisonStatus = sessionStatus;
    const pv = p[code].value ?? null;
    const cv = c[code].value ?? null;
    if (pv === null || cv === null) {
      reasons.push('VALUE_UNAVAILABLE');
      status = 'NOT_COMPARABLE';
    }
    if (code === 'REFERENCE_MEDIAN_NORMALIZED_DISTANCE' && status !== 'NOT_COMPARABLE' && prev.referenceComparison.reference?.checksum !== cur.referenceComparison.reference?.checksum) {
      reasons.push('DIFFERENT_REFERENCE');
      status = 'NOT_COMPARABLE';
    }
    const delta = status !== 'NOT_COMPARABLE' && pv !== null && cv !== null ? cv - pv : null;
    return { code, unit: c[code].unit, previousValue: pv, currentValue: cv, delta, status, reasons };
  });
  return { previousId, currentId, status: sessionStatus, reasons: [...hard, ...soft, 'CAMERA_POSITION_UNVERIFIED'], metrics, note: COMPARISON_NOTE };
}
