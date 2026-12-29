import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  ComparisonStatus,
  PostureAnalysisOutput,
  PostureComparisonView,
  PostureMetricComparison,
  PostureResultDetail,
  PostureResultSummary,
  PostureReviewDecision,
  SessionQualityStatus,
} from '@remove/shared-types';
import { AuditService, auditActor } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { isUniqueViolation } from '../common/errors/domain-errors.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

const RESULT_SELECT = {
  id: true,
  organizationId: true,
  aiJobId: true,
  patientId: true,
  motionSessionId: true,
  captureView: true,
  captureProtocolVersion: true,
  algorithmVersion: true,
  qualityStatus: true,
  metrics: true,
  details: true,
  engineName: true,
  engineVersion: true,
  createdAt: true,
  reviews: { orderBy: { createdAt: 'asc' as const }, select: { id: true, decision: true, note: true, createdAt: true, reviewer: { select: { user: { select: { displayName: true } } } } } },
  publication: { select: { publishedAt: true } },
  motionSession: { select: { startedAt: true } },
} satisfies Prisma.AnalysisResultSelect;
type ResultRow = Prisma.AnalysisResultGetPayload<{ select: typeof RESULT_SELECT }>;

const COMPARISON_NOTE =
  '영상 기준 측정값의 수치 차이입니다. 반복 측정 변동성이 평가되지 않았으므로 작은 차이를 의미 있는 변화로 해석하지 않으며, 치료 효과·회복·정상 여부를 뜻하지 않습니다.';

const reviewRequired = () => new AppException('POSTURE_REVIEW_REQUIRED', '치료사 검토가 끝난 결과만 공개할 수 있습니다.', HttpStatus.CONFLICT);

/**
 * STEP 09 자세 측정 결과 — 조회·치료사 검토·환자 공개·과거 결과 비교.
 * - 결과(analysis_results)는 불변. 검토·공개는 별도 이력(analysis_result_reviews·publications)에 추가만 한다.
 * - 치료사: 활성 담당 환자만(VIEW_CLINICAL / WRITE_CLINICAL). 환자: 본인 결과 중 공개된 것만. ADMIN: 역할 가드에서 403.
 * - 검토 완료는 임상적 유효성 인증이 아니다. 비교는 수치 차이만 제공하고 의료적 해석을 만들지 않는다.
 */
