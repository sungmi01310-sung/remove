/**
 * STEP 09 자세 측정(POSTURE_ANALYSIS) 계약 — 기준: apps/ai-server/app/schemas/posture.py (Pydantic → JSON Schema).
 *
 * - 영상 투영(2D) 기반 기하 측정값이다. 진단·정상/비정상 판정·점수·처방 필드는 없다.
 * - 측정 불가는 value=null + qualityStatus=UNAVAILABLE (0으로 표현하지 않음).
 * - provenance.landmarkSource = 원본 좌표 출처(브라우저 추론이면 CLIENT_MODEL 유지), analysisSource = SERVER_GEOMETRY.
 */
import type { IsoDateTime, Uuid } from './common.js';
import type { PoseInferenceSource, PoseModelVariant } from './pose.js';

export const POSTURE_ALGORITHM_VERSION = '1.0.0';
export const POSTURE_CAPTURE_PROTOCOL_VERSION = '1.0';

export const POSTURE_CAPTURE_VIEWS = ['FRONT', 'LEFT_SIDE', 'RIGHT_SIDE', 'UNKNOWN'] as const;
export type PostureCaptureView = (typeof POSTURE_CAPTURE_VIEWS)[number];
export const FACING_DIRECTIONS = ['IMAGE_LEFT', 'IMAGE_RIGHT', 'UNKNOWN'] as const;
export type FacingDirection = (typeof FACING_DIRECTIONS)[number];

/** Metric Registry(app/analysis/posture/registry.py)와 같은 코드·순서 — 계약 테스트가 확인 */
export const POSTURE_METRIC_DEFINITIONS = [
  { code: 'SHOULDER_TILT_DEG', unit: 'deg', views: ['FRONT'] },
  { code: 'SHOULDER_HEIGHT_OFFSET_RATIO', unit: 'ratio', views: ['FRONT'] },
  { code: 'HIP_LINE_TILT_DEG', unit: 'deg', views: ['FRONT'] },
  { code: 'HIP_HEIGHT_OFFSET_RATIO', unit: 'ratio', views: ['FRONT'] },
  { code: 'FRONT_TRUNK_LEAN_DEG', unit: 'deg', views: ['FRONT'] },
  { code: 'TRUNK_LATERAL_OFFSET_RATIO', unit: 'ratio', views: ['FRONT'] },
  { code: 'HEAD_TILT_2D_DEG', unit: 'deg', views: ['FRONT'] },
  { code: 'SIDE_HEAD_SHOULDER_OFFSET_RATIO', unit: 'ratio', views: ['LEFT_SIDE', 'RIGHT_SIDE'] },
  { code: 'SIDE_HEAD_SHOULDER_IMAGE_OFFSET_RATIO', unit: 'ratio', views: ['LEFT_SIDE', 'RIGHT_SIDE'] },
  { code: 'EAR_SHOULDER_LINE_ANGLE_DEG', unit: 'deg', views: ['LEFT_SIDE', 'RIGHT_SIDE'] },
  { code: 'SIDE_TRUNK_LEAN_DEG', unit: 'deg', views: ['LEFT_SIDE', 'RIGHT_SIDE'] },
] as const;
export type PostureMetricCodeV1 = (typeof POSTURE_METRIC_DEFINITIONS)[number]['code'];
export type PostureMetricUnit = 'deg' | 'ratio';
export type MetricQualityStatus = 'AVAILABLE' | 'LIMITED' | 'UNAVAILABLE';
export type SessionQualityStatus = 'SUFFICIENT_DATA' | 'PARTIAL_DATA' | 'INSUFFICIENT_DATA';

export interface PoseChunkRef {
  bucket: string;
  key: string;
  sizeBytes: number;
  sha256: string;
  sequenceNumber: number;
}

export interface PoseModelInfo {
  name: string;
  variant: PoseModelVariant;
  version: string;
  checksum: string;
  sdkVersion: string;
}

export interface PostureAnalysisInput {
  motionSessionId: Uuid;
  captureView: PostureCaptureView;
  facingDirection: FacingDirection;
  cameraMirrored: boolean | null;
  captureProtocolVersion: string;
  algorithmVersion: string;
  landmarkSource: PoseInferenceSource;
  coordinateSchemaVersion: string;
  poseModel: PoseModelInfo;
  chunks: PoseChunkRef[];
}

export interface PostureProvenance {
  landmarkSource: PoseInferenceSource;
  analysisSource: 'SERVER_GEOMETRY';
  poseModelName: string;
  poseModelVariant: PoseModelVariant;
  poseModelVersion: string;
  poseModelChecksum: string;
  coordinateSchemaVersion: string;
}

