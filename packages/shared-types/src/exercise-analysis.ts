/**
 * STEP 10 운동 동작 분석 — API 조회 모델과 분석 정의 검증(브라우저·서버 공용).
 *
 * - 결과 수치는 2D 영상 추정 좌표로 계산한 각도(PROJECTED_2D_ANGLE)이며 진단·정상 판정·점수·처방이 아니다.
 * - 반복 판정 임계값은 공학 설정(DEMO_ENGINEERING_CONFIG / THERAPIST_DEFINED_CONFIG)이다.
 * - validateExerciseDefinitionConfig()는 AI 서버 registry.definition_from_snapshot()과 같은 규칙이다
 *   (contracts/fixtures/exercise-definition-validation.json으로 두 구현의 판정이 같은지 테스트).
 */
import type { Uuid } from './common.js';
import {
  ANALYZED_BODY_SIDES,
  EXERCISE_DEFINITION_SCHEMA_VERSION,
  EXERCISE_METRICS,
  EXERCISE_TYPES,
  canonicalJson,
  type AnalyzedBodySide,
  type ExerciseCaptureView,
  type ExerciseDefinitionConfig,
  type ExerciseMotionAnalysisOutput,
  type ExerciseQualityStatus,
  type ExerciseTimeSeries,
  type ExerciseType,
  type ReferenceApprovalStatus,
  type ReferenceComparisonStatus,
  type ReferenceMotionSource,
  type ThresholdSource,
} from './exercise-motion.js';

// ── 분석 정의 검증 ───────────────────────────────────────────────────────────

const TOP_KEYS = [
  'schemaVersion', 'analysisDefinitionVersion', 'exerciseType', 'primaryMetric', 'angleConvention', 'supportedSides', 'supportedCaptureViews',
  'requiredLandmarks', 'motionDirection', 'lowerEnterThreshold', 'lowerExitThreshold', 'upperExitThreshold', 'upperEnterThreshold', 'minAmplitudeDeg',
  'minDwellMs', 'minRepDurationMs', 'maxRepDurationMs', 'maxFrameGapMs', 'minObservationCoverage', 'minVisibility', 'minPresence', 'minVectorLengthRatio',
  'maxInterpolationGapMs', 'minSegmentDurationMs', 'smoothing', 'dtw', 'referenceCompatibilityRules', 'thresholdSource',
] as const;
const SMOOTHING_KEYS = ['method', 'windowMs', 'polyOrder', 'resampleIntervalMs', 'medianWindow', 'emaTauMs', 'fallback'] as const;
const DTW_KEYS = ['featureScaleDeg', 'windowRatio', 'maxSequenceLength', 'resampleIntervalMs'] as const;
const RULE_KEYS = ['requireSameCaptureView', 'requireSameBodySide', 'requireSameExerciseVersion'] as const;
const SMOOTHING_METHODS = ['SAVITZKY_GOLAY', 'MEDIAN', 'EMA', 'NONE'];
const VIEW_VALUES = ['FRONT', 'LEFT_SIDE', 'RIGHT_SIDE'];
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v) && Math.abs(v) <= MAX_SAFE;

/**
 * 분석 정의 원문을 검증한다. 오류 코드 목록을 반환(빈 배열 = 유효).
 * 모르는 키·누락 키·범위 밖 값·임계값 순서 위반·Metric과 맞지 않는 Landmark를 거부한다.
 */
