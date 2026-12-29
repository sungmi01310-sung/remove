/**
 * STEP 10 운동 동작 분석(MOTION_ANALYSIS · exercise-motion-analysis) 계약.
 * 기준: apps/ai-server/app/schemas/exercise_motion.py (Pydantic → contracts/ai-contract.schema.json)
 *
 * - 값은 2D 영상 투영 각도(PROJECTED_2D_ANGLE)이며 각도계 측정과 같지 않다.
 * - 진단·정상/비정상 판정·0~100 점수·처방 필드는 없다. 측정 불가는 null + 사유(0으로 대체하지 않음).
 * - 반복 기준값은 엔지니어링 설정(DEMO_ENGINEERING_CONFIG) 또는 치료사가 정한 설정(THERAPIST_DEFINED_CONFIG)이다.
 */
import type { Uuid } from './common.js';
import type { PoseInferenceSource, PoseModelVariant } from './pose.js';
import type { FacingDirection, PoseChunkRef, PoseModelInfo } from './posture.js';

export const EXERCISE_MOTION_ENGINE_NAME = 'exercise-motion-analysis';
export const EXERCISE_MOTION_ALGORITHM_VERSION = '1.0.0';
export const EXERCISE_DEFINITION_SCHEMA_VERSION = '1.0';
export const EXERCISE_CAPTURE_PROTOCOL_VERSION = '1.0';

export const EXERCISE_TYPES = ['ELBOW_FLEXION_EXTENSION', 'KNEE_FLEXION_EXTENSION', 'LATERAL_ARM_RAISE'] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];
export const ANALYZED_BODY_SIDES = ['LEFT', 'RIGHT'] as const;
export type AnalyzedBodySide = (typeof ANALYZED_BODY_SIDES)[number];
export const EXERCISE_CAPTURE_VIEWS = ['FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN'] as const;
export type ExerciseCaptureView = (typeof EXERCISE_CAPTURE_VIEWS)[number];
export const EXERCISE_QUALITY_STATUSES = ['VALID', 'LIMITED', 'INSUFFICIENT_DATA', 'UNSUPPORTED_PROTOCOL', 'NOT_ANALYZABLE'] as const;
export type ExerciseQualityStatus = (typeof EXERCISE_QUALITY_STATUSES)[number];
export const EXERCISE_REPETITION_STATUSES = ['COMPLETED', 'PARTIAL', 'INTERRUPTED', 'REJECTED_BY_ANALYSIS_RULE'] as const;
export type ExerciseRepetitionStatus = (typeof EXERCISE_REPETITION_STATUSES)[number];
export type ReferenceMotionSource = 'SYNTHETIC_REFERENCE' | 'CONSENTED_DEMO_REFERENCE' | 'THERAPIST_APPROVED_REFERENCE';
export type ReferenceApprovalStatus = 'APPROVED' | 'TECHNICAL_DEMO_ONLY' | 'PENDING' | 'RETIRED';
export type ReferenceComparisonStatus = 'COMPARED' | 'COMPARISON_NOT_AVAILABLE' | 'REFERENCE_INCOMPATIBLE';
export type ThresholdSource = 'DEMO_ENGINEERING_CONFIG' | 'THERAPIST_DEFINED_CONFIG';
export type AngleConvention = 'FLEXION_PROXY_180_MINUS_INTERIOR' | 'INTERIOR_ANGLE';
export type MotionDirection = 'INCREASING' | 'DECREASING';
export type SmoothingMethod = 'SAVITZKY_GOLAY' | 'MEDIAN' | 'EMA' | 'NONE';
type Num = number | null;

