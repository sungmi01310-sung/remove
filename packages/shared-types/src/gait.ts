/**
 * STEP 12 보행 분석(GAIT_ANALYSIS — gait-analysis 엔진, GEOMETRY_ALGORITHM) 계약·API 모델.
 *
 * 기준: apps/ai-server/app/schemas/gait.py (Pydantic) → contracts/ai-contract.schema.json
 * - 이벤트는 영상 좌표로 추정한 Proxy(INITIAL_CONTACT_PROXY·FOOT_OFF_PROXY)다. 지면 접촉 센서·Force Plate 값이 아니다.
 * - 거리 단위는 PIXEL·BODY_SCALE_RATIO만. STEP_LENGTH_CM·STRIDE_LENGTH_CM·WALKING_SPEED_MPS는 비활성(공간 보정 없음).
 * - 측정 불가 = null + 사유. 점수·정상/비정상·진단·낙상 위험 필드는 없다.
 * - STEP 11 운동 분류 모델과 연결하지 않는다(보행은 그 모델의 지원 클래스가 아님).
 */
import type { Uuid } from './common.js';
import type { PoseInferenceSource } from './pose.js';
import type { PoseChunkRef, PoseModelInfo } from './posture.js';

export const GAIT_ENGINE_NAME = 'gait-analysis';
/** apps/ai-server/app/analysis/gait/constants.py ALGORITHM_VERSION과 같아야 한다 */
export const GAIT_ALGORITHM_VERSION = '1.0.0';
export const GAIT_CAPTURE_PROTOCOL_VERSION = '1.0';
export const GAIT_CAPTURE_VIEWS = ['FRONT', 'BACK', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN'] as const;
export type GaitCaptureView = (typeof GAIT_CAPTURE_VIEWS)[number];
export const WALKING_DIRECTIONS = ['IMAGE_LEFT_TO_RIGHT', 'IMAGE_RIGHT_TO_LEFT', 'TOWARDS_CAMERA', 'AWAY_FROM_CAMERA', 'UNKNOWN'] as const;
export type WalkingDirection = (typeof WALKING_DIRECTIONS)[number];
export const WALKING_MODES = ['OVERGROUND', 'TREADMILL', 'UNKNOWN'] as const;
export type WalkingMode = (typeof WALKING_MODES)[number];
/** MVP 지원 프로토콜: 고정 카메라 측면 직선 보행(OVERGROUND). 그 외는 UNSUPPORTED_PROTOCOL 결과 */
export const GAIT_SUPPORTED_VIEWS: readonly GaitCaptureView[] = ['LEFT_SIDE', 'RIGHT_SIDE'];
export const GAIT_SUPPORTED_DIRECTIONS: readonly WalkingDirection[] = ['IMAGE_LEFT_TO_RIGHT', 'IMAGE_RIGHT_TO_LEFT'];
export const GAIT_QUALITY_STATUSES = ['VALID', 'LIMITED', 'INSUFFICIENT_DATA', 'UNSUPPORTED_PROTOCOL', 'NOT_ANALYZABLE'] as const;
export type GaitQualityStatus = (typeof GAIT_QUALITY_STATUSES)[number];
export type GaitSide = 'LEFT' | 'RIGHT';
export type GaitEventType = 'INITIAL_CONTACT_PROXY' | 'FOOT_OFF_PROXY';
export type DirectionStatus = 'DIRECTION_CONFIRMED' | 'DIRECTION_UNCERTAIN' | 'DIRECTION_MISMATCH' | 'TURN_DETECTED' | 'STATIONARY';
export type WalkingSegmentLabel =
  | 'PREPARATION'
  | 'WALKING_CANDIDATE'
  | 'VALID_WALKING_SEGMENT'
  | 'STOPPED'
  | 'TURNING'
  | 'LOST_TRACKING'
  | 'INSUFFICIENT_DATA';
export type GaitCycleStatus = 'COMPLETE' | 'PARTIAL' | 'INTERRUPTED' | 'LIMITED';

export interface GaitAnalysisInput {
  motionSessionId: Uuid;
  captureView: GaitCaptureView;
  walkingDirection: WalkingDirection;
  walkingMode: WalkingMode;
  cameraMirrored: boolean | null;
  captureProtocolVersion: string;
  algorithmVersion: string;
  landmarkSource: PoseInferenceSource;
  coordinateSchemaVersion: string;
  poseModel: PoseModelInfo;
  chunks: PoseChunkRef[];
}

export interface GaitPoseProvenance {
  poseModelName: string | null;
  poseModelVariant: 'LITE' | 'FULL' | 'HEAVY' | null;
  poseModelVersion: string | null;
  poseModelChecksum: string | null;
  sdkVersion: string | null;
  coordinateSchemaVersion: string;
}

export interface GaitCaptureProtocol {
  captureView: GaitCaptureView;
  walkingDirection: WalkingDirection;
  walkingMode: WalkingMode;
  cameraMirrored: boolean | null;
  supported: boolean;
  flags: string[];
  supportedProtocol: 'FIXED_CAMERA_SIDE_VIEW_STRAIGHT_OVERGROUND';
  captureProtocolVersion: string;
}

export interface GaitObservationSummary {
  totalFrames: number;
  timestampValidFrames: number;
  duplicateTimestampFrames: number;
  reversedTimestampFrames: number;
  nonFiniteTimestampFrames: number;
  poseDetectedFrames: number;
  hipCenterValidFrames: number;
  singleHipFallbackFrames: number;
  heelValidFrames: Record<GaitSide, number>;
  toeValidFrames: Record<GaitSide, number>;
  lowerBodyInvalidReasons: Record<string, number>;
  recordingDurationMs: number | null;
  medianIntervalMs: number | null;
  maxIntervalMs: number | null;
  /** 실제 관측 Timestamp 기준(재표본화 FPS 아님) */
  observedFps: number | null;
  representativeTorsoScalePx: number | null;
  torsoScaleRelativeIqr: number | null;
  segmentCount: number;
  segmentBreaks: Record<string, number>;
  footObservationCoverageInValidWalking: Record<GaitSide, number | null>;
}

export interface GaitWalkingSegment {
  segmentId: number;
  label: WalkingSegmentLabel;
  startMs: number;
  endMs: number;
  durationMs: number;
  reason: string | null;
  evidence: string | null;
}

export interface GaitDirectionSummary {
  status: DirectionStatus;
  reason: string | null;
  selectedDirectionSign: -1 | 1 | null;
  observedDirectionSign: -1 | 1 | null;
  robustSlopeBodyScalePerSecond: number | null;
  netDisplacementBodyScale: number | null;
  directionConsistency: number | null;
  movingWindowCount: number;
  turnCount: number;
  method: 'THEIL_SEN_HIP_CENTER_X';
  flags: string[];
}

export interface GaitEvent {
  eventId: string | null;
  eventType: GaitEventType;
  bodySide: GaitSide;
  walkingSegmentId: number | null;
  timestampMs: number;
  supportingFrameIndices: number[];
  candidatePeakValue: number | null;
  prominence: number | null;
  peakWidthMs: number | null;
  detectionMethod: 'D_FULL';
  qualityStatus: 'ACCEPTED_PROXY' | 'REJECTED';
  qualityFlags: string[];
  accepted: boolean;
  rejectionReason: string | null;
  unit: 'BODY_SCALE_RATIO';
}

export interface GaitEventSummary {
  detectionMethod: 'D_FULL';
  candidateCount: number;
  acceptedCount: number;
  rejectedCount: number;
  rejectionReasons: Record<string, number>;
  sequenceMismatchCount: number;
  bySide: Record<GaitSide, Record<string, number>>;
  eventDefinition: Record<string, string>;
  reference: string;
}

export interface GaitStepSummary {
  observedContactCount: number;
  leftObservedContactCount: number;
  rightObservedContactCount: number;
  /** 품질 부족이면 null(0이 아님) */
  estimatedStepCount: number | null;
  incompleteEventCount: number;
  rejectedEventCount: number;
  status: 'DETERMINED' | 'UNDETERMINED';
  countingRule: 'ONE_ACCEPTED_INITIAL_CONTACT_PROXY_PER_STEP_OBSERVED_ONLY';
}

export interface GaitStepInterval {
  name: 'LEFT_STEP_TIME' | 'RIGHT_STEP_TIME';
  side: GaitSide;
  walkingSegmentId: number;
  startEventId: string;
  endEventId: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  valid: boolean;
  reason: string | null;
}

export interface GaitCadenceSummary {
  unit: 'STEPS_PER_MINUTE';
  value: number | null;
  validStepIntervalCount: number;
  totalValidStepIntervalDurationMs: number | null;
  meanStepTimeMs: number | null;
  minimumRequiredIntervals: number;
  unavailableReason: string | null;
}

export interface GaitCycle {
  cycleId: string;
  bodySide: GaitSide;
  walkingSegmentId: number;
  startContactEventId: string | null;
  endContactEventId: string | null;
  footOffEventId: string | null;
  startTimeMs: number;
  endTimeMs: number;
  durationMs: number | null;
  cycleStatus: GaitCycleStatus;
  strideTimeValid: boolean;
  stanceProxyMs: number | null;
  swingProxyMs: number | null;
  stanceProxyPercent: number | null;
  swingProxyPercent: number | null;
  qualityFlags: string[];
}

export interface GaitStrideSummary {
  cycles: GaitCycle[];
  bySide: Record<GaitSide, { strideTimeValidCount: number; completeCycleCount: number; medianStrideTimeMs: number | null }>;
}

export interface GaitSymmetryComparison {
  metric: string;
  unit: 'MILLISECOND' | 'DEGREE' | 'SECOND';
  aggregation: 'MEDIAN';
  left: number | null;
  right: number | null;
  leftCount: number;
  rightCount: number;
  signedDifference: number | null;
  absoluteDifference: number | null;
  /** 100 × (L − R) / ((L + R) / 2) — 산술 비교이며 정상·비정상 판정 아님 */
  symmetryIndexPercent: number | null;
  absoluteSymmetryIndexPercent: number | null;
  status: 'COMPARED' | 'NOT_COMPARED';
  reason: string | null;
}

export interface GaitMetric {
  code: string;
  value: number;
  unit: 'count' | 'steps_per_min' | 'ms';
}

export interface GaitWaveformSide {
  metric: string;
  unit: 'DEGREE';
  cycleCount: number;
  median: (number | null)[];
  q1: (number | null)[];
  q3: (number | null)[];
  validCycleCount: number[];
  cycleDurationsMs: (number | null)[];
}

export interface GaitAnalysisOutput {
  schemaVersion: '1.0';
  algorithmVersion: string;
  algorithmConfigHash: string;
  engineName: 'gait-analysis';
  engineType: 'GEOMETRY_ALGORITHM';
  analysisSource: 'SERVER_GEOMETRY';
  motionSessionId: Uuid;
  inputSource: PoseInferenceSource;
  inputPoseModelProvenance: GaitPoseProvenance;
  inputArtifactHash: string;
  coordinateSystem: 'IMAGE_CARTESIAN_PX';
  captureProtocol: GaitCaptureProtocol;
  calibrationStatus: 'UNCALIBRATED';
  torsoScalePolicy: 'SESSION_MEDIAN_TORSO_SCALE';
  measurementLimitations: string[];
  metricRegistry: Record<string, unknown>[];
  observationSummary: GaitObservationSummary;
  qualityStatus: GaitQualityStatus;
  qualityFlags: string[];
  insufficientReasons: string[];
  walkingSegments: GaitWalkingSegment[];
  directionSummary: GaitDirectionSummary | null;
  periodicitySummary: Record<string, unknown>[];
  eventSummary: GaitEventSummary;
  events: GaitEvent[];
  stepSummary: GaitStepSummary;
  stepIntervals: GaitStepInterval[];
  cadenceSummary: GaitCadenceSummary;
  strideSummary: GaitStrideSummary;
  stanceSwingProxySummary: {
    bySide: Partial<Record<GaitSide, { cycleCount: number; medianStanceProxyPercent: number | null; medianSwingProxyPercent: number | null; medianStanceProxyMs: number | null; medianSwingProxyMs: number | null }>>;
    unavailableReason: string | null;
    naming?: string;
  };
  jointAngleSummary: Record<string, unknown>;
  symmetrySummary: GaitSymmetryComparison[];
  variabilitySummary: Record<string, unknown>;
  waveformSummary: { points: number; xUnit?: string; basis?: string; knee: Partial<Record<GaitSide, GaitWaveformSide>>; leftRightDtw: Record<string, unknown> | null };
  displacementSummary: Record<string, unknown> | null;
  metrics: GaitMetric[];
  stateTransitions: Record<string, unknown>[];
  /** 대용량 시계열 — Worker가 Object Storage에 저장하고 DB 결과에서는 제거 */
  timeSeries: GaitTimeSeries | null;
  processingTimeMs: number;
  stageTimingsMs: Record<string, number>;
}

export interface GaitTimeSeriesGrid {
  segmentId: number;
  startMs: number | null;
  intervalMs: number;
  length: number;
  validWalking: boolean[];
  leftHeelRaw: (number | null)[];
  leftHeelSmoothed: (number | null)[];
  leftHeelSupport: boolean[];
  leftToeRaw: (number | null)[];
  leftToeSmoothed: (number | null)[];
  rightHeelRaw: (number | null)[];
  rightHeelSmoothed: (number | null)[];
  rightHeelSupport: boolean[];
  rightToeRaw: (number | null)[];
  rightToeSmoothed: (number | null)[];
}

export interface GaitTimeSeries {
  frames: Record<string, (number | boolean | null)[]>;
  grids: GaitTimeSeriesGrid[];
  acceptedEventIds: string[];
  units: Record<string, string>;
}

// ── API 모델 ────────────────────────────────────────────────────────────────

export type GaitReviewDecision = 'REVIEWED' | 'REJECTED';

export interface GaitResultSummary {
  /** 동의가 없어 측정값을 비운 목록 행(치료사). 측정하지 못한 것과 구분한다 */
  valuesHidden?: boolean;
  id: Uuid;
  aiJobId: Uuid;
  patientId: Uuid;
  motionSessionId: Uuid;
  captureView: GaitCaptureView;
  walkingDirection: WalkingDirection;
  walkingMode: WalkingMode;
  algorithmVersion: string;
  algorithmConfigHash: string | null;
  inputSource: string;
  qualityStatus: GaitQualityStatus;
  estimatedStepCount: number | null;
  cadenceStepsPerMin: number | null;
  meanStepTimeMs: number | null;
  leftMedianStrideTimeMs: number | null;
  rightMedianStrideTimeMs: number | null;
  /** valuesHidden이면 null(0으로 바꾸지 않음) */
  validCycleCount: number | null;
  recordingDurationMs: number | null;
  reviewStatus: GaitReviewDecision | 'NOT_REVIEWED';
  publication: 'PUBLISHED' | 'PRIVATE';
  createdAt: string;
}

export interface GaitResultReviewView {
  id: Uuid;
  decision: GaitReviewDecision;
  note: string | null;
  reviewerName: string;
  createdAt: string;
}

export interface GaitResultDetail extends GaitResultSummary {
  analysis: Omit<GaitAnalysisOutput, 'timeSeries'>;
  engineName: string;
  engineVersion: string;
  publishedAt: string | null;
  sessionStartedAt: string | null;
  timeSeriesAvailable: boolean;
  reviews: GaitResultReviewView[];
}

export interface GaitTimeSeriesView {
  resultId: Uuid;
  /** 저장 시 기록한 SHA-256과 일치함을 서버가 확인한 시계열 */
  timeSeries: GaitTimeSeries;
}

export type GaitComparisonStatus = 'COMPARABLE' | 'COMPARISON_LIMITED' | 'NOT_COMPARABLE';

export interface GaitMetricComparison {
  code: string;
  unit: string;
  previousValue: number | null;
  currentValue: number | null;
  /** current − previous. 비교 불가면 null. 회복·악화를 판정하지 않는다 */
  delta: number | null;
  status: GaitComparisonStatus;
  reasons: string[];
}

export interface GaitComparisonView {
  previousId: Uuid;
  currentId: Uuid;
  status: GaitComparisonStatus;
  reasons: string[];
  metrics: GaitMetricComparison[];
  note: string;
}

type Keys<T> = readonly (keyof T)[];
/** 스키마 properties와의 일치 검사용 키 목록 (tests/ai-contract.test.ts) */
export const GAIT_CONTRACT_KEYS = {
  GaitAnalysisInput: [
    'motionSessionId', 'captureView', 'walkingDirection', 'walkingMode', 'cameraMirrored', 'captureProtocolVersion', 'algorithmVersion', 'landmarkSource', 'coordinateSchemaVersion', 'poseModel', 'chunks',
  ] satisfies Keys<GaitAnalysisInput>,
  GaitAnalysisOutput: [
    'schemaVersion', 'algorithmVersion', 'algorithmConfigHash', 'engineName', 'engineType', 'analysisSource', 'motionSessionId', 'inputSource', 'inputPoseModelProvenance',
    'inputArtifactHash', 'coordinateSystem', 'captureProtocol', 'calibrationStatus', 'torsoScalePolicy', 'measurementLimitations', 'metricRegistry', 'observationSummary',
    'qualityStatus', 'qualityFlags', 'insufficientReasons', 'walkingSegments', 'directionSummary', 'periodicitySummary', 'eventSummary', 'events', 'stepSummary', 'stepIntervals',
    'cadenceSummary', 'strideSummary', 'stanceSwingProxySummary', 'jointAngleSummary', 'symmetrySummary', 'variabilitySummary', 'waveformSummary', 'displacementSummary',
    'metrics', 'stateTransitions', 'timeSeries', 'processingTimeMs', 'stageTimingsMs',
  ] satisfies Keys<GaitAnalysisOutput>,
  GaitPoseProvenance: ['poseModelName', 'poseModelVariant', 'poseModelVersion', 'poseModelChecksum', 'sdkVersion', 'coordinateSchemaVersion'] satisfies Keys<GaitPoseProvenance>,
  GaitCaptureProtocol: ['captureView', 'walkingDirection', 'walkingMode', 'cameraMirrored', 'supported', 'flags', 'supportedProtocol', 'captureProtocolVersion'] satisfies Keys<GaitCaptureProtocol>,
  GaitObservationSummary: [
    'totalFrames', 'timestampValidFrames', 'duplicateTimestampFrames', 'reversedTimestampFrames', 'nonFiniteTimestampFrames', 'poseDetectedFrames', 'hipCenterValidFrames',
    'singleHipFallbackFrames', 'heelValidFrames', 'toeValidFrames', 'lowerBodyInvalidReasons', 'recordingDurationMs', 'medianIntervalMs', 'maxIntervalMs', 'observedFps',
    'representativeTorsoScalePx', 'torsoScaleRelativeIqr', 'segmentCount', 'segmentBreaks', 'footObservationCoverageInValidWalking',
  ] satisfies Keys<GaitObservationSummary>,
  GaitWalkingSegment: ['segmentId', 'label', 'startMs', 'endMs', 'durationMs', 'reason', 'evidence'] satisfies Keys<GaitWalkingSegment>,
  GaitDirectionSummary: [
    'status', 'reason', 'selectedDirectionSign', 'observedDirectionSign', 'robustSlopeBodyScalePerSecond', 'netDisplacementBodyScale', 'directionConsistency',
    'movingWindowCount', 'turnCount', 'method', 'flags',
  ] satisfies Keys<GaitDirectionSummary>,
  GaitEvent: [
    'eventId', 'eventType', 'bodySide', 'walkingSegmentId', 'timestampMs', 'supportingFrameIndices', 'candidatePeakValue', 'prominence', 'peakWidthMs', 'detectionMethod',
    'qualityStatus', 'qualityFlags', 'accepted', 'rejectionReason', 'unit',
  ] satisfies Keys<GaitEvent>,
  GaitEventSummary: [
    'detectionMethod', 'candidateCount', 'acceptedCount', 'rejectedCount', 'rejectionReasons', 'sequenceMismatchCount', 'bySide', 'eventDefinition', 'reference',
  ] satisfies Keys<GaitEventSummary>,
  GaitStepSummary: [
    'observedContactCount', 'leftObservedContactCount', 'rightObservedContactCount', 'estimatedStepCount', 'incompleteEventCount', 'rejectedEventCount', 'status', 'countingRule',
  ] satisfies Keys<GaitStepSummary>,
  GaitStepInterval: ['name', 'side', 'walkingSegmentId', 'startEventId', 'endEventId', 'startMs', 'endMs', 'durationMs', 'valid', 'reason'] satisfies Keys<GaitStepInterval>,
  GaitCadenceSummary: [
    'unit', 'value', 'validStepIntervalCount', 'totalValidStepIntervalDurationMs', 'meanStepTimeMs', 'minimumRequiredIntervals', 'unavailableReason',
  ] satisfies Keys<GaitCadenceSummary>,
  GaitCycle: [
    'cycleId', 'bodySide', 'walkingSegmentId', 'startContactEventId', 'endContactEventId', 'footOffEventId', 'startTimeMs', 'endTimeMs', 'durationMs', 'cycleStatus',
    'strideTimeValid', 'stanceProxyMs', 'swingProxyMs', 'stanceProxyPercent', 'swingProxyPercent', 'qualityFlags',
  ] satisfies Keys<GaitCycle>,
  GaitStrideSummary: ['cycles', 'bySide'] satisfies Keys<GaitStrideSummary>,
  GaitSymmetryComparison: [
    'metric', 'unit', 'aggregation', 'left', 'right', 'leftCount', 'rightCount', 'signedDifference', 'absoluteDifference', 'symmetryIndexPercent',
    'absoluteSymmetryIndexPercent', 'status', 'reason',
  ] satisfies Keys<GaitSymmetryComparison>,
  GaitMetric: ['code', 'value', 'unit'] satisfies Keys<GaitMetric>,
} as const;