export function validateExerciseDefinitionConfig(cfg: unknown): string[] {
  if (!isObj(cfg)) return ['NOT_AN_OBJECT'];
  const errors: string[] = [];
  const exact = (o: Record<string, unknown>, keys: readonly string[], where: string) => {
    const allowed = new Set(keys);
    if (Object.keys(o).some((k) => !allowed.has(k))) errors.push(`UNKNOWN_KEY:${where}`);
  };
  exact(cfg, TOP_KEYS, 'definition');
  if (cfg.schemaVersion !== EXERCISE_DEFINITION_SCHEMA_VERSION) errors.push('SCHEMA_VERSION');
  const type = cfg.exerciseType as ExerciseType;
  if (!(EXERCISE_TYPES as readonly string[]).includes(String(type))) return [...errors, 'EXERCISE_TYPE'];
  const spec = EXERCISE_METRICS[type];
  if (cfg.primaryMetric !== spec.metric) errors.push('PRIMARY_METRIC');
  if (cfg.angleConvention !== spec.convention) errors.push('ANGLE_CONVENTION');
  const v = typeof cfg.analysisDefinitionVersion === 'string' ? cfg.analysisDefinitionVersion : '';
  if (!v || v.length > 40) errors.push('DEFINITION_VERSION');
  if (cfg.motionDirection !== 'INCREASING' && cfg.motionDirection !== 'DECREASING') errors.push('MOTION_DIRECTION');
  if (cfg.thresholdSource !== 'DEMO_ENGINEERING_CONFIG' && cfg.thresholdSource !== 'THERAPIST_DEFINED_CONFIG') errors.push('THRESHOLD_SOURCE');

  const sides = cfg.supportedSides;
  if (!Array.isArray(sides) || !sides.length || sides.some((s) => !(ANALYZED_BODY_SIDES as readonly string[]).includes(String(s)))) {
    errors.push('SUPPORTED_SIDES');
  }
  const views = cfg.supportedCaptureViews;
  const lms = cfg.requiredLandmarks;
  if (!isObj(views) || !isObj(lms)) errors.push('VIEWS_OR_LANDMARKS');
  else if (Array.isArray(sides)) {
    for (const side of [...new Set([...Object.keys(views), ...Object.keys(lms)])]) {
      if (!sides.includes(side)) errors.push('UNSUPPORTED_SIDE_ENTRY');
    }
    for (const side of sides as AnalyzedBodySide[]) {
      const vs = views[side];
      if (!Array.isArray(vs) || !vs.length || vs.some((x) => !VIEW_VALUES.includes(String(x)))) errors.push(`VIEWS:${side}`);
      const lm = lms[side];
      const want = spec.landmarks[side] as readonly number[] | undefined;
      if (!Array.isArray(lm) || !want || lm.length !== want.length || lm.some((x, i) => x !== want[i])) errors.push(`LANDMARKS:${side}`);
    }
  }

  const n = (key: string) => {
    const x = cfg[key];
    if (typeof x === 'boolean' || !isNum(x)) {
      errors.push(`NUMBER:${key}`);
      return NaN;
    }
    return x;
  };
  const le = n('lowerEnterThreshold');
  const lx = n('lowerExitThreshold');
  const ux = n('upperExitThreshold');
  const ue = n('upperEnterThreshold');
  for (const [k, x] of [['lowerEnterThreshold', le], ['lowerExitThreshold', lx], ['upperExitThreshold', ux], ['upperEnterThreshold', ue]] as const) {
    if (Number.isFinite(x) && (x < 0 || x > 180)) errors.push(`RANGE:${k}`);
  }
  if ([le, lx, ux, ue].every(Number.isFinite) && !(le < lx && lx < ux && ux < ue)) errors.push('THRESHOLD_ORDER');
  const amp = n('minAmplitudeDeg');
  if (Number.isFinite(amp) && [le, ue].every(Number.isFinite) && !(amp > 0 && amp <= ue - le)) errors.push('MIN_AMPLITUDE');
  const dwell = n('minDwellMs');
  if (Number.isFinite(dwell) && (dwell < 0 || dwell > 5000)) errors.push('MIN_DWELL');
  const minRep = n('minRepDurationMs');
  const maxRep = n('maxRepDurationMs');
  if (Number.isFinite(minRep) && Number.isFinite(maxRep) && !(minRep > 0 && minRep < maxRep && maxRep <= 120_000)) errors.push('REP_DURATION');
  const gap = n('maxFrameGapMs');
  if (Number.isFinite(gap) && !(gap > 0 && gap <= 5000)) errors.push('MAX_FRAME_GAP');
  const cov = n('minObservationCoverage');
  if (Number.isFinite(cov) && !(cov > 0 && cov <= 1)) errors.push('MIN_COVERAGE');
  for (const k of ['minVisibility', 'minPresence']) {
    const x = n(k);
    if (Number.isFinite(x) && (x < 0 || x > 1)) errors.push(`RANGE:${k}`);
  }
  const vlr = n('minVectorLengthRatio');
  if (Number.isFinite(vlr) && !(vlr > 0 && vlr < 0.5)) errors.push('MIN_VECTOR_LENGTH_RATIO');
  const interp = n('maxInterpolationGapMs');
  if (Number.isFinite(interp) && Number.isFinite(gap) && !(interp >= 0 && interp < gap)) errors.push('MAX_INTERPOLATION_GAP');
  const seg = n('minSegmentDurationMs');
  if (Number.isFinite(seg) && seg < 0) errors.push('MIN_SEGMENT_DURATION');

  const sm = cfg.smoothing;
  const dtw = cfg.dtw;
  const rules = cfg.referenceCompatibilityRules;
  if (!isObj(sm) || !isObj(dtw) || !isObj(rules)) return [...errors, 'NESTED_OBJECTS'];
  exact(sm, SMOOTHING_KEYS, 'smoothing');
  exact(dtw, DTW_KEYS, 'dtw');
  exact(rules, RULE_KEYS, 'referenceCompatibilityRules');
  if (!SMOOTHING_METHODS.includes(String(sm.method)) || !SMOOTHING_METHODS.includes(String(sm.fallback))) errors.push('SMOOTHING_METHOD');
  for (const k of ['windowMs', 'resampleIntervalMs', 'emaTauMs']) if (typeof sm[k] === 'boolean' || !isNum(sm[k])) errors.push(`NUMBER:smoothing.${k}`);
  for (const k of ['polyOrder', 'medianWindow']) if (typeof sm[k] === 'boolean' || !isInt(sm[k])) errors.push(`INTEGER:smoothing.${k}`);
  if (sm.fallback === 'SAVITZKY_GOLAY') errors.push('SMOOTHING_FALLBACK');
  if ((sm.method === 'SAVITZKY_GOLAY' || sm.fallback === 'SAVITZKY_GOLAY') && isInt(sm.polyOrder) && isNum(sm.windowMs) && isNum(sm.resampleIntervalMs)) {
    if (!(sm.polyOrder > 0 && sm.polyOrder <= 5) || sm.windowMs <= 0 || sm.resampleIntervalMs <= 0) errors.push('SAVITZKY_GOLAY');
  }
  if (isInt(sm.medianWindow) && (sm.medianWindow < 1 || sm.medianWindow % 2 === 0 || sm.medianWindow > 31)) errors.push('MEDIAN_WINDOW');
  if (isNum(sm.emaTauMs) && sm.emaTauMs <= 0) errors.push('EMA_TAU');
  for (const k of ['featureScaleDeg', 'windowRatio', 'resampleIntervalMs']) if (typeof dtw[k] === 'boolean' || !isNum(dtw[k])) errors.push(`NUMBER:dtw.${k}`);
  if (typeof dtw.maxSequenceLength === 'boolean' || !isInt(dtw.maxSequenceLength)) errors.push('INTEGER:dtw.maxSequenceLength');
  if (isNum(dtw.featureScaleDeg) && isNum(dtw.windowRatio) && (dtw.featureScaleDeg <= 0 || dtw.windowRatio < 0 || dtw.windowRatio > 1)) errors.push('DTW_SCALE_WINDOW');
  if (isInt(dtw.maxSequenceLength) && isNum(dtw.resampleIntervalMs) && (dtw.maxSequenceLength < 2 || dtw.maxSequenceLength > 2000 || dtw.resampleIntervalMs <= 0)) errors.push('DTW_SEQUENCE');
  for (const k of RULE_KEYS) if (typeof rules[k] !== 'boolean') errors.push(`BOOLEAN:${k}`);
  try {
    canonicalJson(cfg);
  } catch {
    errors.push('NOT_CANONICALIZABLE');
  }
  return [...new Set(errors)];
}