/** 운동별 Primary Metric과 관절 Landmark(MediaPipe 33 index) — registry.py와 같다 */
export const EXERCISE_METRICS = {
  ELBOW_FLEXION_EXTENSION: {
    metric: 'ELBOW_FLEXION_PROXY_DEG',
    convention: 'FLEXION_PROXY_180_MINUS_INTERIOR',
    joint: 'ELBOW',
    landmarks: { LEFT: [11, 13, 15], RIGHT: [12, 14, 16] },
    views: { LEFT: ['LEFT_SIDE'], RIGHT: ['RIGHT_SIDE'] },
  },
  KNEE_FLEXION_EXTENSION: {
    metric: 'KNEE_FLEXION_PROXY_DEG',
    convention: 'FLEXION_PROXY_180_MINUS_INTERIOR',
    joint: 'KNEE',
    landmarks: { LEFT: [23, 25, 27], RIGHT: [24, 26, 28] },
    views: { LEFT: ['LEFT_SIDE'], RIGHT: ['RIGHT_SIDE'] },
  },
  LATERAL_ARM_RAISE: {
    metric: 'SHOULDER_ELEVATION_PROXY_DEG',
    convention: 'INTERIOR_ANGLE',
    joint: 'SHOULDER',
    landmarks: { LEFT: [23, 11, 13], RIGHT: [24, 12, 14] },
    views: { LEFT: ['FRONT'], RIGHT: ['FRONT'] },
  },
} as const satisfies Record<
  ExerciseType,
  {
    metric: string;
    convention: AngleConvention;
    joint: 'ELBOW' | 'KNEE' | 'SHOULDER';
    landmarks: Record<AnalyzedBodySide, readonly [number, number, number]>;
    views: Record<AnalyzedBodySide, readonly ExerciseCaptureView[]>;
  }
>;

/** 분석 정의 원문(DB exercise_analysis_definitions.config). 키는 Python registry가 엄격히 검증한다 */
export interface ExerciseDefinitionConfig {
  schemaVersion: string;
  analysisDefinitionVersion: string;
  exerciseType: ExerciseType;
  primaryMetric: string;
  angleConvention: AngleConvention;
  supportedSides: AnalyzedBodySide[];
  supportedCaptureViews: Partial<Record<AnalyzedBodySide, ExerciseCaptureView[]>>;
  requiredLandmarks: Partial<Record<AnalyzedBodySide, [number, number, number]>>;
  motionDirection: MotionDirection;
  lowerEnterThreshold: number;
  lowerExitThreshold: number;
  upperExitThreshold: number;
  upperEnterThreshold: number;
  minAmplitudeDeg: number;
  minDwellMs: number;
  minRepDurationMs: number;
  maxRepDurationMs: number;
  maxFrameGapMs: number;
  minObservationCoverage: number;
  minVisibility: number;
  minPresence: number;
  minVectorLengthRatio: number;
  maxInterpolationGapMs: number;
  minSegmentDurationMs: number;
  smoothing: {
    method: SmoothingMethod;
    windowMs: number;
    polyOrder: number;
    resampleIntervalMs: number;
    medianWindow: number;
    emaTauMs: number;
    fallback: SmoothingMethod;
  };
  dtw: { featureScaleDeg: number; windowRatio: number; maxSequenceLength: number; resampleIntervalMs: number };
  referenceCompatibilityRules: { requireSameCaptureView: boolean; requireSameBodySide: boolean; requireSameExerciseVersion: boolean };
  thresholdSource: ThresholdSource;
}

export interface ExerciseDefinitionSnapshot {
  definitionId: Uuid;
  definitionVersion: string;
  configurationHash: string;
  exerciseVersionId: Uuid;
  exerciseVersion: number;
  config: Record<string, unknown>;
}

export interface ReferenceMotionSnapshot {
  referenceId: Uuid;
  referenceVersion: number;
  exerciseType: ExerciseType;
  exerciseDefinitionVersion: string;
  exerciseVersionId: Uuid | null;
  bodySide: AnalyzedBodySide;
  captureView: ExerciseCaptureView;
  coordinateSystem: 'IMAGE_CARTESIAN_PX';
  angleConvention: AngleConvention;
  angleMetric: string;
  samplingIntervalMs: number;
  samples: number[];
  smoothingConfig: Record<string, unknown>;
  algorithmVersion: string;
  source: ReferenceMotionSource;
  checksum: string;
  approvalStatus: ReferenceApprovalStatus;
}

