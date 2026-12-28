/**
 * NestJS ↔ FastAPI 내부 AI 데이터 계약 (contract version 1.0) — TypeScript 대응 타입.
 *
 * 기준: apps/ai-server/app/schemas/contracts.py (Pydantic)
 * 생성 스키마: contracts/ai-contract.schema.json
 * 동기화 검증: tests/ai-contract.test.ts — fixture를 JSON Schema로 검증하고,
 *   아래 *_KEYS 목록이 스키마의 properties와 같은지, enum 값이 enums.ts와 같은지 확인한다.
 * 숫자는 유한값만 허용(NaN/Infinity 금지). 정의되지 않은 필드는 거부된다.
 */
import type { BodySide, CaptureDirection, MeasurementUnit, MetricStatus, RepetitionQuality, SeriesFormat } from './enums.js';
import type { Uuid } from './common.js';

export const AI_CONTRACT_VERSION = '1.0';
export const LANDMARK_COUNT = 33;
export const MAX_FRAMES_PER_REQUEST = 300;

/** IMAGE_NORMALIZED: 이미지 기준 0~1(프레임 밖 -1~2 허용) / WORLD_ESTIMATED: 추정 3D(미터) */
export type PoseCoordinateSystem = 'IMAGE_NORMALIZED' | 'WORLD_ESTIMATED';

export interface Landmark {
  /** 0~32, 프레임 내 중복 금지 */
  index: number;
  x: number;
  y: number;
  z: number;
  visibility?: number | null;
  presence?: number | null;
}

export interface PoseFrame {
  schemaVersion: '1.0';
  sessionId: Uuid;
  frameIndex: number;
  /** 세션 시작 기준 상대 시간(ms) */
  timestampOffsetMs: number;
  imageWidth: number;
  imageHeight: number;
  coordinateSystem: PoseCoordinateSystem;
  landmarks: Landmark[];
}

export interface MetricResult {
  metricCode: string;
  bodySide?: BodySide;
  /** 측정 실패 = null (0 아님) */
  value: number | null;
  unit: MeasurementUnit;
  status: MetricStatus;
  confidence?: number | null;
  sampleCount?: number | null;
}

export interface PostureAnalysisRequest {
  requestId: string;
  assessmentId: Uuid;
  captureDirection: CaptureDirection;
  frames: PoseFrame[];
  analysisConfigVersion: string;
}

export interface PostureAnalysisResult {
  assessmentId: Uuid;
  status: 'COMPLETED' | 'FAILED';
  modelVersion: string | null;
  algorithmVersion: string;
  metrics: MetricResult[];
  validFrameCount: number;
  processingTimeMs: number;
  warnings?: string[];
}

export interface ContractAnalysisConfig {
  schemaVersion: '1';
  trackedJoints: number[];
  captureDirection: 'FRONT' | 'SIDE';
  side?: 'LEFT' | 'RIGHT' | 'BOTH' | null;
  direction?: 'INCREASING' | 'DECREASING' | null;
  startAngle?: number | null;
  targetAngle?: number | null;
  hysteresis?: number | null;
  minRepMs?: number | null;
  minVisibility?: number | null;
  demoOnly?: boolean | null;
}

export interface SeriesReference {
  storageKey: string;
  format: SeriesFormat;
  schemaVersion: string;
  coordinateSystem: PoseCoordinateSystem | 'JOINT_ANGLE';
  checksum?: string | null;
}

/** frames 또는 seriesRef 중 정확히 하나 */
export type MotionAnalysisRequest = {
  sessionId: Uuid;
  exerciseCode: string;
  analysisConfig: ContractAnalysisConfig;
} & ({ frames: PoseFrame[]; seriesRef?: null } | { frames?: null; seriesRef: SeriesReference });

export interface RepetitionResult {
  repetitionIndex: number;
  startOffsetMs: number;
  endOffsetMs: number;
  observedMinAngle?: number | null;
  observedMaxAngle?: number | null;
  similarityScore?: number | null;
  confidence?: number | null;
  qualityStatus: RepetitionQuality;
}

export interface MotionAnalysisResult {
  sessionId: Uuid;
  detectedRepetitions: number | null;
  durationMs: number;
  validFrameCount: number;
  metrics: MetricResult[];
  repetitions: RepetitionResult[];
  modelVersion: string | null;
  algorithmVersion: string;
  warnings?: string[];
}