@Injectable()
export class PostureResultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly audit: AuditService,
  ) {}

  async forPatient(ctx: AuthContext, patientId: string, requestId?: string): Promise<PostureResultSummary[]> {
    await this.policy.assert(ctx, patientId, 'VIEW_CLINICAL', requestId);
    const rows = await this.prisma.analysisResult.findMany({
      where: { organizationId: ctx.organizationId, patientId, analysisType: 'POSTURE_ANALYSIS', motionSessionId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: RESULT_SELECT,
    });
    return rows.map((r) => this.summary(r));
  }

  async mine(ctx: AuthContext): Promise<PostureResultSummary[]> {
    if (!ctx.patientId) throw AuthErrors.roleForbidden();
    const rows = await this.prisma.analysisResult.findMany({
      where: { organizationId: ctx.organizationId, patientId: ctx.patientId, analysisType: 'POSTURE_ANALYSIS', motionSessionId: { not: null }, publication: { isNot: null } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: RESULT_SELECT,
    });
    return rows.map((r) => this.summary(r));
  }

  async get(ctx: AuthContext, id: string, requestId?: string): Promise<PostureResultDetail> {
    const r = await this.viewable(ctx, id, requestId);
    await this.audit.record({ ...auditActor(ctx, requestId), action: 'AI_RESULT_VIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { jobType: 'POSTURE_ANALYSIS', role: ctx.role } });
    return this.detail(r);
  }

  async review(ctx: AuthContext, id: string, decision: PostureReviewDecision, note: string | null, requestId?: string): Promise<PostureResultDetail> {
    const r = await this.load(ctx, id);
    if (!r || ctx.role !== 'THERAPIST') {
      await this.policy.deny(ctx, id, 'REVIEW_POSTURE_RESULT', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    await this.prisma.$transaction(async (tx) => {
      await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
      await tx.analysisResultReview.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, reviewerMembershipId: ctx.membershipId, decision, note } });
      await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'POSTURE_RESULT_REVIEWED', resourceType: 'AnalysisResult', resourceId: r.id, metadata: { decision, hasNote: Boolean(note) } });
    });
    return this.detail((await this.load(ctx, id))!);
  }

  async publish(ctx: AuthContext, id: string, requestId?: string): Promise<PostureResultDetail> {
    const r = await this.load(ctx, id);
    if (!r || ctx.role !== 'THERAPIST') {
      await this.policy.deny(ctx, id, 'PUBLISH_POSTURE_RESULT', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    if (r.publication) return this.detail(r); // 멱등
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.policy.lockForWrite(tx, ctx, r.patientId, 'WRITE_CLINICAL');
        const latest = await tx.analysisResultReview.findFirst({ where: { analysisResultId: r.id }, orderBy: { createdAt: 'desc' }, select: { decision: true } });
        if (latest?.decision !== 'REVIEWED') throw reviewRequired();
        await tx.analysisResultPublication.create({ data: { organizationId: ctx.organizationId, analysisResultId: r.id, publishedByMembershipId: ctx.membershipId } });
        await this.audit.write(tx, { ...auditActor(ctx, requestId), action: 'POSTURE_RESULT_PUBLISHED', resourceType: 'AnalysisResult', resourceId: r.id });
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e; // 동시 공개: 먼저 커밋된 공개 유지
    }
    return this.detail((await this.load(ctx, id))!);
  }

  /** previousId가 없으면 같은 환자·같은 촬영 방향의 직전 결과(환자는 공개된 결과만)를 비교 대상으로 고른다 */
  async compare(ctx: AuthContext, currentId: string, previousId: string | undefined, requestId?: string): Promise<PostureComparisonView> {
    const current = await this.viewable(ctx, currentId, requestId);
    let previous: ResultRow | null;
    if (previousId) {
      previous = await this.viewable(ctx, previousId, requestId);
    } else {
      previous = await this.prisma.analysisResult.findFirst({
        where: {
          organizationId: ctx.organizationId,
          patientId: current.patientId,
          analysisType: 'POSTURE_ANALYSIS',
          motionSessionId: { not: null },
          captureView: current.captureView,
          createdAt: { lt: current.createdAt },
          ...(ctx.role === 'PATIENT' ? { publication: { isNot: null } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        select: RESULT_SELECT,
      });
      if (!previous) throw AuthErrors.notFound();
    }
    if (previous.patientId !== current.patientId) throw AuthErrors.notFound();
    return comparePosture(this.analysis(previous), this.analysis(current), previous.id, current.id, this.reviewStatus(previous), this.reviewStatus(current));
  }

  // ── 내부 ──

  private async load(ctx: AuthContext, id: string): Promise<ResultRow | null> {
    return this.prisma.analysisResult.findFirst({
      where: { id, organizationId: ctx.organizationId, analysisType: 'POSTURE_ANALYSIS', motionSessionId: { not: null } },
      select: RESULT_SELECT,
    });
  }

  private async viewable(ctx: AuthContext, id: string, requestId?: string): Promise<ResultRow> {
    const r = await this.load(ctx, id);
    let ok = false;
    if (r && ctx.role === 'THERAPIST') ok = await this.policy.can(ctx, r.patientId, 'VIEW_CLINICAL');
    else if (r && ctx.role === 'PATIENT') ok = r.patientId === ctx.patientId && Boolean(r.publication);
    if (!r || !ok) {
      await this.policy.deny(ctx, id, 'VIEW_POSTURE_RESULT', requestId, 'AnalysisResult');
      throw AuthErrors.notFound();
    }
    return r;
  }

  private analysis(r: ResultRow): PostureAnalysisOutput {
    return r.details as unknown as PostureAnalysisOutput;
  }

  private reviewStatus(r: ResultRow): PostureResultSummary['reviewStatus'] {
    const last = r.reviews.at(-1);
    return last ? (last.decision as PostureReviewDecision) : 'NOT_REVIEWED';
  }

  private summary(r: ResultRow): PostureResultSummary {
    const a = this.analysis(r);
    return {
      id: r.id,
      aiJobId: r.aiJobId,
      patientId: r.patientId,
      motionSessionId: r.motionSessionId!,
      captureView: a.captureView,
      captureProtocolVersion: r.captureProtocolVersion ?? a.captureProtocolVersion,
      algorithmVersion: r.algorithmVersion ?? a.algorithmVersion,
      qualityStatus: (r.qualityStatus ?? a.quality.status) as SessionQualityStatus,
      reviewStatus: this.reviewStatus(r),
      publication: r.publication ? 'PUBLISHED' : 'PRIVATE',
      createdAt: r.createdAt.toISOString(),
      metrics: a.metrics.map((m) => ({ code: m.code, unit: m.unit, value: m.value, qualityStatus: m.qualityStatus })),
    };
  }

  private detail(r: ResultRow): PostureResultDetail {
    return {
      ...this.summary(r),
      analysis: this.analysis(r),
      engineName: r.engineName,
      engineVersion: r.engineVersion,
      publishedAt: r.publication?.publishedAt.toISOString() ?? null,
      sessionStartedAt: r.motionSession?.startedAt?.toISOString() ?? null,
      reviews: r.reviews.map((v) => ({ id: v.id, decision: v.decision as PostureReviewDecision, note: v.note, reviewerName: v.reviewer.user.displayName, createdAt: v.createdAt.toISOString() })),
    };
  }
}

const major = (v: string) => v.split('.')[0];

/**
 * 비교 가능 조건(문서 60):
 * - NOT_COMPARABLE: 촬영 방향·촬영 프로토콜 버전·좌표 스키마가 다름, 알고리즘 주 버전이 다름
 * - COMPARISON_LIMITED: 모델 변형·알고리즘 세부 버전·바라보는 방향 다름, 세션 품질 부족, 검토 제외(REJECTED) 결과 포함
 * Metric별: 단위가 다르거나 값이 없으면 NOT_COMPARABLE, 어느 한쪽이 LIMITED이면 COMPARISON_LIMITED. delta = current − previous.
 */
export function comparePosture(
  prev: PostureAnalysisOutput,
  cur: PostureAnalysisOutput,
  previousId: string,
  currentId: string,
  prevReview: string,
  curReview: string,
): PostureComparisonView {
  const hard: string[] = [];
  const soft: string[] = [];
  if (prev.captureView !== cur.captureView) hard.push('DIFFERENT_CAPTURE_VIEW');
  if (prev.captureProtocolVersion !== cur.captureProtocolVersion) hard.push('DIFFERENT_CAPTURE_PROTOCOL');
  if (prev.provenance.coordinateSchemaVersion !== cur.provenance.coordinateSchemaVersion) hard.push('DIFFERENT_COORDINATE_SCHEMA');
  if (major(prev.algorithmVersion) !== major(cur.algorithmVersion)) hard.push('INCOMPATIBLE_ALGORITHM_VERSION');
  else if (prev.algorithmVersion !== cur.algorithmVersion || prev.metricDefinitionVersion !== cur.metricDefinitionVersion) soft.push('DIFFERENT_ALGORITHM_VERSION');
  if (prev.provenance.poseModelVariant !== cur.provenance.poseModelVariant || prev.provenance.poseModelChecksum !== cur.provenance.poseModelChecksum) soft.push('DIFFERENT_POSE_MODEL');
  if (prev.facingDirection !== cur.facingDirection) soft.push('DIFFERENT_FACING_DIRECTION');
  if (prev.quality.status !== 'SUFFICIENT_DATA' || cur.quality.status !== 'SUFFICIENT_DATA') soft.push('INSUFFICIENT_SESSION_QUALITY');
  if (prevReview === 'REJECTED' || curReview === 'REJECTED') soft.push('REJECTED_BY_REVIEW');
  const sessionStatus: ComparisonStatus = hard.length ? 'NOT_COMPARABLE' : soft.length ? 'COMPARISON_LIMITED' : 'COMPARABLE';
  const prevBy = new Map(prev.metrics.map((m) => [m.code, m]));
  const metrics: PostureMetricComparison[] = cur.metrics.map((m) => {
    const p = prevBy.get(m.code);
    const reasons: string[] = [];
    let status: ComparisonStatus = hard.length ? 'NOT_COMPARABLE' : 'COMPARABLE';
    if (!p) {
      reasons.push('METRIC_NOT_IN_PREVIOUS');
      status = 'NOT_COMPARABLE';
    } else {
      if (p.unit !== m.unit) {
        reasons.push('DIFFERENT_UNIT');
        status = 'NOT_COMPARABLE';
      }
      if (p.value === null || m.value === null) {
        reasons.push('VALUE_UNAVAILABLE');
        status = 'NOT_COMPARABLE';
      } else if (status === 'COMPARABLE' && (p.qualityStatus !== 'AVAILABLE' || m.qualityStatus !== 'AVAILABLE' || soft.length)) {
        if (p.qualityStatus !== 'AVAILABLE' || m.qualityStatus !== 'AVAILABLE') reasons.push('LIMITED_METRIC_QUALITY');
        status = 'COMPARISON_LIMITED';
      }
    }
    const delta = p && p.value !== null && m.value !== null && status !== 'NOT_COMPARABLE' ? m.value - p.value : null;
    return { code: m.code, unit: m.unit, previousValue: p?.value ?? null, currentValue: m.value, delta, status, reasons };
  });
  // 카메라 위치·높이·거리·회전이 같았는지는 확인할 수 없다 — 상태와 별개로 항상 사유에 표시
  return { previousId, currentId, status: sessionStatus, reasons: [...hard, ...soft, 'CAMERA_POSITION_UNVERIFIED'], metrics, note: COMPARISON_NOTE };
}
