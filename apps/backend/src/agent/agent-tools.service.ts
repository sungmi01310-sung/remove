import { Injectable } from '@nestjs/common';
import type {
  AgentCalculation,
  AgentEvidenceType,
  AgentMissingRecord,
  AgentPeriod,
  AgentToolName,
  ExerciseMotionAnalysisOutput,
  GaitAnalysisOutput,
  PostureAnalysisOutput,
  TherapyNoteSections,
} from '@remove/shared-types';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { compareExercise } from '../exercise-analysis/exercise-analysis.service.js';
import { compareGait } from '../gait-analysis/gait-analysis.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';
import { KnowledgeAiClient } from '../knowledge/knowledge-ai.client.js';
import { KnowledgeRetrievalService } from '../knowledge/knowledge-retrieval.service.js';
import { KnowledgeSearchRepository } from '../knowledge/knowledge-search.repository.js';
import { personalDataReason } from '../knowledge/question-privacy.js';
import { comparePosture } from '../posture-results/posture-results.service.js';
import { loadFinalizedNoteInput } from '../therapy-notes/note-input.js';
import { AgentErrors } from './agent-errors.js';
import type { EvidenceScope, EvidenceSeed } from './agent-evidence.service.js';
import { ANALYSIS_LABELS, EXERCISE_LABELS, GAIT_LABELS, kstDate, MAX_EVIDENCE_PER_TOOL, periodRange, POSTURE_LABELS, SIDE_LABELS, VIEW_LABELS } from './agent.constants.js';

type Tx = Prisma.TransactionClient;
export interface ToolArgs {
  period: AgentPeriod;
  limit: number;
  query?: string;
  citationId?: string;
}
export interface ToolContext extends EvidenceScope {
  threadId: string;
  now: Date;
  includeExperimental: boolean;
  requestId: string;
}
export interface ToolOutput {
  seeds: EvidenceSeed[];
  missing: AgentMissingRecord[];
  excluded: Record<string, number>;
  limitations: string[];
}
type AnalysisType = 'POSTURE_ANALYSIS' | 'GAIT_ANALYSIS' | 'MOTION_ANALYSIS';
type MotionOutput = Omit<ExerciseMotionAnalysisOutput, 'timeSeries'>;

const KIND: Record<AnalysisType, string> = { POSTURE_ANALYSIS: 'POSTURE', GAIT_ANALYSIS: 'GAIT', MOTION_ANALYSIS: 'MOTION' };
const EVIDENCE_TYPE: Record<AnalysisType, AgentEvidenceType> = { POSTURE_ANALYSIS: 'POSTURE_MEASUREMENT', GAIT_ANALYSIS: 'GAIT_MEASUREMENT', MOTION_ANALYSIS: 'MOTION_MEASUREMENT' };
const QUALITY: Record<string, 'OK' | 'LIMITED'> = { SUFFICIENT_DATA: 'OK', VALID: 'OK', PARTIAL_DATA: 'LIMITED', LIMITED: 'LIMITED' };
const QUALITY_TEXT: Record<string, string> = { OK: '데이터 충분', LIMITED: '일부만 측정', INSUFFICIENT: '데이터 부족' };
const REVIEW_TEXT: Record<string, string> = { REVIEWED: '검토 완료', NOT_REVIEWED: '검토 전', REJECTED: '검토에서 제외' };
/** 변화율이 뜻을 갖는 단위. 각도·비율·좌표는 기준점이 임의라 계산하지 않는다 */
const RATIO_UNITS = new Set(['ms', 'count', 'steps_per_min', 'seconds']);
const PERFORMANCE_TEXT: Record<string, string> = { COMPLETED: '완료', PARTIAL: '일부 수행', SKIPPED: '건너뜀', ABORTED: '중단' };
const PLAN_TEXT: Record<string, string> = { ACTIVE: '진행 중', PAUSED: '일시 중지', COMPLETED: '완료', CANCELLED: '취소', SUPERSEDED: '이전 버전' };
const PATIENT_TEXT: Record<string, string> = { ACTIVE: '이용 중', ON_HOLD: '보류', DISCHARGED: '종료', ARCHIVED: '보관' };
const CONSULTATION_TEXT: Record<string, string> = { SCHEDULED: '예정', IN_PROGRESS: '진행 중', COMPLETED: '완료', CANCELLED: '취소' };

const ANALYSIS_SELECT = {
  id: true,
  analysisType: true,
  qualityStatus: true,
  captureView: true,
  exerciseType: true,
  analyzedBodySide: true,
  algorithmVersion: true,
  engineName: true,
  engineVersion: true,
  walkingMode: true,
  createdAt: true,
  motionSession: { select: { startedAt: true } },
  reviews: { orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: 1, select: { decision: true } },
} satisfies Prisma.AnalysisResultSelect;
type AnalysisMeta = Prisma.AnalysisResultGetPayload<{ select: typeof ANALYSIS_SELECT }> & { recordedAt: Date; review: string; quality: 'OK' | 'LIMITED' | 'INSUFFICIENT' };
interface Loaded<T> {
  meta: AnalysisMeta;
  details: T;
}