export interface GaitAnalysisResult {
  assessmentId: Uuid;
  status: 'COMPLETED' | 'FAILED';
  assessedStepCount: number | null;
  cadenceEstimate: number | null;
  averageCycleDurationMs: number | null;
  leftCycleDurationMs: number | null;
  rightCycleDurationMs: number | null;
  temporalAsymmetry: number | null;
  observedKneeAngleRange: number | null;
  qualityScore: number | null;
  validFrameCount: number;
  modelVersion: string | null;
  algorithmVersion: string;
  warnings?: string[];
}

export interface TranscriptSegmentResult {
  segmentIndex: number;
  startOffsetMs: number;
  endOffsetMs: number;
  text: string;
  /** 화자 분리 미지원 시 null */
  speakerLabel?: string | null;
  /** STT 미제공 시 null */
  confidence?: number | null;
}

export interface SpeechTranscriptionResult {
  consultationId: Uuid;
  language: string;
  transcriptText: string;
  segments: TranscriptSegmentResult[];
  modelVersion: string;
  processingTimeMs: number;
  warnings?: string[];
}

export interface EvidenceReference {
  segmentId: Uuid;
  startOffsetMs?: number | null;
  endOffsetMs?: number | null;
}

export interface ContractSoapItem {
  text: string;
  evidenceSegmentIds: Uuid[];
  source?: 'TRANSCRIPT' | 'MEASUREMENT';
}

export interface ContractSoapSection {
  items: ContractSoapItem[];
}

export interface TherapyNoteResult {
  consultationId: Uuid;
  subjective: ContractSoapSection | null;
  objective: ContractSoapSection | null;
  assessment: ContractSoapSection | null;
  plan: ContractSoapSection | null;
  evidenceReferences: EvidenceReference[];
  promptVersion: string;
  modelVersion: string;
  /** 의료 기록 초안은 항상 true */
  reviewRequired: true;
}

/** 스키마 properties 와의 일치 검사용 키 목록 (tests/ai-contract.test.ts) */
type Keys<T> = readonly (keyof T)[];
export const CONTRACT_KEYS = {
  PoseFrame: ['schemaVersion', 'sessionId', 'frameIndex', 'timestampOffsetMs', 'imageWidth', 'imageHeight', 'coordinateSystem', 'landmarks'] satisfies Keys<PoseFrame>,
  PostureAnalysisRequest: ['requestId', 'assessmentId', 'captureDirection', 'frames', 'analysisConfigVersion'] satisfies Keys<PostureAnalysisRequest>,
  PostureAnalysisResult: ['assessmentId', 'status', 'modelVersion', 'algorithmVersion', 'metrics', 'validFrameCount', 'processingTimeMs', 'warnings'] satisfies Keys<PostureAnalysisResult>,
  MotionAnalysisRequest: ['sessionId', 'exerciseCode', 'analysisConfig', 'frames', 'seriesRef'] satisfies Keys<MotionAnalysisRequest>,
  MotionAnalysisResult: ['sessionId', 'detectedRepetitions', 'durationMs', 'validFrameCount', 'metrics', 'repetitions', 'modelVersion', 'algorithmVersion', 'warnings'] satisfies Keys<MotionAnalysisResult>,
  GaitAnalysisResult: [
    'assessmentId', 'status', 'assessedStepCount', 'cadenceEstimate', 'averageCycleDurationMs', 'leftCycleDurationMs',
    'rightCycleDurationMs', 'temporalAsymmetry', 'observedKneeAngleRange', 'qualityScore', 'validFrameCount', 'modelVersion',
    'algorithmVersion', 'warnings',
  ] satisfies Keys<GaitAnalysisResult>,
  SpeechTranscriptionResult: ['consultationId', 'language', 'transcriptText', 'segments', 'modelVersion', 'processingTimeMs', 'warnings'] satisfies Keys<SpeechTranscriptionResult>,
  TherapyNoteResult: ['consultationId', 'subjective', 'objective', 'assessment', 'plan', 'evidenceReferences', 'promptVersion', 'modelVersion', 'reviewRequired'] satisfies Keys<TherapyNoteResult>,
  Landmark: ['index', 'x', 'y', 'z', 'visibility', 'presence'] satisfies Keys<Landmark>,
  MetricResult: ['metricCode', 'bodySide', 'value', 'unit', 'status', 'confidence', 'sampleCount'] satisfies Keys<MetricResult>,
  RepetitionResult: ['repetitionIndex', 'startOffsetMs', 'endOffsetMs', 'observedMinAngle', 'observedMaxAngle', 'similarityScore', 'confidence', 'qualityStatus'] satisfies Keys<RepetitionResult>,
  TranscriptSegmentResult: ['segmentIndex', 'startOffsetMs', 'endOffsetMs', 'text', 'speakerLabel', 'confidence'] satisfies Keys<TranscriptSegmentResult>,
} as const;