export interface PostureQuality {
  status: SessionQualityStatus;
  totalFrames: number;
  usableTimestampFrames: number;
  analysisWindowFrames: number;
  detectedFramesInWindow: number;
  framesWithAnyValidMetric: number;
  duplicateTimestampFrames: number;
  gapCount: number;
  maxIntervalMs: number | null;
  medianIntervalMs: number | null;
  observedFps: number | null;
  recordingDurationMs: number | null;
  analysisWindowStartMs: number | null;
  analysisWindowEndMs: number | null;
  warmupApplied: boolean;
  segmentCount: number;
  visibilityProvided: boolean;
  qualityFlags: string[];
}

export interface PostureMetricResult {
  code: string;
  displayName: string;
  unit: PostureMetricUnit;
  value: number | null;
  qualityStatus: MetricQualityStatus;
  qualityFlags: string[];
  invalidReasons: Record<string, number>;
  validSamples: number;
  invalidSamples: number;
  coverageRatio: number | null;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  std: number | null;
  q1: number | null;
  q3: number | null;
  iqr: number | null;
  mad: number | null;
  meanMinusMedian: number | null;
  outlierCount: number;
  outlierCheckApplied: boolean;
  medianExcludingOutliers: number | null;
  signDefinition: string;
  metricVersion: string;
}

export interface PostureFrameSeries {
  relativeTimeMs: number[];
  inAnalysisWindow: boolean[];
  values: Record<string, (number | null)[]>;
  downsampled: boolean;
}

export interface PostureRepresentativeFrame {
  frameIndex: number;
  relativeTimeMs: number;
  frameWidth: number;
  frameHeight: number;
  /** 33 × [x, y, visibility] 정규화(원본 영상 기준) */
  landmarks: (number | null)[][];
  metricValues: Record<string, number | null>;
}

export interface PostureAnalysisOutput {
  schemaVersion: '1.0';
  motionSessionId: Uuid;
  algorithmVersion: string;
  metricDefinitionVersion: string;
  qualityConfigVersion: string;
  configurationHash: string;
  inputManifestHash: string;
  captureProtocolVersion: string;
  captureView: PostureCaptureView;
  facingDirection: FacingDirection;
  cameraMirrored: boolean | null;
  coordinateSpace: 'IMAGE_CARTESIAN';
  provenance: PostureProvenance;
  quality: PostureQuality;
  metrics: PostureMetricResult[];
  frameSeries: PostureFrameSeries;
  representativeFrame: PostureRepresentativeFrame | null;
}

// ── API(NestJS) ──

export type PostureReviewDecision = 'REVIEWED' | 'REJECTED';
export type PosturePublication = 'PRIVATE' | 'PUBLISHED';

export interface CreatePostureAnalysisRequest {
  analysisType: 'POSTURE_ANALYSIS';
  motionSessionId: Uuid;
  /** 같은 세션·같은 알고리즘 버전 결과가 있어도 새 작업을 만든다(이전 결과 보존) */
  reanalyze?: boolean;
}

export interface PostureReviewView {
  id: Uuid;
  decision: PostureReviewDecision;
  note: string | null;
  reviewerName: string | null;
  createdAt: IsoDateTime;
}

export interface PostureResultSummary {
  /** 동의가 없어 측정값을 비운 목록 행(치료사). 측정하지 못한 것과 구분한다 */
  valuesHidden?: boolean;
  id: Uuid;
  aiJobId: Uuid;
  patientId: Uuid;
  motionSessionId: Uuid;
  captureView: PostureCaptureView;
  captureProtocolVersion: string;
  algorithmVersion: string;
  qualityStatus: SessionQualityStatus;
  reviewStatus: 'NOT_REVIEWED' | PostureReviewDecision;
  publication: PosturePublication;
  createdAt: IsoDateTime;
  /** 대표값만(값·단위·품질 상태) */
  metrics: Array<Pick<PostureMetricResult, 'code' | 'unit' | 'value' | 'qualityStatus'>>;
}

export interface PostureResultDetail extends PostureResultSummary {
  analysis: PostureAnalysisOutput;
  engineName: string;
  engineVersion: string;
  publishedAt: IsoDateTime | null;
  reviews: PostureReviewView[];
  sessionStartedAt: IsoDateTime | null;
}

export type ComparisonStatus = 'COMPARABLE' | 'COMPARISON_LIMITED' | 'NOT_COMPARABLE';

export interface PostureMetricComparison {
  code: string;
  unit: PostureMetricUnit;
  previousValue: number | null;
  currentValue: number | null;
  /** current - previous (둘 다 값이 있을 때만) */
  delta: number | null;
  status: ComparisonStatus;
  reasons: string[];
}

export interface PostureComparisonView {
  previousId: Uuid;
  currentId: Uuid;
  status: ComparisonStatus;
  reasons: string[];
  metrics: PostureMetricComparison[];
  note: string;
}
