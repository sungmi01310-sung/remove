/**
 * STEP 18 기록 통계 계약.
 * - 저장된 결과를 세고 비교할 뿐이다. 조회가 AI 추론이나 분석을 실행하지 않는다.
 * - 건강 점수·회복률·정상 여부·치료 효과·낙상 위험 필드는 없다.
 * - 측정하지 못한 값은 null이다(0이 아니다). 확정 전 값은 확정 값과 구분한다.
 */
import type { AnalyticsBucket, AnalyticsPeriod } from './analytics-period.js';
import type { IsoDateTime, Uuid } from './common.js';
import { EXERCISE_MOTION_ALGORITHM_VERSION } from './exercise-motion.js';
import { GAIT_ALGORITHM_VERSION } from './gait.js';
import { POSTURE_ALGORITHM_VERSION, POSTURE_METRIC_DEFINITIONS } from './posture.js';
import { GAIT_LABELS, POSTURE_LABELS } from './record-labels.js';

export const ANALYTICS_CONTRACT_VERSION = '1.0';

// ── 지표 정의 ────────────────────────────────────────────────────────────────

export const MEASUREMENT_SOURCES = ['POSTURE', 'MOTION', 'GAIT'] as const;
export type MeasurementSource = (typeof MEASUREMENT_SOURCES)[number];
export type AnalyticsAggregation = 'LATEST' | 'COUNT' | 'MEDIAN' | 'MIN' | 'MAX' | 'IQR' | 'MAD';
export type AnalyticsUnit = 'deg' | 'ratio' | 'count' | 'ms' | 'steps_per_min' | 'percent';

export interface AnalyticsMetricDefinition {
  metricId: string;
  label: string;
  sourceType: MeasurementSource;
  unit: AnalyticsUnit;
  valueType: 'SIGNED' | 'NON_NEGATIVE' | 'COUNT';
  /** 세션 대표값끼리의 집계만. 프레임을 다시 모아 평균 내지 않는다 */
  supportedAggregation: readonly AnalyticsAggregation[];
  qualityRequirements: { review: 'REVIEWED'; session: 'OK_OR_LIMITED' };
  comparisonPolicy: {
    /** 하나라도 다르면 비교하지 않는다 */
    sameProtocol: readonly ('CAPTURE_VIEW' | 'PROTOCOL_VERSION' | 'EXERCISE_TYPE' | 'BODY_SIDE' | 'WALKING_MODE')[];
    sameAlgorithmMajor: true;
    /** 변화율(%)을 계산해도 되는 지표인가. 부호가 있거나 기준점이 임의인 값은 안 된다 */
    percentChange: boolean;
  };
  displayPrecision: number;
  algorithmVersion: string;
  missingValuePolicy: 'NULL_WITH_GAP';
  chartType: 'LINE';
  views?: readonly string[];
}

const ALL_STATS = ['LATEST', 'COUNT', 'MEDIAN', 'MIN', 'MAX', 'IQR', 'MAD'] as const;
/** 촬영 길이에 따라 달라지는 개수는 세션끼리 대표값을 만들지 않는다 */
const COUNT_STATS = ['LATEST', 'COUNT', 'MIN', 'MAX'] as const;
const QUALITY = { review: 'REVIEWED', session: 'OK_OR_LIMITED' } as const;

type Def = AnalyticsMetricDefinition;
const define = (sourceType: MeasurementSource, algorithmVersion: string, sameProtocol: Def['comparisonPolicy']['sameProtocol']) =>
  (metricId: string, label: string, unit: AnalyticsUnit, valueType: Def['valueType'], o: { percentChange?: boolean; precision?: number; stats?: readonly AnalyticsAggregation[]; views?: readonly string[] } = {}): Def => ({
    metricId,
    label,
    sourceType,
    unit,
    valueType,
    supportedAggregation: o.stats ?? ALL_STATS,
    qualityRequirements: QUALITY,
    comparisonPolicy: { sameProtocol, sameAlgorithmMajor: true, percentChange: o.percentChange ?? false },
    displayPrecision: o.precision ?? (unit === 'ratio' ? 3 : unit === 'count' || unit === 'ms' ? 0 : 1),
    algorithmVersion,
    missingValuePolicy: 'NULL_WITH_GAP',
    chartType: 'LINE',
    ...(o.views ? { views: o.views } : {}),
  });