export interface ExerciseMotionAnalysisInput {
  motionSessionId: Uuid;
  exerciseType: ExerciseType;
  analyzedBodySide: AnalyzedBodySide;
  captureView: ExerciseCaptureView;
  facingDirection: FacingDirection;
  cameraMirrored: boolean | null;
  captureProtocolVersion: string;
  algorithmVersion: string;
  landmarkSource: PoseInferenceSource;
  coordinateSchemaVersion: string;
  poseModel: PoseModelInfo;
  definition: ExerciseDefinitionSnapshot;
  reference: ReferenceMotionSnapshot | null;
  chunks: PoseChunkRef[];
}

/** 완료 반복 기준 시간 통계(tempo.py _stats) — 완료 반복이 없으면 모두 null */
export interface DurationStats {
  mean: Num;
  median: Num;
  iqr: Num;
  min: Num;
  max: Num;
}

export interface TempoSummary {
  completedRepetitionCount: number;
  totalMotionDurationMs: Num;
  sumRepetitionDurationMs: Num;
  meanRepetitionDurationMs: Num;
  medianRepetitionDurationMs: Num;
  repetitionDurationIqrMs: Num;
  minRepetitionDurationMs: Num;
  maxRepetitionDurationMs: Num;
  ascentDurationMs: DurationStats;
  descentDurationMs: DurationStats;
  peakHoldDurationMs: DurationStats;
}

/** 반복 간 변동(consistency.py) — 점수가 아니라 분포 통계 */
export interface RobustStats {
  sampleCount: number;
  median: Num;
  iqr: Num;
  mad: Num;
  std: Num;
  min: Num;
  max: Num;
}

export interface ConsistencySummary {
  basis: 'COMPLETED_REPETITIONS';
  maximumAngle: RobustStats;
  minimumAngle: RobustStats;
  observedAngleRange: RobustStats;
  durationMs: RobustStats;
  observationCoverage: RobustStats;
  restPhaseAngle: RobustStats;
}

export interface InputModelProvenance {
  poseModelName: string;
  poseModelVariant: PoseModelVariant;
  poseModelVersion: string;
  poseModelChecksum: string;
  sdkVersion: string;
  coordinateSchemaVersion: string;
}

export interface CaptureProtocolSummary {
  captureView: ExerciseCaptureView;
  facingDirection: FacingDirection;
  cameraMirrored: boolean | null;
  captureProtocolVersion: string;
  supported: boolean;
  flags: string[];
  shoulderTrunkRatio: Num;
  selectedSideVisibilityMedian: Num;
  oppositeSideVisibilityMedian: Num;
  subjectJumpCount: number;
}

export interface ObservationSummary {
  totalFrames: number;
  timestampValidFrames: number;
  duplicateTimestampFrames: number;
  reversedTimestampFrames: number;
  nonFiniteTimestampFrames: number;
  validAngleFrames: number;
  interpolatedFrames: number;
  invalidReasons: Record<string, number>;
  observationCoverage: Num;
  recordingDurationMs: Num;
  analyzedDurationMs: Num;
  medianIntervalMs: Num;
  maxIntervalMs: Num;
  observedFps: Num;
  segmentCount: number;
  analyzableSegmentCount: number;
  segmentBreaks: Record<string, number>;
}

export interface AngleMetricInfo {
  metricCode: string;
  role: 'PRIMARY' | 'SUPPORTING';
  unit: 'DEGREE';
  joint: 'ELBOW' | 'KNEE' | 'SHOULDER';
  bodySide: AnalyzedBodySide;
  coordinateSystem: 'IMAGE_CARTESIAN_PX';
  measurementKind: 'PROJECTED_2D_ANGLE';
  angleConvention: AngleConvention;
  landmarkIndices: number[];
  landmarkNames: string[];
  measurementLimitations: string[];
  algorithmVersion: string;
}

