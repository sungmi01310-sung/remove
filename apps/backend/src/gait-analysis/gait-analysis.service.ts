import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type {
  GaitAnalysisOutput,
  GaitCaptureView,
  GaitComparisonStatus,
  GaitComparisonView,
  GaitCycle,
  GaitEvent,
  GaitMetricComparison,
  GaitQualityStatus,
  GaitResultDetail,
  GaitResultSummary,
  GaitReviewDecision,
  GaitTimeSeries,
  GaitTimeSeriesView,
  WalkingDirection,
  WalkingMode,
} from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { isUniqueViolation } from '../common/errors/domain-errors.js';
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
  walkingDirection: true,
  walkingMode: true,
  algorithmVersion: true,
  configurationHash: true,
  qualityStatus: true,
  details: true,
  engineName: true,
  engineVersion: true,
  timeSeriesObjectKey: true,
  timeSeriesSha256: true,
  timeSeriesSizeBytes: true,
  createdAt: true,
  reviews: { orderBy: { createdAt: 'asc' as const }, select: { id: true, decision: true, note: true, createdAt: true, reviewer: { select: { user: { select: { displayName: true } } } } } },
  publication: { select: { publishedAt: true } },
  motionSession: { select: { startedAt: true } },
} satisfies Prisma.AnalysisResultSelect;
type ResultRow = Prisma.AnalysisResultGetPayload<{ select: typeof RESULT_SELECT }>;
type Analysis = Omit<GaitAnalysisOutput, 'timeSeries'>;

/** 결과 조회·공개 시점의 동의 재확인(좌표 기반 분석 결과) */
const RESULT_CONSENTS = ['AI_PROCESSING', 'LANDMARK_DATA_STORAGE'] as const;
const MAX_TIME_SERIES_BYTES = 64 * 1024 * 1024;
export const GAIT_PAGE_LIMIT_MAX = 50;

const COMPARISON_NOTE =
  '단일 카메라 2D 영상 좌표로 추정한 보행 시간·각도 수치의 차이입니다. 반복 측정 변동성이 평가되지 않았으므로 작은 차이를 의미 있는 변화로 해석하지 않으며, 회복·악화·치료 효과·정상 여부를 뜻하지 않습니다.';

const reviewRequired = () => new AppException('GAIT_REVIEW_REQUIRED', '검토를 마친 보행 분석 결과만 공개할 수 있습니다.', HttpStatus.CONFLICT);
const timeSeriesUnavailable = () => new AppException('GAIT_TIME_SERIES_UNAVAILABLE', '보행 분석 시계열을 불러올 수 없습니다.', HttpStatus.SERVICE_UNAVAILABLE);
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/**
 * STEP 12 보행 분석 결과 — 조회·이벤트·주기·시계열·Waveform·치료사 검토·환자 공개·이전 결과 비교.
 * - 결과(analysis_results)는 불변. 검토·공개는 별도 이력(STEP 09 테이블 재사용)에 추가만 한다.
 * - 치료사: 활성 담당 환자만. 환자: 본인 결과 중 공개된 것만. ADMIN: 역할 가드에서 403(좌표·임상 결과 접근 불가).
 * - 동의(AI_PROCESSING·LANDMARK_DATA_STORAGE)는 조회·시계열·검토·공개 시점에 다시 확인한다(철회 → 404).
 * - 수치는 영상 기반 추정값이며 보행 장애·낙상 위험·정상 여부 판정이 아니다.
 */