const motion = define('MOTION', EXERCISE_MOTION_ALGORITHM_VERSION, ['EXERCISE_TYPE', 'BODY_SIDE', 'CAPTURE_VIEW', 'PROTOCOL_VERSION']);
const gait = define('GAIT', GAIT_ALGORITHM_VERSION, ['CAPTURE_VIEW', 'WALKING_MODE', 'PROTOCOL_VERSION']);
const posture = define('POSTURE', POSTURE_ALGORITHM_VERSION, ['CAPTURE_VIEW', 'PROTOCOL_VERSION']);

/** 실제로 저장되는 지표만 등록한다. 자세 지표는 분석 엔진과 같은 목록에서 만든다. */
export const ANALYTICS_METRICS: readonly Def[] = [
  ...POSTURE_METRIC_DEFINITIONS.map((d) => posture(d.code, POSTURE_LABELS[d.code]!, d.unit, 'SIGNED', { views: d.views })),
  motion('REPETITION_COUNT', '반복 횟수', 'count', 'COUNT', { stats: COUNT_STATS }),
  motion('OBSERVED_ANGLE_RANGE', '관측한 관절 각도 범위(영상 추정)', 'deg', 'NON_NEGATIVE'),
  motion('MAXIMUM_ANGLE', '최대 관절 각도(영상 추정)', 'deg', 'NON_NEGATIVE'),
  motion('MINIMUM_ANGLE', '최소 관절 각도(영상 추정)', 'deg', 'NON_NEGATIVE'),
  motion('MEDIAN_REPETITION_DURATION', '반복 1회 시간(중앙값)', 'ms', 'NON_NEGATIVE', { percentChange: true }),
  gait('ESTIMATED_STEP_COUNT', GAIT_LABELS.ESTIMATED_STEP_COUNT!, 'count', 'COUNT', { stats: COUNT_STATS }),
  gait('CADENCE_STEPS_PER_MIN', GAIT_LABELS.CADENCE_STEPS_PER_MIN!, 'steps_per_min', 'NON_NEGATIVE', { percentChange: true }),
  gait('MEAN_STEP_TIME_MS', GAIT_LABELS.MEAN_STEP_TIME_MS!, 'ms', 'NON_NEGATIVE', { percentChange: true }),
  gait('LEFT_MEDIAN_STRIDE_TIME_MS', GAIT_LABELS.LEFT_MEDIAN_STRIDE_TIME_MS!, 'ms', 'NON_NEGATIVE', { percentChange: true }),
  gait('RIGHT_MEDIAN_STRIDE_TIME_MS', GAIT_LABELS.RIGHT_MEDIAN_STRIDE_TIME_MS!, 'ms', 'NON_NEGATIVE', { percentChange: true }),
  gait('LEFT_KNEE_FLEXION_PROXY_RANGE_DEG', GAIT_LABELS.LEFT_KNEE_FLEXION_PROXY_RANGE_DEG!, 'deg', 'NON_NEGATIVE'),
  gait('RIGHT_KNEE_FLEXION_PROXY_RANGE_DEG', GAIT_LABELS.RIGHT_KNEE_FLEXION_PROXY_RANGE_DEG!, 'deg', 'NON_NEGATIVE'),
  gait('STEP_TIME_SYMMETRY_INDEX_PERCENT', GAIT_LABELS.STEP_TIME_SYMMETRY_INDEX_PERCENT!, 'percent', 'SIGNED'),
  gait('VALID_CYCLE_COUNT', GAIT_LABELS.VALID_CYCLE_COUNT!, 'count', 'COUNT', { stats: COUNT_STATS }),
];
export const analyticsMetric = (metricId: string): Def | undefined => ANALYTICS_METRICS.find((m) => m.metricId === metricId);
export const metricsOf = (source: MeasurementSource): Def[] => ANALYTICS_METRICS.filter((m) => m.sourceType === source);