/** Reference 체크섬 대상 문자열(sha256은 호출 측에서 계산 — Python reference_motion.reference_checksum과 같다) */
export function referenceChecksumPayload(angleMetric: string, samples: readonly number[], samplingIntervalMs: number): string {
  return canonicalJson({ angleMetric, samples: [...samples], samplingIntervalMs });
}

// ── API 모델 ────────────────────────────────────────────────────────────────

export type ExerciseReviewDecision = 'REVIEWED' | 'REJECTED';

export interface ExerciseAnalysisDefinitionView {
  id: Uuid;
  exerciseTemplateId: Uuid;
  exerciseName: string;
  exerciseVersion: number;
  exerciseType: ExerciseType;
  definitionVersion: string;
  configurationHash: string;
  thresholdSource: ThresholdSource;
  config: ExerciseDefinitionConfig;
  createdAt: string;
  retiredAt: string | null;
  active: boolean;
}

export interface CreateExerciseDefinitionRequest {
  exerciseTemplateId: Uuid;
  /** thresholdSource는 THERAPIST_DEFINED_CONFIG여야 한다(데모 설정은 seed만 만든다) */
  config: ExerciseDefinitionConfig;
}

export interface ExerciseReferenceMotionView {
  id: Uuid;
  definitionId: Uuid;
  exerciseTemplateId: Uuid;
  exerciseType: ExerciseType;
  referenceVersion: number;
  bodySide: AnalyzedBodySide;
  captureView: ExerciseCaptureView;
  angleMetric: string;
  samplingIntervalMs: number;
  samples: number[];
  source: ReferenceMotionSource;
  approvalStatus: ReferenceApprovalStatus;
  checksum: string;
  createdAt: string;
  retiredAt: string | null;
}