@Injectable()
export class GaitAnalysisService {
  private readonly logger = new Logger('GaitAnalysis');

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  async forPatient(ctx: AuthContext, patientId: string, page: number, limit: number, requestId?: string): Promise<{ items: GaitResultSummary[]; page: number; limit: number; total: number }> {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    const where = { organizationId: ctx.organizationId, patientId, analysisType: 'GAIT_ANALYSIS' as const, motionSessionId: { not: null } };
    const [total, rows] = await Promise.all([
      this.prisma.analysisResult.count({ where }),
      this.prisma.analysisResult.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit, select: RESULT_SELECT }),
    ]);
    return { items: rows.map((r) => this.summary(r)), page, limit, total };
  }

  async mine(ctx: AuthContext, page: number, limit: number): Promise<{ items: GaitResultSummary[]; page: number; limit: number; total: number }> {
    if (!ctx.patientId) throw AuthErrors.roleForbidden();
    if (!(await this.consentsActive(ctx.organizationId, ctx.patientId))) return { items: [], page, limit, total: 0 };
    const where = { organizationId: ctx.organizationId, patientId: ctx.patientId, analysisType: 'GAIT_ANALYSIS' as const, motionSessionId: { not: null }, publication: { isNot: null } };
    const [total, rows] = await Promise.all([
      this.prisma.analysisResult.count({ where }),
      this.prisma.analysisResult.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit, select: RESULT_SELECT }),
    ]);
    return { items: rows.map((r) => this.summary(r)), page, limit, total };
  }

  async get(ctx: AuthContext, id: string, requestId?: string): Promise<GaitResultDetail> {
    const r = await this.viewable(ctx, id, requestId);
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'GAIT_ANALYSIS_VIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { part: 'detail', role: ctx.role } });
    return this.detail(r);
  }

  /** 보행 이벤트(확정·거부 후보 모두 — 추정 Proxy) */
  async events(ctx: AuthContext, id: string, requestId?: string): Promise<{ resultId: string; events: GaitEvent[]; note: string }> {
    const r = await this.viewable(ctx, id, requestId);
    return { resultId: r.id, events: this.analysis(r).events, note: 'INITIAL_CONTACT_PROXY·FOOT_OFF_PROXY는 영상 좌표로 추정한 이벤트이며 센서로 측정한 접촉 시각이 아닙니다.' };
  }

  async cycles(ctx: AuthContext, id: string, requestId?: string): Promise<{ resultId: string; cycles: GaitCycle[] }> {
    const r = await this.viewable(ctx, id, requestId);
    return { resultId: r.id, cycles: this.analysis(r).strideSummary.cycles };
  }

  async waveforms(ctx: AuthContext, id: string, requestId?: string): Promise<{ resultId: string; waveformSummary: Analysis['waveformSummary'] }> {
    const r = await this.viewable(ctx, id, requestId);
    return { resultId: r.id, waveformSummary: this.analysis(r).waveformSummary };
  }

  /** 시계열: Object Storage에서 읽어 저장 시 기록한 SHA-256·크기·작업 ID와 대조한 뒤 반환 */
  async timeSeries(ctx: AuthContext, id: string, requestId?: string): Promise<GaitTimeSeriesView> {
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
      this.logger.error({ message: 'gait_time_series_integrity_failed', event: 'ARTIFACT_CHECKSUM_MISMATCH', resultId: r.id });
      throw timeSeriesUnavailable();
    }
    let parsed: { aiJobId?: string; motionSessionId?: string; timeSeries?: GaitTimeSeries };
    try {
      parsed = JSON.parse(gunzipSync(buf, { maxOutputLength: MAX_TIME_SERIES_BYTES }).toString('utf8')) as typeof parsed;
    } catch {
      throw timeSeriesUnavailable();
    }
    if (parsed.aiJobId !== r.aiJobId || parsed.motionSessionId !== r.motionSessionId || !parsed.timeSeries) throw timeSeriesUnavailable();
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'GAIT_ANALYSIS_VIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { part: 'timeSeries', role: ctx.role } });
    return { resultId: r.id, timeSeries: parsed.timeSeries };
  }

  async review(ctx: AuthContext, id: string, decision: GaitReviewDecision, note: string | null, requestId?: string): Promise<GaitResultDetail> {
    const r = await this.load(ctx, id);
    if (!r || ctx.role !== 'THERAPIST' || !(await this.consentsActive(ctx.organizationId, r.patientId))) {
      await this.policy.deny(ctx, id, 'REVIEW_GAIT_RESULT', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
      await tx.analysisResultReview.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, reviewerMembershipId: ctx.membershipId, decision, note } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'GAIT_ANALYSIS_REVIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { decision, hasNote: Boolean(note) } });
    });
    return this.detail((await this.load(ctx, id))!);
  }

  async publish(ctx: AuthContext, id: string, requestId?: string): Promise<GaitResultDetail> {
    const r = await this.load(ctx, id);
    if (!r || ctx.role !== 'THERAPIST') {
      await this.policy.deny(ctx, id, 'PUBLISH_GAIT_RESULT', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    if (r.publication) return this.detail(r); // 멱등
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
        await this.consents.assertActive(ctx.organizationId, r.patientId, [...RESULT_CONSENTS], tx);
        const latest = await tx.analysisResultReview.findFirst({ where: { analysisResultId: r.id }, orderBy: { createdAt: 'desc' }, select: { decision: true } });
        if (latest?.decision !== 'REVIEWED') throw reviewRequired();
        await tx.analysisResultPublication.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, publishedByMembershipId: ctx.membershipId } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'GAIT_ANALYSIS_PUBLISHED', resourceType: 'AnalysisResult', resourceId: r.id });
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
    return this.detail((await this.load(ctx, id))!);
  }

  /** previousId가 없으면 같은 환자의 직전 보행 결과(환자는 공개된 결과만) */
  async compare(ctx: AuthContext, currentId: string, previousId: string | undefined, requestId?: string): Promise<GaitComparisonView> {
    const current = await this.viewable(ctx, currentId, requestId);
    let previous: ResultRow | null;
    if (previousId) {
      previous = await this.viewable(ctx, previousId, requestId);
    } else {
      previous = await this.prisma.analysisResult.findFirst({
        where: {
          organizationId: ctx.organizationId,
          patientId: current.patientId,
          analysisType: 'GAIT_ANALYSIS',
          motionSessionId: { not: null },
          createdAt: { lt: current.createdAt },
          ...(ctx.role === 'PATIENT' ? { publication: { isNot: null } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        select: RESULT_SELECT,
      });
      if (!previous) throw AuthErrors.notFound();
    }
    if (previous.patientId !== current.patientId || previous.id === current.id) throw AuthErrors.notFound();
    return compareGait(this.analysis(previous), this.analysis(current), previous.id, current.id, this.reviewStatus(previous), this.reviewStatus(current));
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
    return this.prisma.analysisResult.findFirst({ where: { id, organizationId: ctx.organizationId, analysisType: 'GAIT_ANALYSIS', motionSessionId: { not: null } }, select: RESULT_SELECT });
  }

  /** 접근 + 동의 재확인. 거부·없음·미공개·동의 철회는 구분하지 않고 404 */
  private async viewable(ctx: AuthContext, id: string, requestId?: string): Promise<ResultRow> {
    const r = await this.load(ctx, id);
    let ok = false;
    if (r && ctx.role === 'THERAPIST') ok = await this.policy.can(ctx, r.patientId, 'VIEW_CLINICAL');
    else if (r && ctx.role === 'PATIENT') ok = r.patientId === ctx.patientId && Boolean(r.publication);
    if (ok && r) ok = await this.consentsActive(ctx.organizationId, r.patientId);
    if (!r || !ok) {
      await this.policy.deny(ctx, id, 'VIEW_GAIT_RESULT', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    return r;
  }

  private analysis(r: ResultRow): Analysis {
    return r.details as unknown as Analysis;
  }

  private reviewStatus(r: ResultRow): GaitResultSummary['reviewStatus'] {
    const last = r.reviews.at(-1);
    return last ? (last.decision as GaitReviewDecision) : 'NOT_REVIEWED';
  }

  private summary(r: ResultRow): GaitResultSummary {
    const a = this.analysis(r);
    const stride = a.strideSummary.bySide;
    return {
      id: r.id,
      aiJobId: r.aiJobId,
      patientId: r.patientId,
      motionSessionId: r.motionSessionId!,
      captureView: (r.captureView ?? a.captureProtocol.captureView) as GaitCaptureView,
      walkingDirection: (r.walkingDirection ?? a.captureProtocol.walkingDirection) as WalkingDirection,
      walkingMode: (r.walkingMode ?? a.captureProtocol.walkingMode) as WalkingMode,
      algorithmVersion: r.algorithmVersion ?? a.algorithmVersion,
      algorithmConfigHash: r.configurationHash ?? a.algorithmConfigHash,
      inputSource: a.inputSource,
      qualityStatus: (r.qualityStatus ?? a.qualityStatus) as GaitQualityStatus,
      estimatedStepCount: a.stepSummary.estimatedStepCount,
      cadenceStepsPerMin: a.cadenceSummary.value,
      meanStepTimeMs: a.cadenceSummary.value !== null ? a.cadenceSummary.meanStepTimeMs : null,
      leftMedianStrideTimeMs: stride.LEFT?.medianStrideTimeMs ?? null,
      rightMedianStrideTimeMs: stride.RIGHT?.medianStrideTimeMs ?? null,
      validCycleCount: a.strideSummary.cycles.filter((c) => c.strideTimeValid).length,
      recordingDurationMs: a.observationSummary.recordingDurationMs,
      reviewStatus: this.reviewStatus(r),
      publication: r.publication ? 'PUBLISHED' : 'PRIVATE',
      createdAt: r.createdAt.toISOString(),
    };
  }

  private detail(r: ResultRow): GaitResultDetail {
    return {
      ...this.summary(r),
      analysis: this.analysis(r),
      engineName: r.engineName,
      engineVersion: r.engineVersion,
      publishedAt: r.publication?.publishedAt.toISOString() ?? null,
      sessionStartedAt: r.motionSession?.startedAt?.toISOString() ?? null,
      timeSeriesAvailable: Boolean(r.timeSeriesObjectKey && r.timeSeriesSha256),
      reviews: r.reviews.map((v) => ({ id: v.id, decision: v.decision as GaitReviewDecision, note: v.note, reviewerName: v.reviewer.user.displayName, createdAt: v.createdAt.toISOString() })),
    };
  }
}

const major = (v: string) => v.split('.')[0];

function kneeRange(a: Analysis, side: 'LEFT' | 'RIGHT'): number | null {
  const by = (a.jointAngleSummary as { bySide?: Record<string, Record<string, { medianObservedRange?: number | null }>> }).bySide;
  return by?.[side]?.KNEE_FLEXION_PROXY_DEG?.medianObservedRange ?? null;
}

/**
 * 이전 보행 결과 비교.
 * - NOT_COMPARABLE: 촬영 방향·진행 방향·보행 모드가 다름, 알고리즘 주 버전이 다름
 * - COMPARISON_LIMITED: 설정 해시·알고리즘 세부 버전·Pose 모델이 다름, 품질 VALID 아님, 검토 제외 포함, 기록 시간 차이(걸음 수)
 * Metric별: 값이 없으면 NOT_COMPARABLE. delta = current − previous — 회복·악화·치료 성공으로 해석하지 않는다.
 */
export function compareGait(prev: Analysis, cur: Analysis, previousId: string, currentId: string, prevReview: string, curReview: string): GaitComparisonView {
  const hard: string[] = [];
  const soft: string[] = [];
  const pc = prev.captureProtocol;
  const cc = cur.captureProtocol;
  if (pc.captureView !== cc.captureView) hard.push('DIFFERENT_CAPTURE_VIEW');
  if (pc.walkingDirection !== cc.walkingDirection) soft.push('DIFFERENT_WALKING_DIRECTION');
  if (pc.walkingMode !== cc.walkingMode) hard.push('DIFFERENT_WALKING_MODE');
  if (major(prev.algorithmVersion) !== major(cur.algorithmVersion)) hard.push('INCOMPATIBLE_ALGORITHM_VERSION');
  else if (prev.algorithmVersion !== cur.algorithmVersion) soft.push('DIFFERENT_ALGORITHM_VERSION');
  if (prev.algorithmConfigHash !== cur.algorithmConfigHash) soft.push('DIFFERENT_PREPROCESSING_CONFIG');
  const pp = prev.inputPoseModelProvenance;
  const cp = cur.inputPoseModelProvenance;
  if (pp.poseModelVariant !== cp.poseModelVariant || pp.poseModelChecksum !== cp.poseModelChecksum) soft.push('DIFFERENT_POSE_MODEL');
  if (prev.qualityStatus !== 'VALID' || cur.qualityStatus !== 'VALID') soft.push('LIMITED_SESSION_QUALITY');
  if (prevReview === 'REJECTED' || curReview === 'REJECTED') soft.push('REJECTED_BY_REVIEW');
  const sessionStatus: GaitComparisonStatus = hard.length ? 'NOT_COMPARABLE' : soft.length ? 'COMPARISON_LIMITED' : 'COMPARABLE';
  const pd = prev.observationSummary.recordingDurationMs;
  const cd = cur.observationSummary.recordingDurationMs;
  const durationDiffers = pd === null || cd === null || Math.abs(pd - cd) > 0.2 * Math.max(pd, cd);

  const sym = (a: Analysis, metric: string) => a.symmetrySummary.find((s) => s.metric === metric)?.symmetryIndexPercent ?? null;
  const pick = (a: Analysis): Record<string, { unit: string; value: number | null }> => ({
    ESTIMATED_STEP_COUNT: { unit: 'count', value: a.stepSummary.estimatedStepCount },
    CADENCE_STEPS_PER_MIN: { unit: 'steps_per_min', value: a.cadenceSummary.value },
    MEAN_STEP_TIME_MS: { unit: 'ms', value: a.cadenceSummary.value !== null ? a.cadenceSummary.meanStepTimeMs : null },
    LEFT_MEDIAN_STRIDE_TIME_MS: { unit: 'ms', value: a.strideSummary.bySide.LEFT?.medianStrideTimeMs ?? null },
    RIGHT_MEDIAN_STRIDE_TIME_MS: { unit: 'ms', value: a.strideSummary.bySide.RIGHT?.medianStrideTimeMs ?? null },
    LEFT_KNEE_FLEXION_PROXY_RANGE_DEG: { unit: 'deg', value: kneeRange(a, 'LEFT') },
    RIGHT_KNEE_FLEXION_PROXY_RANGE_DEG: { unit: 'deg', value: kneeRange(a, 'RIGHT') },
    STEP_TIME_SYMMETRY_INDEX_PERCENT: { unit: 'percent', value: sym(a, 'STEP_TIME_MS') },
    VALID_CYCLE_COUNT: { unit: 'count', value: a.strideSummary.cycles.filter((c) => c.strideTimeValid).length },
    OBSERVED_FPS: { unit: 'fps', value: a.observationSummary.observedFps },
  });
  const p = pick(prev);
  const c = pick(cur);
  const metrics: GaitMetricComparison[] = Object.keys(c).map((code) => {
    const reasons: string[] = [];
    let status: GaitComparisonStatus = sessionStatus;
    const pv = p[code]!.value ?? null;
    const cv = c[code]!.value ?? null;
    if (pv === null || cv === null) {
      reasons.push('VALUE_UNAVAILABLE');
      status = 'NOT_COMPARABLE';
    }
    if (code === 'ESTIMATED_STEP_COUNT' && durationDiffers && status !== 'NOT_COMPARABLE') {
      reasons.push('DIFFERENT_RECORDING_DURATION');
      status = 'COMPARISON_LIMITED';
    }
    const delta = status !== 'NOT_COMPARABLE' && pv !== null && cv !== null ? cv - pv : null;
    return { code, unit: c[code]!.unit, previousValue: pv, currentValue: cv, delta, status, reasons };
  });
  return { previousId, currentId, status: sessionStatus, reasons: [...hard, ...soft, 'CAMERA_POSITION_UNVERIFIED', 'UNCALIBRATED_DISTANCE'], metrics, note: COMPARISON_NOTE };
}