// ── 차트 공통 형식 ───────────────────────────────────────────────────────────

export type AnalyticsQuality = 'OK' | 'LIMITED' | 'INSUFFICIENT';
export type AnalyticsReview = 'REVIEWED' | 'NOT_REVIEWED' | 'REJECTED';

export interface AnalyticsPoint {
  /** 촬영한 시각(결과를 만든 시각이 아니다) */
  measuredAt: IsoDateTime;
  value: number | null;
  unit: AnalyticsUnit;
  quality: AnalyticsQuality;
  review: AnalyticsReview;
  sourceId: Uuid;
  algorithmVersion: string;
}
export interface AnalyticsBucketPoint {
  /** 구간의 첫날(기관 시간대) */
  bucket: string;
  /** 값이 있는 세션 수 */
  count: number;
  /** 세션 대표값의 중앙값. 기록이 없거나 중앙값을 쓰지 않는 지표면 null */
  median: number | null;
  min: number | null;
  max: number | null;
}
/** 세션 대표값들의 요약. 세션이 하나면 퍼짐(iqr·mad)은 null이다. */
export interface AnalyticsAggregate {
  sessions: number;
  missing: number;
  latest: number | null;
  latestAt: IsoDateTime | null;
  median: number | null;
  min: number | null;
  max: number | null;
  q1: number | null;
  q3: number | null;
  iqr: number | null;
  mad: number | null;
}

export const COMPARISON_REASONS = ['INSUFFICIENT_DATA', 'UNIT_MISMATCH', 'PROTOCOL_MISMATCH', 'ALGORITHM_VERSION_MISMATCH', 'LOW_QUALITY', 'NO_BASELINE'] as const;
export type AnalyticsComparisonReason = (typeof COMPARISON_REASONS)[number];
export interface AnalyticsComparison {
  status: 'COMPARABLE' | 'LIMITED' | 'NOT_COMPARABLE';
  reasons: AnalyticsComparisonReason[];
  previous: number | null;
  current: number | null;
  previousAt: IsoDateTime | null;
  currentAt: IsoDateTime | null;
  delta: number | null;
  percent: number | null;
}

/** 섞으면 안 되는 조건(촬영 방향·운동·측면·보행 방식·프로토콜·알고리즘 주 버전)이 같은 기록의 묶음 */
export interface AnalyticsGroup {
  key: string;
  label: string;
  captureView: string | null;
  protocolVersion: string | null;
  algorithmMajor: string;
  exerciseType: string | null;
  bodySide: string | null;
  walkingMode: string | null;
}
export interface MetricSeries {
  metricId: string;
  group: AnalyticsGroup;
  points: AnalyticsPoint[];
  /** 기간 안의 세션 수. points보다 많으면 최근 것만 담은 것이다 */
  totalSessions: number;
  aggregate: AnalyticsAggregate;
  /** 묶음 안에서 마지막 값과 바로 앞 값 */
  change: AnalyticsComparison;
}
export const MAX_SERIES_POINTS = 200;

// ── 화면별 응답 ──────────────────────────────────────────────────────────────

export interface MeasurementCounts {
  /** 촬영 세션 수. 다시 분석해도 한 번만 센다 */
  sessions: number;
  confirmed: number;
  pendingReview: number;
  rejected: number;
  limitedQuality: number;
  insufficientQuality: number;
}
interface WithPeriod {
  period: AnalyticsPeriod;
  generatedAt: IsoDateTime;
}