export interface JointAngleSummary {
  primaryMetric: string;
  metrics: AngleMetricInfo[];
  smoothingMethod: SmoothingMethod;
  smoothingMethodsUsed: Record<string, number>;
  motionDirection: MotionDirection;
}

export interface MovementRange {
  metricCode: string;
  basis: 'SMOOTHED' | 'RAW_OBSERVED';
  validSampleCount: number;
  observedDurationMs: Num;
  minimumAngle: Num;
  maximumAngle: Num;
  observedAngleRange: Num;
  medianAngle: Num;
  percentile05: Num;
  percentile95: Num;
  robustAngleRange: Num;
  unavailableReason: string | null;
}

export interface MovementRangeSummary {
  smoothed: MovementRange;
  raw: MovementRange;
}

export interface VelocityStats {
  sampleCount: number;
  meanSignedAngularVelocity: Num;
  meanAbsoluteAngularVelocity: Num;
  medianAbsoluteAngularVelocity: Num;
  peakAbsoluteAngularVelocity: Num;
  peakPositiveAngularVelocity: Num;
  peakNegativeAngularVelocity: Num;
}

export interface AngularVelocitySummary {
  unit: 'DEGREE_PER_SECOND';
  smoothed: VelocityStats;
  raw: VelocityStats;
}

export interface RepetitionSummary {
  countStatus: 'DETERMINED' | 'NOT_DETERMINABLE';
  /** NOT_DETERMINABLE이면 null(0으로 대체하지 않음) */
  repetitionCount: number | null;
  completed: number;
  partial: number;
  interrupted: number;
  rejected: number;
  notDeterminableReason: string | null;
}

export interface ExerciseRepetitionResult {
  repetitionIndex: number;
  countedNumber: number | null;
  status: ExerciseRepetitionStatus;
  segmentId: number;
  startedAtMs: number;
  peakAtMs: number;
  endedAtMs: number;
  durationMs: number;
  ascentDurationMs: number;
  descentDurationMs: number;
  peakHoldDurationMs: Num;
  minimumAngle: Num;
  maximumAngle: Num;
  observedAngleRange: Num;
  rawObservedMinimumAngle: Num;
  rawObservedMaximumAngle: Num;
  meanAbsoluteAngularVelocity: Num;
  peakAngularVelocity: Num;
  ascentMeanAngularVelocity: Num;
  descentMeanAngularVelocity: Num;
  observationCoverage: Num;
  frameCount: number;
  missingFrameCount: number;
  qualityFlags: string[];
}

export interface ReferenceInfo {
  referenceId: Uuid;
  referenceVersion: number;
  source: ReferenceMotionSource;
  checksum: string;
  approvalStatus: string;
  captureView: ExerciseCaptureView;
  bodySide: AnalyzedBodySide;
  angleMetric: string;
}

export interface RepetitionComparison {
  repetitionIndex: number;
  status: 'COMPARED' | 'COMPARISON_NOT_AVAILABLE';
  reason: string | null;
  rawDistance: Num;
  normalizedDistance: Num;
  pathLength: number | null;
  observedSequenceLength: number;
  referenceSequenceLength: number;
  observedDurationMs: number;
  durationDifferenceMs: number;
  rangeDifference: Num;
}

export interface DtwAlignment {
  repetitionIndex: number;
  referenceSamples: number[];
  observedSamples: number[];
  /** [referenceIndex, observedIndex] (0-based) */
  path: [number, number][];
  sampleIntervalMs: number;
}

export interface ReferenceComparison {
  status: ReferenceComparisonStatus;
  reasons: string[];
  reference: ReferenceInfo | null;
  featureScaleDeg: number;
  warpWindowRatio: number;
  maxSequenceLength: number;
  medianNormalizedDistance: Num;
  minNormalizedDistance: Num;
  maxNormalizedDistance: Num;
  comparedRepetitionCount: number;
  referenceDurationMs: Num;
  referenceAngleRange: Num;
  repetitions: RepetitionComparison[];
  alignment: DtwAlignment | null;
}