const out = (seeds: EvidenceSeed[] = [], missing: AgentMissingRecord[] = [], excluded: Record<string, number> = {}, limitations: string[] = []): ToolOutput => ({
  seeds: seeds.slice(0, MAX_EVIDENCE_PER_TOOL),
  missing,
  excluded: { ...Object.fromEntries(Object.entries(excluded).filter(([, n]) => n > 0)), ...(seeds.length > MAX_EVIDENCE_PER_TOOL ? { RESULT_LIMIT: seeds.length - MAX_EVIDENCE_PER_TOOL } : {}) },
  limitations: [...new Set(limitations)],
});
const missing = (kind: string, reason: AgentMissingRecord['reason'], detail: string | null = null): AgentMissingRecord => ({ kind, reason, detail });
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const within = (d: Date, r: { start: Date; end: Date }) => d >= r.start && d < r.end;

export function calculate(metricId: string, unit: string, previous: number, latest: number, previousRecordedAt: Date, comparability: AgentCalculation['comparability'], reasons: string[]): AgentCalculation {
  const delta = round6(latest - previous);
  return {
    calculationId: `calc:${metricId}`.slice(0, 80),
    previousValue: previous,
    latestValue: latest,
    delta,
    relativeChange: RATIO_UNITS.has(unit) && previous > 0 ? round6(delta / previous) : null,
    previousRecordedAt: previousRecordedAt.toISOString(),
    comparability,
    reasons: [...new Set(reasons)],
  };
}

/**
 * Copilot이 쓸 수 있는 조회 구현(모두 읽기 전용).
 * 환자·기관은 ToolContext에서만 받는다. 권한·동의는 호출 전에 AgentGatewayService가 확인한다.
 * 확정된 기록만 근거로 돌려주고, 뺀 기록은 건수로 알린다. 없는 기록을 '정상'으로 해석하지 않도록 missing에 이유를 남긴다.
 */