export interface TherapistAnalyticsOverview extends WithPeriod {
  assignedPatients: number;
  patientsWithRecords: number;
  activePlans: number;
  exerciseSessions: number;
  consultations: number;
  confirmedNotes: number;
  copilotWaitingReview: number;
  measurements: Record<MeasurementSource, MeasurementCounts>;
  recentPatients: { patientId: Uuid; displayName: string; patientCode: string; lastRecordAt: IsoDateTime; pendingReview: number }[];
}
export interface MeasurementAnalytics extends WithPeriod {
  /** 동의가 없어 측정값(series 등)을 비웠다. 기록이 없는 것과 구분한다 */
  valuesHidden?: boolean;
  source: MeasurementSource;
  includesUnreviewed: boolean;
  counts: MeasurementCounts;
  metrics: AnalyticsMetricDefinition[];
  series: MetricSeries[];
}
export interface GaitCycleCurve {
  resultId: Uuid;
  measuredAt: IsoDateTime;
  metric: string;
  sides: { side: 'LEFT' | 'RIGHT'; cycleCount: number; median: (number | null)[]; q1: (number | null)[]; q3: (number | null)[] }[];
}
export interface GaitAnalytics extends MeasurementAnalytics {
  cycle: GaitCycleCurve | null;
}
export interface ExperimentalClassificationCounts {
  total: number;
  therapistConfirmed: number;
  byType: { exerciseType: string; count: number }[];
}
export interface LiveSessionCounts {
  total: number;
  /** 확정 분석으로 이어지지 않은 실시간 세션(잠정 결과만 있음) */
  provisionalOnly: number;
}
export interface MotionAnalytics extends MeasurementAnalytics {
  latestResultId: Uuid | null;
  live: LiveSessionCounts;
  /** 합성 데이터로 학습한 실험용 분류. 측정값·통계에 섞지 않는다 */
  experimental: ExperimentalClassificationCounts | null;
}
export interface ExerciseAnalytics extends WithPeriod {
  /** 완료한 일정 / 평가 대상 일정. 대상이 없으면 null */
  completionRate: number | null;
  counts: { eligible: number; completed: number; partial: number; skipped: number; missed: number; cancelled: number; upcoming: number; pendingToday: number };
  bucket: AnalyticsBucket;
  buckets: { bucket: string; eligible: number; completed: number; partial: number; skipped: number; missed: number }[];
  sessions: number;
  activeDays: number;
  byExercise: { name: string; performances: number; completed: number; partial: number; skipped: number }[];
}
export interface ConsultationAnalytics extends WithPeriod {
  consultations: { total: number; completed: number; scheduled: number; inProgress: number; cancelled: number };
  transcripts: { confirmed: number; inReview: number };
  notes: { confirmed: number; draft: number; inReview: number; rejected: number };
  bucket: AnalyticsBucket;
  buckets: { bucket: string; consultations: number; confirmedNotes: number }[];
  recent: { consultationId: Uuid; at: IsoDateTime; status: string; note: 'CONFIRMED' | 'IN_PROGRESS' | 'NONE' }[];
}
export interface AgentResultAnalytics extends WithPeriod {
  total: number;
  /** 치료사가 승인한 초안 */
  approved: number;
  /** 검토가 필요 없는 조회 응답 */
  answered: number;
  waitingReview: number;
  rejected: number;
  failed: number;
  running: number;
  recent: { runId: Uuid; at: IsoDateTime; status: string; intent: string | null; approved: boolean }[];
}
export interface DataQualityAnalytics extends WithPeriod {
  sources: {
    source: MeasurementSource;
    counts: MeasurementCounts;
    groups: number;
    flags: { code: string; sessions: number }[];
    algorithmVersions: { version: string; sessions: number }[];
    /** 값을 만들지 못한 지표와 세션 수(확정 결과 기준) */
    missingMetrics: { metricId: string; label: string; sessions: number }[];
    lastMeasuredAt: IsoDateTime | null;
  }[];
}
export interface PatientAnalyticsOverview extends WithPeriod {
  counts: Record<MeasurementSource, MeasurementCounts>;
  exercise: { completionRate: number | null; eligible: number; completed: number; sessions: number };
  consultations: number;
  confirmedNotes: number;
  approvedCopilotDrafts: number;
  lastRecordAt: IsoDateTime | null;
  /** 구간별 기록 건수(빈 구간은 0건이 맞다) */
  coverage: { bucket: AnalyticsBucket; buckets: { bucket: string; posture: number; motion: number; gait: number; exercise: number; consultation: number }[] };
}
/** 환자 본인 화면. 치료사가 공개한 결과와 본인 운동 기록만 담는다. */
export interface MyAnalyticsOverview extends WithPeriod {
  published: Record<MeasurementSource, number>;
  exercise: { completionRate: number | null; eligible: number; completed: number; sessions: number };
  lastRecordAt: IsoDateTime | null;
}