/** 지원 운동 목록(촬영 화면의 운동·측면·촬영 방향 선택) — 사용 중 정의가 있는 게시된 운동 버전만 */
export interface ExerciseAnalysisCatalogItem {
  exerciseTemplateId: Uuid;
  exerciseName: string;
  exerciseVersion: number;
  exerciseType: ExerciseType;
  definitionId: Uuid;
  definitionVersion: string;
  thresholdSource: ThresholdSource;
  supportedSides: AnalyzedBodySide[];
  supportedCaptureViews: Partial<Record<AnalyzedBodySide, ExerciseCaptureView[]>>;
  primaryMetric: string;
  angleConvention: string;
  requiredLandmarks: Partial<Record<AnalyzedBodySide, [number, number, number]>>;
}

export interface ExerciseResultSummary {
  /** 동의가 없어 측정값을 비운 목록 행(치료사). 측정하지 못한 것과 구분한다 */
  valuesHidden?: boolean;
  id: Uuid;
  aiJobId: Uuid;
  patientId: Uuid;
  motionSessionId: Uuid;
  exerciseType: ExerciseType;
  analyzedBodySide: AnalyzedBodySide;
  captureView: ExerciseCaptureView;
  algorithmVersion: string;
  definitionVersion: string;
  thresholdSource: ThresholdSource;
  inputSource: string;
  qualityStatus: ExerciseQualityStatus;
  /** countStatus가 NOT_DETERMINABLE이면 null(0으로 바꾸지 않음) */
  repetitionCount: number | null;
  countStatus: 'DETERMINED' | 'NOT_DETERMINABLE';
  primaryMetric: string;
  observedAngleRange: number | null;
  referenceComparisonStatus: ReferenceComparisonStatus;
  reviewStatus: ExerciseReviewDecision | 'NOT_REVIEWED';
  publication: 'PUBLISHED' | 'PRIVATE';
  createdAt: string;
}

export interface ExerciseResultReviewView {
  id: Uuid;
  decision: ExerciseReviewDecision;
  note: string | null;
  reviewerName: string;
  createdAt: string;
}

export interface ExerciseResultDetail extends ExerciseResultSummary {
  /** 엔진 출력(시계열 제외 — /time-series에서 별도 조회) */
  analysis: Omit<ExerciseMotionAnalysisOutput, 'timeSeries'>;
  engineName: string;
  engineVersion: string;
  publishedAt: string | null;
  sessionStartedAt: string | null;
  timeSeriesAvailable: boolean;
  reviews: ExerciseResultReviewView[];
}

export interface ExerciseTimeSeriesView {
  resultId: Uuid;
  /** 저장 시 기록한 SHA-256과 일치함을 서버가 확인한 시계열 */
  timeSeries: ExerciseTimeSeries;
}

export type ExerciseComparisonStatus = 'COMPARABLE' | 'COMPARISON_LIMITED' | 'NOT_COMPARABLE';

export interface ExerciseMetricComparison {
  code: string;
  unit: string;
  previousValue: number | null;
  currentValue: number | null;
  /** current − previous. 비교 불가면 null */
  delta: number | null;
  status: ExerciseComparisonStatus;
  reasons: string[];
}

export interface ExerciseComparisonView {
  previousId: Uuid;
  currentId: Uuid;
  status: ExerciseComparisonStatus;
  reasons: string[];
  metrics: ExerciseMetricComparison[];
  note: string;
}