@Injectable()
export class AgentToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly retrieval: KnowledgeRetrievalService,
    private readonly search: KnowledgeSearchRepository,
    private readonly knowledgeAi: KnowledgeAiClient,
  ) {}

  /** DB 조회 Tool. 한 스냅샷(REPEATABLE READ)에서 실행된다 */
  async read(name: Exclude<AgentToolName, 'search_knowledge' | 'get_knowledge_citation' | 'get_consultation_record_evidence'>, tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    switch (name) {
      case 'get_patient_context':
        return this.patientContext(tx, ctx);
      case 'get_patient_record_summary':
        return this.recordSummary(tx, ctx, a);
      case 'get_exercise_plan_history':
        return this.plans(tx, ctx, a);
      case 'get_exercise_session_history':
        return this.sessions(tx, ctx, a);
      case 'get_available_analysis_results':
        return this.analysisCounts(tx, ctx, a);
      case 'get_record_coverage':
        return this.coverage(tx, ctx, a);
      case 'get_posture_results':
        return this.measurements(tx, ctx, a, 'POSTURE_ANALYSIS');
      case 'get_gait_results':
        return this.measurements(tx, ctx, a, 'GAIT_ANALYSIS');
      case 'compare_posture_results':
        return this.compare(tx, ctx, a, 'POSTURE_ANALYSIS');
      case 'compare_gait_results':
        return this.compare(tx, ctx, a, 'GAIT_ANALYSIS');
      case 'get_motion_results':
        return this.motionResults(tx, ctx, a);
      case 'get_joint_angle_metrics':
        return this.jointAngles(tx, ctx, a);
      case 'get_exercise_rep_summary':
        return this.repetitions(tx, ctx, a);
      case 'get_measurement_quality':
        return this.quality(tx, ctx, a);
      case 'get_analysis_provenance':
        return this.provenance(tx, ctx, a);
      case 'get_reviewed_transcript':
        return this.transcripts(tx, ctx, a);
      case 'get_confirmed_soap_notes':
        return this.soapNotes(tx, ctx, a);
      case 'get_consultation_history':
        return this.consultations(tx, ctx, a);
      case 'get_unresolved_review_items':
        return this.unresolved(tx, ctx, a);
    }
  }

  // ── 분석 결과 ────────────────────────────────────────

  private scoped(ctx: ToolContext) {
    return { organizationId: ctx.organizationId, patientId: ctx.patientId! };
  }

  private async analyses(tx: Tx, ctx: ToolContext, a: ToolArgs, types: AnalysisType[]): Promise<AnalysisMeta[]> {
    const range = periodRange(a.period, ctx.now);
    const rows = await tx.analysisResult.findMany({
      // 분석은 촬영보다 늦게 만들어지므로 생성 시각으로 먼저 거르고, 기간은 촬영 시각으로 판단한다
      where: { ...this.scoped(ctx), analysisType: { in: types }, motionSessionId: { not: null }, createdAt: { gte: range.start } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 300,
      select: ANALYSIS_SELECT,
    });
    return rows
      .map((r) => ({ ...r, recordedAt: r.motionSession?.startedAt ?? r.createdAt, review: r.reviews[0]?.decision ?? 'NOT_REVIEWED', quality: QUALITY[r.qualityStatus ?? ''] ?? ('INSUFFICIENT' as const) }))
      .filter((r) => within(r.recordedAt, range))
      .toSorted((x, y) => y.recordedAt.getTime() - x.recordedAt.getTime() || (x.id < y.id ? 1 : -1));
  }

  /** 검토를 마쳤고 품질이 충분한 결과만. 나머지는 이유별 건수로 */
  private confirmed(rows: AnalysisMeta[]): { rows: AnalysisMeta[]; excluded: Record<string, number>; reason: AgentMissingRecord['reason'] } {
    const n = (f: (r: AnalysisMeta) => boolean) => rows.filter(f).length;
    const reviewed = rows.filter((r) => r.review === 'REVIEWED');
    return {
      rows: reviewed.filter((r) => r.quality !== 'INSUFFICIENT'),
      excluded: { NOT_REVIEWED: n((r) => r.review === 'NOT_REVIEWED'), REJECTED_BY_REVIEW: n((r) => r.review === 'REJECTED'), LOW_QUALITY: reviewed.filter((r) => r.quality === 'INSUFFICIENT').length },
      reason: n((r) => r.review === 'NOT_REVIEWED') > 0 ? 'NOT_REVIEWED' : 'NO_RECORD',
    };
  }

  private async load<T>(tx: Tx, rows: AnalysisMeta[]): Promise<Loaded<T>[]> {
    const details = await tx.analysisResult.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { id: true, details: true } });
    const by = new Map(details.map((d) => [d.id, d.details]));
    return rows.filter((r) => by.get(r.id)).map((meta) => ({ meta, details: by.get(meta.id) as unknown as T }));
  }

  private measured(m: AnalysisMeta, extra: Partial<EvidenceSeed> & Pick<EvidenceSeed, 'label'>): EvidenceSeed {
    return {
      type: EVIDENCE_TYPE[m.analysisType as AnalysisType],
      sourceId: m.id,
      source: { kind: 'ANALYSIS', ids: [m.id] },
      sourceVersion: (m.algorithmVersion ?? m.engineVersion).slice(0, 80),
      recordedAt: m.recordedAt.toISOString(),
      qualityStatus: m.quality,
      reviewStatus: m.review,
      attribution: 'MEASURED_RESULT',
      ...extra,
    };
  }

  private metricLabel(type: AnalysisType, m: AnalysisMeta, code: string): string {
    return type === 'POSTURE_ANALYSIS' ? `${POSTURE_LABELS[code] ?? code}${m.captureView ? ` · ${VIEW_LABELS[m.captureView] ?? m.captureView}` : ''}` : (GAIT_LABELS[code] ?? code);
  }

  /** 두 결과의 지표별 비교. 기존 비교 화면과 같은 함수를 쓴다(같은 결과를 넣으면 그 결과의 지표 목록이 된다). */
  private diff(type: AnalysisType, prev: Loaded<unknown>, cur: Loaded<unknown>) {
    const v =
      type === 'POSTURE_ANALYSIS'
        ? comparePosture(prev.details as PostureAnalysisOutput, cur.details as PostureAnalysisOutput, prev.meta.id, cur.meta.id, prev.meta.review, cur.meta.review)
        : compareGait(prev.details as GaitAnalysisOutput, cur.details as GaitAnalysisOutput, prev.meta.id, cur.meta.id, prev.meta.review, cur.meta.review);
    // 프레임 속도는 측정 품질 정보라 측정값으로 다루지 않는다
    return { status: v.status, reasons: v.reasons, metrics: v.metrics.filter((m) => m.unit !== 'fps') };
  }

  private values(type: AnalysisType, r: Loaded<unknown>): { seeds: EvidenceSeed[]; unavailable: number } {
    const metrics = this.diff(type, r, r).metrics;
    const seeds = metrics
      .filter((m) => m.currentValue !== null)
      .map((m) => this.measured(r.meta, { metricId: m.code, label: this.metricLabel(type, r.meta, m.code), value: m.currentValue, unit: m.unit }));
    return { seeds, unavailable: metrics.length - seeds.length };
  }

  private async measurements(tx: Tx, ctx: ToolContext, a: ToolArgs, type: AnalysisType): Promise<ToolOutput> {
    const c = this.confirmed(await this.analyses(tx, ctx, a, [type]));
    if (!c.rows.length) return out([], [missing(KIND[type], c.reason)], c.excluded);
    const picked = (await this.load(tx, c.rows.slice(0, a.limit))).map((r) => this.values(type, r));
    return out(picked.flatMap((p) => p.seeds), [], { ...c.excluded, METRIC_UNAVAILABLE: picked.reduce((s, p) => s + p.unavailable, 0) });
  }

  /** 촬영 방향이 같은 기록끼리 가장 최근 것과, 그 전에서 비교할 수 있는 첫 기록을 비교한다. */
  private async compare(tx: Tx, ctx: ToolContext, a: ToolArgs, type: AnalysisType): Promise<ToolOutput> {
    const c = this.confirmed(await this.analyses(tx, ctx, a, [type]));
    if (!c.rows.length) return out([], [missing(KIND[type], c.reason)], c.excluded);
    const groups = new Map<string, AnalysisMeta[]>();
    for (const r of c.rows) {
      const key = `${r.captureView ?? ''}:${type === 'GAIT_ANALYSIS' ? (r.walkingMode ?? '') : ''}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const seeds: EvidenceSeed[] = [];
    const single: EvidenceSeed[] = [];
    const reasons: string[] = [];
    let compared = 0;
    let incomparable = 0;
    let unavailable = 0;
    for (const rows of groups.values()) {
      const [latest, ...earlier] = await this.load(tx, rows.slice(0, 6));
      if (!latest) continue;
      const hit = earlier.map((prev) => ({ prev, d: this.diff(type, prev, latest) })).find((x) => x.d.status !== 'NOT_COMPARABLE');
      if (!hit) {
        if (earlier.length) incomparable += 1;
        const v = this.values(type, latest);
        single.push(...v.seeds);
        continue;
      }
      compared += 1;
      reasons.push(...hit.d.reasons);
      for (const m of hit.d.metrics) {
        if (m.delta === null || m.previousValue === null || m.currentValue === null) {
          unavailable += 1;
          continue;
        }
        seeds.push(
          this.measured(latest.meta, {
            source: { kind: 'ANALYSIS', ids: [latest.meta.id, hit.prev.meta.id] },
            metricId: m.code,
            label: this.metricLabel(type, latest.meta, m.code),
            value: m.currentValue,
            unit: m.unit,
            calculation: calculate(m.code, m.unit, m.previousValue, m.currentValue, hit.prev.meta.recordedAt, m.status === 'COMPARABLE' ? 'COMPARABLE' : 'COMPARISON_LIMITED', [...hit.d.reasons, ...m.reasons]),
          }),
        );
      }
    }
    const lack = compared ? [] : [missing(KIND[type], incomparable ? 'NOT_COMPARABLE' : 'ONLY_ONE_RECORD')];
    return out([...seeds, ...single], lack, { ...c.excluded, METRIC_NOT_COMPARABLE: unavailable }, reasons);
  }

  private motionLabel(m: AnalysisMeta): string {
    const side = m.analyzedBodySide ? ` ${SIDE_LABELS[m.analyzedBodySide] ?? ''}` : '';
    return `${EXERCISE_LABELS[m.exerciseType ?? ''] ?? m.exerciseType ?? '운동'}${side}`;
  }

  private async motionResults(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const c = this.confirmed(await this.analyses(tx, ctx, a, ['MOTION_ANALYSIS']));
    const seeds = c.rows.slice(0, a.limit).map((m) => this.measured(m, { label: `${this.motionLabel(m)} 동작 분석`, quote: QUALITY_TEXT[m.quality] }));
    const range = periodRange(a.period, ctx.now);
    const classified = await tx.analysisResult.findMany({
      where: { ...this.scoped(ctx), analysisType: 'EXERCISE_CLASSIFICATION', createdAt: { gte: range.start, lt: range.end } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: a.limit,
      select: { id: true, predictedExerciseType: true, classificationModelId: true, createdAt: true, motionSession: { select: { startedAt: true } }, classificationConfirmations: { select: { id: true }, take: 1 } },
    });
    // 운동 종류 분류는 합성 데이터로 학습한 실험용 모델이라, 치료사가 켰을 때만 따로 표시한다
    const experimental = ctx.includeExperimental
      ? classified
          .filter((r) => r.predictedExerciseType)
          .map((r): EvidenceSeed => ({
            type: 'MOTION_MEASUREMENT',
            sourceId: r.id,
            source: { kind: 'ANALYSIS', ids: [r.id] },
            sourceVersion: (r.classificationModelId ?? '1').slice(0, 80),
            recordedAt: (r.motionSession?.startedAt ?? r.createdAt).toISOString(),
            attribution: 'MEASURED_RESULT',
            label: '운동 종류 자동 분류(실험용)',
            quote: `${EXERCISE_LABELS[r.predictedExerciseType!] ?? r.predictedExerciseType}${r.classificationConfirmations.length ? ' · 치료사 확인 이력 있음' : ' · 치료사 확인 전'}`,
            experimental: true,
            limitations: ['EXPERIMENTAL_MODEL'],
          }))
      : [];
    return out([...seeds, ...experimental], c.rows.length ? [] : [missing('MOTION', c.reason)], { ...c.excluded, EXPERIMENTAL_MODEL: ctx.includeExperimental ? 0 : classified.length });
  }

  private async exerciseValues(tx: Tx, rows: AnalysisMeta[], codes: string[]): Promise<{ seeds: EvidenceSeed[]; unavailable: number }> {
    const names: Record<string, string> = { REPETITION_COUNT: '반복 횟수', OBSERVED_ANGLE_RANGE: '관절 각도 범위(영상 추정)', MAXIMUM_ANGLE: '최대 각도(영상 추정)', MINIMUM_ANGLE: '최소 각도(영상 추정)', MEDIAN_REPETITION_DURATION: '반복 1회 시간(중앙값)' };
    let unavailable = 0;
    const seeds = (await this.load<MotionOutput>(tx, rows)).flatMap((r) =>
      compareExercise(r.details, r.details, r.meta.id, r.meta.id, r.meta.review, r.meta.review)
        .metrics.filter((m) => codes.includes(m.code))
        .flatMap((m) => {
          if (m.currentValue === null) {
            unavailable += 1;
            return [];
          }
          return [this.measured(r.meta, { metricId: m.code, label: `${this.motionLabel(r.meta)} ${names[m.code] ?? m.code}`, value: m.currentValue, unit: m.unit })];
        }),
    );
    return { seeds, unavailable };
  }

  private async jointAngles(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const c = this.confirmed(await this.analyses(tx, ctx, a, ['MOTION_ANALYSIS']));
    if (!c.rows.length) return out([], [missing('MOTION', c.reason)], c.excluded);
    // 운동·측면마다 가장 최근 분석 하나
    const latest = [...new Map(c.rows.toReversed().map((r) => [`${r.exerciseType}:${r.analyzedBodySide}`, r])).values()];
    const v = await this.exerciseValues(tx, latest, ['MAXIMUM_ANGLE', 'MINIMUM_ANGLE', 'OBSERVED_ANGLE_RANGE']);
    return out(v.seeds, [], { ...c.excluded, METRIC_UNAVAILABLE: v.unavailable }, ['PROJECTED_2D_ANGLE']);
  }

  private async repetitions(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const c = this.confirmed(await this.analyses(tx, ctx, a, ['MOTION_ANALYSIS']));
    if (!c.rows.length) return out([], [missing('MOTION', c.reason)], c.excluded);
    const v = await this.exerciseValues(tx, c.rows.slice(0, a.limit), ['REPETITION_COUNT', 'MEDIAN_REPETITION_DURATION']);
    return out(v.seeds, [], { ...c.excluded, METRIC_UNAVAILABLE: v.unavailable });
  }

  // ── 기록 현황(건수·상태) ─────────────────────────────

  private aggregate(ctx: ToolContext, metricId: string, label: string, extra: Partial<EvidenceSeed>): EvidenceSeed {
    return { type: 'PATIENT_RECORD', sourceId: ctx.threadId, source: { kind: 'AGGREGATE', ids: [ctx.threadId] }, sourceVersion: kstDate(ctx.now), metricId, label, ...extra };
  }
  private count(ctx: ToolContext, metricId: string, label: string, n: number): EvidenceSeed {
    return this.aggregate(ctx, metricId, label, { value: n, unit: 'records' });
  }

  private async tally(tx: Tx, ctx: ToolContext, a: ToolArgs) {
    const range = periodRange(a.period, ctx.now);
    const at = { gte: range.start, lt: range.end };
    const scope = this.scoped(ctx);
    const during = { OR: [{ startedAt: at }, { startedAt: null, createdAt: at }] };
    const analyses = await this.analyses(tx, ctx, a, ['POSTURE_ANALYSIS', 'GAIT_ANALYSIS', 'MOTION_ANALYSIS']);
    // 한 트랜잭션은 연결 하나를 쓰므로 순서대로 센다
    const consultations = await tx.consultation.count({ where: { ...scope, ...during, status: { not: 'CANCELLED' } } });
    const transcripts = await tx.transcript.groupBy({ by: ['reviewStatus'], where: { organizationId: ctx.organizationId, reviewStatus: { not: 'SUPERSEDED' }, consultation: { patientId: ctx.patientId!, ...during } }, _count: true });
    const notes = await tx.therapyNote.groupBy({ by: ['status'], where: { ...scope, isMock: false, status: { in: ['DRAFT', 'PENDING_REVIEW', 'APPROVED'] }, consultation: during }, _count: true });
    const sessions = await tx.exerciseSession.count({ where: { ...scope, startedAt: at } });
    const plans = await tx.rehabPlan.count({ where: this.planWhere(ctx, range) });
    const sum = (rows: { _count: number }[]) => rows.reduce((s, r) => s + r._count, 0);
    const finalized = sum(transcripts.filter((t) => t.reviewStatus === 'FINALIZED'));
    const approved = sum(notes.filter((n) => n.status === 'APPROVED'));
    return { analyses, consultations, sessions, plans, transcripts: { confirmed: finalized, pending: sum(transcripts) - finalized }, notes: { confirmed: approved, pending: sum(notes) - approved } };
  }

  private async patientContext(tx: Tx, ctx: ToolContext): Promise<ToolOutput> {
    const scope = this.scoped(ctx);
    const p = await tx.patient.findFirstOrThrow({ where: { id: ctx.patientId!, organizationId: ctx.organizationId }, select: { status: true, registeredAt: true } });
    const motion = await tx.motionSession.aggregate({ where: { ...scope, status: 'COMPLETED' }, _max: { startedAt: true } });
    const consult = await tx.consultation.aggregate({ where: scope, _max: { startedAt: true } });
    const exercise = await tx.exerciseSession.aggregate({ where: scope, _max: { startedAt: true } });
    const last = [motion._max.startedAt, consult._max.startedAt, exercise._max.startedAt].filter((d) => d !== null).toSorted((x, y) => y.getTime() - x.getTime())[0];
    return out([
      this.aggregate(ctx, 'PATIENT_STATUS', '등록 상태', { quote: PATIENT_TEXT[p.status] ?? p.status }),
      this.aggregate(ctx, 'REGISTERED_AT', '등록일', { recordedAt: p.registeredAt.toISOString() }),
      ...(last ? [this.aggregate(ctx, 'LAST_RECORD_AT', '가장 최근 기록일', { recordedAt: last.toISOString() })] : []),
    ]);
  }

  private async recordSummary(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const t = await this.tally(tx, ctx, a);
    const n = (type: AnalysisType) => t.analyses.filter((r) => r.analysisType === type).length;
    return out([
      this.count(ctx, 'COUNT_CONSULTATION', '상담', t.consultations),
      this.count(ctx, 'COUNT_TRANSCRIPT', '확정 전사본', t.transcripts.confirmed),
      this.count(ctx, 'COUNT_SOAP', '확정 치료 일지', t.notes.confirmed),
      this.count(ctx, 'COUNT_EXERCISE_SESSION', '운동 수행 기록', t.sessions),
      this.count(ctx, 'COUNT_POSTURE', '자세 측정 결과', n('POSTURE_ANALYSIS')),
      this.count(ctx, 'COUNT_GAIT', '보행 측정 결과', n('GAIT_ANALYSIS')),
      this.count(ctx, 'COUNT_MOTION', '운동 동작 분석 결과', n('MOTION_ANALYSIS')),
    ]);
  }

  private async analysisCounts(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const rows = await this.analyses(tx, ctx, a, ['POSTURE_ANALYSIS', 'GAIT_ANALYSIS', 'MOTION_ANALYSIS']);
    const groups = new Map<string, number>();
    for (const r of rows) groups.set(`${r.analysisType}:${r.review}`, (groups.get(`${r.analysisType}:${r.review}`) ?? 0) + 1);
    return out(
      [...groups].toSorted(([x], [y]) => (x < y ? -1 : 1)).map(([key, n]) => {
        const [type, review] = key.split(':') as [AnalysisType, string];
        return this.count(ctx, `COUNT_${KIND[type]}_${review}`, `${ANALYSIS_LABELS[type]} 결과(${REVIEW_TEXT[review]})`, n);
      }),
    );
  }

  /** 기간 안에 근거로 쓸 수 있는 기록이 없는 종류와 그 이유 */
  private async coverage(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const t = await this.tally(tx, ctx, a);
    const gaps: AgentMissingRecord[] = [];
    for (const type of ['POSTURE_ANALYSIS', 'GAIT_ANALYSIS', 'MOTION_ANALYSIS'] as const) {
      const c = this.confirmed(t.analyses.filter((r) => r.analysisType === type));
      if (!c.rows.length) gaps.push(missing(KIND[type], c.reason));
    }
    if (!t.consultations) gaps.push(missing('CONSULTATION', 'NO_RECORD'));
    if (!t.transcripts.confirmed) gaps.push(missing('TRANSCRIPT', t.transcripts.pending ? 'NOT_REVIEWED' : 'NO_RECORD'));
    if (!t.notes.confirmed) gaps.push(missing('SOAP', t.notes.pending ? 'NOT_REVIEWED' : 'NO_RECORD'));
    if (!t.sessions) gaps.push(missing('EXERCISE_LOG', 'NO_RECORD'));
    if (!t.plans) gaps.push(missing('EXERCISE_PLAN', 'NO_RECORD'));
    return out([], gaps);
  }

  private async unresolved(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const t = await this.tally(tx, ctx, a);
    return out([
      this.count(ctx, 'PENDING_TRANSCRIPT', '검토를 마치지 않은 전사본', t.transcripts.pending),
      this.count(ctx, 'PENDING_SOAP', '승인하지 않은 치료 일지', t.notes.pending),
      this.count(ctx, 'PENDING_ANALYSIS', '검토하지 않은 분석 결과', t.analyses.filter((r) => r.review === 'NOT_REVIEWED').length),
    ]);
  }

  private info(m: AnalysisMeta, metricId: string, suffix: string, quote: string): EvidenceSeed {
    return {
      type: 'PATIENT_RECORD',
      sourceId: m.id,
      source: { kind: 'ANALYSIS', ids: [m.id] },
      sourceVersion: (m.algorithmVersion ?? m.engineVersion).slice(0, 80),
      recordedAt: m.recordedAt.toISOString(),
      attribution: 'MEASURED_RESULT',
      metricId,
      label: `${kstDate(m.recordedAt)} ${ANALYSIS_LABELS[m.analysisType]} ${suffix}`,
      quote,
    };
  }
  private async quality(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const rows = await this.analyses(tx, ctx, a, ['POSTURE_ANALYSIS', 'GAIT_ANALYSIS', 'MOTION_ANALYSIS']);
    return out(rows.slice(0, a.limit).map((m) => this.info(m, 'QUALITY_STATUS', '품질', `${QUALITY_TEXT[m.quality]}, ${REVIEW_TEXT[m.review]}`)));
  }
  private async provenance(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const c = this.confirmed(await this.analyses(tx, ctx, a, ['POSTURE_ANALYSIS', 'GAIT_ANALYSIS', 'MOTION_ANALYSIS']));
    return out(c.rows.slice(0, a.limit).map((m) => this.info(m, 'ENGINE_VERSION', '분석 도구', `${m.engineName} ${m.engineVersion}, 알고리즘 ${m.algorithmVersion ?? '기록 없음'}`)), [], c.excluded);
  }

  // ── 운동 ─────────────────────────────────────────────

  private planWhere(ctx: ToolContext, range: { start: Date; end: Date }): Prisma.RehabPlanWhereInput {
    return {
      ...this.scoped(ctx),
      status: { in: ['ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'] },
      activatedAt: { lt: range.end },
      AND: [{ OR: [{ completedAt: null }, { completedAt: { gte: range.start } }] }, { OR: [{ cancelledAt: null }, { cancelledAt: { gte: range.start } }] }],
    };
  }

  private async plans(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const rows = await tx.rehabPlan.findMany({
      where: this.planWhere(ctx, periodRange(a.period, ctx.now)),
      orderBy: [{ activatedAt: 'desc' }, { id: 'desc' }],
      take: a.limit,
      select: { id: true, title: true, status: true, version: true, activatedAt: true, _count: { select: { items: { where: { removedAt: null } } } } },
    });
    if (!rows.length) return out([], [missing('EXERCISE_PLAN', 'NO_RECORD')]);
    return out(
      rows.map((p) => ({
        type: 'PATIENT_RECORD',
        sourceId: p.id,
        source: { kind: 'PLAN', ids: [p.id] },
        sourceVersion: String(p.version),
        recordedAt: p.activatedAt?.toISOString() ?? null,
        attribution: 'THERAPIST_DOCUMENTED',
        metricId: 'PLAN_STATUS',
        label: `운동 계획 '${p.title.slice(0, 120)}'`,
        quote: `${PLAN_TEXT[p.status] ?? p.status}, 운동 ${p._count.items}개, ${kstDate(p.activatedAt!)} 시작`,
      })),
    );
  }

  private async sessions(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const range = periodRange(a.period, ctx.now);
    const rows = await tx.exerciseSession.findMany({
      where: { ...this.scoped(ctx), startedAt: { gte: range.start, lt: range.end }, performances: { some: {} } },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: a.limit,
      select: { id: true, startedAt: true, performances: { orderBy: { id: 'asc' }, select: { id: true, completedSets: true, completedRepetitions: true, durationSeconds: true, completionStatus: true, source: true, exerciseVersion: { select: { name: true, version: true } } } } },
    });
    if (!rows.length) return out([], [missing('EXERCISE_LOG', 'NO_RECORD')]);
    return out(
      rows.flatMap((s) =>
        s.performances.map((p): EvidenceSeed => {
          const value = p.completedRepetitions ?? p.durationSeconds;
          const unit = p.completedRepetitions !== null ? 'count' : 'seconds';
          const sets = p.completedSets !== null ? `${p.completedSets}세트, ` : '';
          return {
            type: 'EXERCISE_RECORD',
            sourceId: p.id,
            source: { kind: 'EXERCISE_SESSION', ids: [s.id] },
            sourceVersion: String(p.exerciseVersion.version),
            recordedAt: s.startedAt.toISOString(),
            attribution: p.source === 'MANUAL' ? 'PATIENT_REPORTED' : 'MEASURED_RESULT',
            label: `${p.exerciseVersion.name} 수행`,
            metricId: value === null ? null : unit === 'count' ? 'COMPLETED_REPETITIONS' : 'DURATION_SECONDS',
            value,
            unit: value === null ? null : unit,
            quote: `${sets}${PERFORMANCE_TEXT[p.completionStatus] ?? p.completionStatus}`,
          };
        }),
      ),
    );
  }

  // ── 상담 ─────────────────────────────────────────────

  private async consultations(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const range = periodRange(a.period, ctx.now);
    const at = { gte: range.start, lt: range.end };
    const rows = await tx.consultation.findMany({
      where: { ...this.scoped(ctx), OR: [{ startedAt: at }, { startedAt: null, createdAt: at }] },
      orderBy: [{ startedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: a.limit,
      select: { id: true, status: true, startedAt: true, createdAt: true },
    });
    if (!rows.length) return out([], [missing('CONSULTATION', 'NO_RECORD')]);
    return out(
      rows.map((c) => ({
        type: 'PATIENT_RECORD',
        sourceId: c.id,
        source: { kind: 'CONSULTATION', ids: [c.id] },
        recordedAt: (c.startedAt ?? c.createdAt).toISOString(),
        attribution: 'THERAPIST_DOCUMENTED',
        metricId: 'CONSULTATION_STATUS',
        label: `${kstDate(c.startedAt ?? c.createdAt)} 상담`,
        quote: CONSULTATION_TEXT[c.status] ?? c.status,
      })),
    );
  }

  private async transcripts(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const range = periodRange(a.period, ctx.now);
    const at = { gte: range.start, lt: range.end };
    const rows = await tx.transcript.findMany({
      where: { organizationId: ctx.organizationId, reviewStatus: { not: 'SUPERSEDED' }, consultation: { patientId: ctx.patientId!, OR: [{ startedAt: at }, { startedAt: null, createdAt: at }] } },
      select: { id: true, reviewStatus: true, currentRevision: true, consultation: { select: { startedAt: true, createdAt: true } } },
    });
    const pending = rows.filter((r) => r.reviewStatus !== 'FINALIZED').length;
    const when = (r: (typeof rows)[number]) => r.consultation.startedAt ?? r.consultation.createdAt;
    const final = rows.filter((r) => r.reviewStatus === 'FINALIZED').toSorted((x, y) => when(y).getTime() - when(x).getTime() || (x.id < y.id ? 1 : -1)).slice(0, a.limit);
    if (!final.length) return out([], [missing('TRANSCRIPT', pending ? 'NOT_REVIEWED' : 'NO_RECORD')], { NOT_REVIEWED: pending });
    const perTranscript = Math.floor(MAX_EVIDENCE_PER_TOOL / final.length);
    const seeds: EvidenceSeed[] = [];
    let cut = 0;
    for (const t of final) {
      const input = await loadFinalizedNoteInput(tx, ctx.organizationId, t.id);
      if (!input.ok || input.value.patientId !== ctx.patientId) continue;
      const segments = input.value.segments.filter((s) => s.text.trim());
      cut += Math.max(0, segments.length - perTranscript);
      for (const s of segments.slice(0, perTranscript)) {
        seeds.push({
          type: 'REVIEWED_TRANSCRIPT',
          sourceId: t.id,
          source: { kind: 'TRANSCRIPT', ids: [t.id] },
          sourceVersion: String(t.currentRevision),
          recordedAt: when(t).toISOString(),
          reviewStatus: 'FINALIZED',
          attribution: s.speakerLabel === 'PATIENT' ? 'PATIENT_REPORTED' : s.speakerLabel === 'THERAPIST' ? 'THERAPIST_DOCUMENTED' : 'UNKNOWN_SOURCE',
          label: '상담 전사',
          quote: s.text.trim().slice(0, 2000),
          speaker: s.speakerLabel,
          segmentIndex: s.segmentIndex,
          startMs: typeof s.startMs === 'number' ? Math.round(s.startMs) : null,
          endMs: typeof s.endMs === 'number' ? Math.round(s.endMs) : null,
        });
      }
    }
    return out(seeds, [], { NOT_REVIEWED: pending, SEGMENT_LIMIT: cut });
  }

  private async soapNotes(tx: Tx, ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    const range = periodRange(a.period, ctx.now);
    const at = { gte: range.start, lt: range.end };
    const rows = await tx.therapyNote.findMany({
      where: { ...this.scoped(ctx), isMock: false, status: { in: ['DRAFT', 'PENDING_REVIEW', 'APPROVED'] }, consultation: { OR: [{ startedAt: at }, { startedAt: null, createdAt: at }] } },
      select: { id: true, status: true, currentRevision: true, createdAt: true, consultation: { select: { startedAt: true, createdAt: true } } },
    });
    const pending = rows.filter((r) => r.status !== 'APPROVED').length;
    const when = (r: (typeof rows)[number]) => r.consultation?.startedAt ?? r.consultation?.createdAt ?? r.createdAt;
    const approved = rows.filter((r) => r.status === 'APPROVED').toSorted((x, y) => when(y).getTime() - when(x).getTime() || (x.id < y.id ? 1 : -1)).slice(0, a.limit);
    if (!approved.length) return out([], [missing('SOAP', pending ? 'NOT_REVIEWED' : 'NO_RECORD')], { NOT_REVIEWED: pending });
    const revisions = await tx.therapyNoteRevision.findMany({ where: { organizationId: ctx.organizationId, OR: approved.map((n) => ({ noteId: n.id, version: n.currentRevision })) }, select: { noteId: true, sections: true } });
    const by = new Map(revisions.map((r) => [r.noteId, r.sections as unknown as TherapyNoteSections]));
    const parts = [
      ['subjective', '주관적 정보(S)', 'PATIENT_REPORTED'],
      ['objective', '객관적 정보(O)', 'THERAPIST_OBSERVED'],
      ['assessment', '평가(A)', 'THERAPIST_DOCUMENTED'],
      ['plan', '계획(P)', 'THERAPIST_DOCUMENTED'],
    ] as const;
    return out(
      approved.flatMap((n) =>
        parts.flatMap(([key, label, attribution]) =>
          (by.get(n.id)?.[key]?.items ?? [])
            .filter((i) => i.text.trim())
            .map((i): EvidenceSeed => ({
              type: 'CONFIRMED_SOAP',
              sourceId: n.id,
              source: { kind: 'SOAP', ids: [n.id] },
              sourceVersion: String(n.currentRevision),
              recordedAt: when(n).toISOString(),
              reviewStatus: 'APPROVED',
              attribution,
              label: `치료 일지 ${label}`,
              quote: i.text.trim().slice(0, 2000),
              sectionPath: [key.toUpperCase()],
            })),
        ),
      ),
      [],
      { NOT_REVIEWED: pending },
    );
  }

  // ── 업무 문서 ────────────────────────────────────────

  /** STEP 16과 같은 검색 경로. 검색어에 환자 이름·연락처가 있으면 지우거나 거부하고, 환자 기록은 검색에 쓰지 않는다. */
  async searchKnowledge(ctx: ToolContext, a: ToolArgs): Promise<ToolOutput> {
    if (!this.config.knowledgeEnabled) throw AgentErrors.toolUnavailable();
    let query = a.query!;
    if (ctx.patientId) {
      const p = await this.prisma.patient.findFirst({ where: { id: ctx.patientId, organizationId: ctx.organizationId }, select: { displayName: true, patientCode: true } });
      for (const id of [p?.displayName, p?.patientCode]) if (id) query = query.replaceAll(id, ' ');
      query = query.replaceAll(/\s+/g, ' ').trim();
    }
    if (query.length < 2 || personalDataReason(query)) throw AgentErrors.argumentInvalid('query');
    const scope = { organizationId: ctx.organizationId, category: null };
    const o = { requestId: ctx.requestId };
    try {
      const started = performance.now();
      const r = await this.retrieval.candidates(scope, query, o);
      if (!r.candidates.length) return out([], [missing('KNOWLEDGE', 'NO_RECORD')]);
      const ranked = await this.knowledgeAi.rank({ schemaVersion: '1.0', requestId: ctx.requestId, question: query, strategy: null, embeddingModelKey: r.model.modelKey, finalTop: a.limit, candidates: r.candidates }, o);
      const chosen = ranked.items.filter((i) => !i.excludedReason).toSorted((x, y) => x.rank - y.rank).slice(0, a.limit);
      const allowed = await this.search.stillSearchable(scope, chosen.map((i) => i.chunkId));
      const rows = chosen.filter((i) => allowed.has(i.chunkId)).map((i) => r.rows.get(i.chunkId)!);
      await this.retrieval.log('SEARCH', ctx.organizationId, r, ranked.retrieval, rows.length, performance.now() - started);
      if (!rows.length) return out([], [missing('KNOWLEDGE', 'NO_RECORD')]);
      return out(
        rows.map((c) => ({
          type: 'KNOWLEDGE_DOCUMENT',
          sourceId: c.documentVersionId,
          source: { kind: 'KNOWLEDGE', ids: [c.documentVersionId] },
          sourceVersion: String(c.versionNumber),
          reviewStatus: 'PUBLISHED',
          label: c.title.slice(0, 200),
          quote: c.content.slice(0, 2000),
          documentId: c.documentId,
          documentVersionId: c.documentVersionId,
          chunkId: c.chunkId,
          page: c.pageStart,
          sectionPath: c.sectionPath.map((s) => s.slice(0, 200)),
        })),
        [],
        {},
        ranked.retrieval.evidenceWeak ? ['KNOWLEDGE_MATCH_WEAK'] : [],
      );
    } catch (error) {
      if (error instanceof AiServerError) throw AgentErrors.toolUnavailable();
      throw error;
    }
  }
}