export const ANALYTICS_TIMELINE_EVENT_TYPES = ['POSTURE_RESULT', 'MOTION_RESULT', 'GAIT_RESULT', 'EXERCISE_SESSION', 'CONSULTATION', 'NOTE_CONFIRMED', 'PLAN_STARTED', 'COPILOT_APPROVED'] as const;
export type AnalyticsTimelineEventType = (typeof ANALYTICS_TIMELINE_EVENT_TYPES)[number];
export interface AnalyticsTimelineEvent {
  id: Uuid;
  type: AnalyticsTimelineEventType;
  /** 일이 일어난 시각 */
  occurredAt: IsoDateTime;
  /** 시스템에 기록된 시각 */
  recordedAt: IsoDateTime;
  status: string | null;
  quality: AnalyticsQuality | null;
  detail: string | null;
}
export interface AnalyticsTimelinePage extends WithPeriod {
  items: AnalyticsTimelineEvent[];
  nextCursor: string | null;
}
export interface MetricDetailAnalytics extends WithPeriod {
  metric: AnalyticsMetricDefinition;
  includesUnreviewed: boolean;
  bucket: AnalyticsBucket;
  series: (MetricSeries & { buckets: AnalyticsBucketPoint[] })[];
}
export interface PeriodComparisonAnalytics extends WithPeriod {
  metric: AnalyticsMetricDefinition;
  previousPeriod: AnalyticsPeriod | null;
  groups: { group: AnalyticsGroup; previous: AnalyticsAggregate; current: AnalyticsAggregate; comparison: AnalyticsComparison }[];
}

// ── 관리자(운영 수치만) ──────────────────────────────────────────────────────

export interface AnalyticsDurationStats {
  /** 시간을 잰 실행 수. 0이면 p50·p95는 null */
  samples: number;
  p50Ms: number | null;
  p95Ms: number | null;
}
export interface AdminOperationsAnalytics extends WithPeriod {
  bucket: AnalyticsBucket;
  buckets: { bucket: string; total: number; succeeded: number; failed: number }[];
  jobs: { total: number; succeeded: number; failed: number; cancelled: number; open: number };
  /** 실패 / (성공 + 실패). 취소와 진행 중은 빼며, 끝난 작업이 없으면 null */
  failureRate: number | null;
  processing: AnalyticsDurationStats;
  queueWait: AnalyticsDurationStats;
}
export interface AdminAiJobAnalytics extends WithPeriod {
  types: { jobType: string; total: number; succeeded: number; failed: number; cancelled: number; open: number; failureRate: number | null; processing: AnalyticsDurationStats }[];
  errors: { jobType: string; code: string; count: number }[];
}
export interface AdminModelStatusAnalytics extends WithPeriod {
  engines: { analysisType: string; engineName: string; engineVersion: string; engineKind: string; modelVersion: string | null; results: number; lastUsedAt: IsoDateTime }[];
  languageModels: { feature: 'KNOWLEDGE' | 'COPILOT'; modelId: string; isMock: boolean; runs: number; lastUsedAt: IsoDateTime }[];
}

// ── STEP 19 입력 ─────────────────────────────────────────────────────────────