export interface TimeSeriesSegment {
  segmentId: number;
  startedBy: string;
  startMs: number;
  endMs: number;
  frameCount: number;
  interpolatedFrames: number;
  analyzable: boolean;
  smoothingMethod: string;
  fallbackReason: string | null;
  flags: string[];
}

export interface StateTransitionLog {
  tMs: number;
  segmentId: number;
  fromState: string;
  toState: string;
  reason: string;
}

/** 프레임별 시계열(열 배열). RustFS 아티팩트로 저장되고 DB에는 참조만 남는다 */
export interface ExerciseTimeSeries {
  frameIndex: number[];
  timestampMs: Num[];
  segmentId: (number | null)[];
  rawAngle: Num[];
  interpolatedAngle: Num[];
  smoothedAngle: Num[];
  angularVelocity: Num[];
  rawAngularVelocity: Num[];
  valid: boolean[];
  interpolated: boolean[];
  invalidReason: (string | null)[];
  segments: TimeSeriesSegment[];
  stateTransitions: StateTransitionLog[];
  stateTransitionsTruncated: boolean;
}

export interface ExerciseMotionAnalysisOutput {
  schemaVersion: '1.0';
  algorithmVersion: string;
  engineType: 'GEOMETRY_ALGORITHM';
  engineName: typeof EXERCISE_MOTION_ENGINE_NAME;
  motionSessionId: Uuid;
  exerciseType: ExerciseType;
  exerciseVersionId: Uuid;
  exerciseVersion: number;
  definitionId: Uuid;
  definitionVersion: string;
  definitionHash: string;
  thresholdSource: ThresholdSource;
  definitionSnapshot: Record<string, unknown>;
  inputArtifactHash: string;
  inputSource: PoseInferenceSource;
  analysisSource: 'SERVER_GEOMETRY';
  inputModelProvenance: InputModelProvenance;
  coordinateSystem: 'IMAGE_CARTESIAN_PX';
  measurementKind: 'PROJECTED_2D_ANGLE';
  captureProtocol: CaptureProtocolSummary;
  analyzedBodySide: AnalyzedBodySide;
  qualityStatus: ExerciseQualityStatus;
  qualityFlags: string[];
  observationSummary: ObservationSummary;
  jointAngleSummary: JointAngleSummary;
  movementRangeSummary: MovementRangeSummary;
  angularVelocitySummary: AngularVelocitySummary;
  repetitionSummary: RepetitionSummary;
  repetitions: ExerciseRepetitionResult[];
  tempoSummary: TempoSummary;
  consistencySummary: ConsistencySummary;
  referenceComparison: ReferenceComparison;
  timeSeries: ExerciseTimeSeries;
  limitations: string[];
  /** 실행 메타데이터(재현성 비교 제외) */
  processingTimeMs: number;
  stageTimingsMs: Record<string, number>;
}

/** 재현성 비교에서 제외하는 실행 메타데이터 필드 */
export const EXERCISE_NON_DETERMINISTIC_FIELDS = ['processingTimeMs', 'stageTimingsMs'] as const;

// ── canonical JSON (Python registry.canonical_json과 같은 문자열 — 교차 언어 Fixture로 검증) ──

/**
 * 정렬된 키, 공백 없음, 숫자는 ECMAScript 표기(JSON.stringify). undefined 키는 제외하고,
 * 비유한 숫자·안전 정수 범위 밖 정수는 거부한다(Python과 같은 규칙).
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('configuration values must be finite');
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw new RangeError('integer exceeds the safe integer range');
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new TypeError(`unsupported configuration value: ${typeof value}`);
}

type Keys<T> = readonly (keyof T)[];
/** 스키마 properties와의 일치 검사용 키 목록 (tests/ai-contract.test.ts) */
export const EXERCISE_CONTRACT_KEYS = {
  ExerciseDefinitionSnapshot: ['definitionId', 'definitionVersion', 'configurationHash', 'exerciseVersionId', 'exerciseVersion', 'config'] satisfies Keys<ExerciseDefinitionSnapshot>,
  ReferenceMotionSnapshot: [
    'referenceId', 'referenceVersion', 'exerciseType', 'exerciseDefinitionVersion', 'exerciseVersionId', 'bodySide', 'captureView', 'coordinateSystem',
    'angleConvention', 'angleMetric', 'samplingIntervalMs', 'samples', 'smoothingConfig', 'algorithmVersion', 'source', 'checksum', 'approvalStatus',
  ] satisfies Keys<ReferenceMotionSnapshot>,
  ExerciseMotionAnalysisInput: [
    'motionSessionId', 'exerciseType', 'analyzedBodySide', 'captureView', 'facingDirection', 'cameraMirrored', 'captureProtocolVersion', 'algorithmVersion',
    'landmarkSource', 'coordinateSchemaVersion', 'poseModel', 'definition', 'reference', 'chunks',
  ] satisfies Keys<ExerciseMotionAnalysisInput>,
  InputModelProvenance: ['poseModelName', 'poseModelVariant', 'poseModelVersion', 'poseModelChecksum', 'sdkVersion', 'coordinateSchemaVersion'] satisfies Keys<InputModelProvenance>,
  CaptureProtocolSummary: [
    'captureView', 'facingDirection', 'cameraMirrored', 'captureProtocolVersion', 'supported', 'flags', 'shoulderTrunkRatio', 'selectedSideVisibilityMedian',
    'oppositeSideVisibilityMedian', 'subjectJumpCount',
  ] satisfies Keys<CaptureProtocolSummary>,
  ObservationSummary: [
    'totalFrames', 'timestampValidFrames', 'duplicateTimestampFrames', 'reversedTimestampFrames', 'nonFiniteTimestampFrames', 'validAngleFrames', 'interpolatedFrames',
    'invalidReasons', 'observationCoverage', 'recordingDurationMs', 'analyzedDurationMs', 'medianIntervalMs', 'maxIntervalMs', 'observedFps', 'segmentCount',
    'analyzableSegmentCount', 'segmentBreaks',
  ] satisfies Keys<ObservationSummary>,
  AngleMetricInfo: [
    'metricCode', 'role', 'unit', 'joint', 'bodySide', 'coordinateSystem', 'measurementKind', 'angleConvention', 'landmarkIndices', 'landmarkNames',
    'measurementLimitations', 'algorithmVersion',
  ] satisfies Keys<AngleMetricInfo>,
  JointAngleSummary: ['primaryMetric', 'metrics', 'smoothingMethod', 'smoothingMethodsUsed', 'motionDirection'] satisfies Keys<JointAngleSummary>,
  MovementRange: [
    'metricCode', 'basis', 'validSampleCount', 'observedDurationMs', 'minimumAngle', 'maximumAngle', 'observedAngleRange', 'medianAngle', 'percentile05',
    'percentile95', 'robustAngleRange', 'unavailableReason',
  ] satisfies Keys<MovementRange>,
  MovementRangeSummary: ['smoothed', 'raw'] satisfies Keys<MovementRangeSummary>,
  VelocityStats: [
    'sampleCount', 'meanSignedAngularVelocity', 'meanAbsoluteAngularVelocity', 'medianAbsoluteAngularVelocity', 'peakAbsoluteAngularVelocity',
    'peakPositiveAngularVelocity', 'peakNegativeAngularVelocity',
  ] satisfies Keys<VelocityStats>,
  AngularVelocitySummary: ['unit', 'smoothed', 'raw'] satisfies Keys<AngularVelocitySummary>,
  RepetitionSummary: ['countStatus', 'repetitionCount', 'completed', 'partial', 'interrupted', 'rejected', 'notDeterminableReason'] satisfies Keys<RepetitionSummary>,
  ExerciseRepetitionResult: [
    'repetitionIndex', 'countedNumber', 'status', 'segmentId', 'startedAtMs', 'peakAtMs', 'endedAtMs', 'durationMs', 'ascentDurationMs', 'descentDurationMs',
    'peakHoldDurationMs', 'minimumAngle', 'maximumAngle', 'observedAngleRange', 'rawObservedMinimumAngle', 'rawObservedMaximumAngle', 'meanAbsoluteAngularVelocity',
    'peakAngularVelocity', 'ascentMeanAngularVelocity', 'descentMeanAngularVelocity', 'observationCoverage', 'frameCount', 'missingFrameCount', 'qualityFlags',
  ] satisfies Keys<ExerciseRepetitionResult>,
  ReferenceInfo: ['referenceId', 'referenceVersion', 'source', 'checksum', 'approvalStatus', 'captureView', 'bodySide', 'angleMetric'] satisfies Keys<ReferenceInfo>,
  RepetitionComparison: [
    'repetitionIndex', 'status', 'reason', 'rawDistance', 'normalizedDistance', 'pathLength', 'observedSequenceLength', 'referenceSequenceLength',
    'observedDurationMs', 'durationDifferenceMs', 'rangeDifference',
  ] satisfies Keys<RepetitionComparison>,
  DtwAlignment: ['repetitionIndex', 'referenceSamples', 'observedSamples', 'path', 'sampleIntervalMs'] satisfies Keys<DtwAlignment>,
  ReferenceComparison: [
    'status', 'reasons', 'reference', 'featureScaleDeg', 'warpWindowRatio', 'maxSequenceLength', 'medianNormalizedDistance', 'minNormalizedDistance',
    'maxNormalizedDistance', 'comparedRepetitionCount', 'referenceDurationMs', 'referenceAngleRange', 'repetitions', 'alignment',
  ] satisfies Keys<ReferenceComparison>,
  TimeSeriesSegment: [
    'segmentId', 'startedBy', 'startMs', 'endMs', 'frameCount', 'interpolatedFrames', 'analyzable', 'smoothingMethod', 'fallbackReason', 'flags',
  ] satisfies Keys<TimeSeriesSegment>,
  StateTransitionLog: ['tMs', 'segmentId', 'fromState', 'toState', 'reason'] satisfies Keys<StateTransitionLog>,
  ExerciseTimeSeries: [
    'frameIndex', 'timestampMs', 'segmentId', 'rawAngle', 'interpolatedAngle', 'smoothedAngle', 'angularVelocity', 'rawAngularVelocity', 'valid', 'interpolated',
    'invalidReason', 'segments', 'stateTransitions', 'stateTransitionsTruncated',
  ] satisfies Keys<ExerciseTimeSeries>,
  ExerciseMotionAnalysisOutput: [
    'schemaVersion', 'algorithmVersion', 'engineType', 'engineName', 'motionSessionId', 'exerciseType', 'exerciseVersionId', 'exerciseVersion', 'definitionId',
    'definitionVersion', 'definitionHash', 'thresholdSource', 'definitionSnapshot', 'inputArtifactHash', 'inputSource', 'analysisSource', 'inputModelProvenance',
    'coordinateSystem', 'measurementKind', 'captureProtocol', 'analyzedBodySide', 'qualityStatus', 'qualityFlags', 'observationSummary', 'jointAngleSummary',
    'movementRangeSummary', 'angularVelocitySummary', 'repetitionSummary', 'repetitions', 'tempoSummary', 'consistencySummary', 'referenceComparison', 'timeSeries',
    'limitations', 'processingTimeMs', 'stageTimingsMs',
  ] satisfies Keys<ExerciseMotionAnalysisOutput>,
} as const;