export const ANALYTICS_REPORT_SECTIONS = ['POSTURE', 'MOTION', 'GAIT', 'EXERCISE', 'CONSULTATION', 'COPILOT', 'DATA_QUALITY'] as const;
export type AnalyticsReportSection = (typeof ANALYTICS_REPORT_SECTIONS)[number];
/** 리포트가 쓰는 유일한 통계 입력. 화면과 같은 서비스가 만들므로 화면과 리포트의 숫자가 같다. */
export interface AnalyticsReportInput {
  contractVersion: typeof ANALYTICS_CONTRACT_VERSION;
  patientReference: { patientId: Uuid; patientCode: string };
  organizationReference: { organizationId: Uuid; name: string };
  reportingPeriod: AnalyticsPeriod;
  selectedSections: AnalyticsReportSection[];
  metricDefinitions: AnalyticsMetricDefinition[];
  timeSeries: { source: MeasurementSource; metricId: string; groupKey: string; groupLabel: string; points: AnalyticsPoint[]; totalSessions: number }[];
  aggregateMetrics: { source: MeasurementSource; metricId: string; groupKey: string; aggregate: AnalyticsAggregate }[];
  comparisonResults: { source: MeasurementSource; metricId: string; groupKey: string; change: AnalyticsComparison }[];
  exercise: ExerciseAnalytics | null;
  consultation: ConsultationAnalytics | null;
  dataQuality: DataQualityAnalytics['sources'];
  reviewedRecords: { measurementSessions: number; confirmedNotes: number; approvedCopilotDrafts: number };
  /** 값의 출처. 리포트에는 순번만 싣고 내부 ID는 싣지 않는다 */
  evidenceReferences: { kind: 'ANALYSIS' | 'SOAP' | 'COPILOT_DRAFT'; sourceId: Uuid; version: string; occurredAt: IsoDateTime }[];
  limitations: string[];
  sourceVersions: { source: MeasurementSource; algorithmVersion: string; protocolVersion: string | null }[];
}

// ── 실행 중 검증 ─────────────────────────────────────────────────────────────

/** 응답 어디에도 NaN·Infinity가 없는지, 값과 상태가 어긋나지 않는지 확인한다. 문제의 위치를 돌려준다(빈 배열 = 정상). */
export function analyticsContractErrors(v: unknown, path = '$'): string[] {
  if (typeof v === 'number') return Number.isFinite(v) ? [] : [`${path}: NOT_FINITE`];
  if (Array.isArray(v)) return v.flatMap((x, i) => analyticsContractErrors(x, `${path}[${i}]`));
  if (!v || typeof v !== 'object') return v === undefined ? [`${path}: UNDEFINED`] : typeof v === 'bigint' ? [`${path}: BIGINT`] : [];
  const o = v as Record<string, unknown>;
  const errors = Object.entries(o).flatMap(([k, x]) => analyticsContractErrors(x, `${path}.${k}`));
  if ('measuredAt' in o && 'value' in o && 'unit' in o) {
    if (o.quality === 'INSUFFICIENT' && o.value !== null) errors.push(`${path}: VALUE_WITH_INSUFFICIENT_QUALITY`);
    if (Number.isNaN(Date.parse(String(o.measuredAt)))) errors.push(`${path}: MEASURED_AT`);
  }
  if ('delta' in o && 'status' in o && o.status === 'NOT_COMPARABLE' && (o.delta !== null || o.percent !== null)) errors.push(`${path}: DELTA_WITHOUT_COMPARISON`);
  return errors;
}

/**
 * 화면용 최솟값·최댓값 간추리기. 구간마다 가장 낮은 점과 높은 점을 남기고 null(끊긴 곳)은 지우지 않는다.
 * 저장된 값이나 통계에는 쓰지 않는다.
 */
export function minMaxDownsample<T>(rows: readonly T[], valueOf: (r: T) => number | null, maxPoints: number): T[] {
  if (rows.length <= maxPoints || maxPoints < 6) return [...rows];
  const size = Math.ceil(rows.length / Math.floor(maxPoints / 3));
  const keep = new Set<number>([0, rows.length - 1]);
  for (let i = 0; i < rows.length; i += size) {
    let lo = -1;
    let hi = -1;
    let gap = -1;
    for (let j = i; j < Math.min(rows.length, i + size); j++) {
      const v = valueOf(rows[j]!);
      if (v === null) {
        if (gap < 0) gap = j;
        continue;
      }
      if (lo < 0 || v < valueOf(rows[lo]!)!) lo = j;
      if (hi < 0 || v > valueOf(rows[hi]!)!) hi = j;
    }
    for (const j of [lo, hi, gap]) if (j >= 0) keep.add(j);
  }
  return [...keep].toSorted((a, b) => a - b).map((i) => rows[i]!);
}
