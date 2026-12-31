/**
 * NestJS Worker ↔ FastAPI 내부 분석 실행 계약 (analysis contract version 1.0) — STEP 07.
 *
 * 기준: apps/ai-server/app/schemas/internal.py (Pydantic) → contracts/ai-contract.schema.json
 * - 요청에는 식별자·합성 입력·Object Storage 참조만 존재한다(환자 이름·JWT·원본 영상 없음).
 * - 학습 모델을 실행하지 않은 결과는 modelName/modelVersion이 null이고 confidence 필드가 없다.
 */
import type { Uuid } from './common.js';
import type { AnalysisResultSource } from './enums.js';
import type { PoseLandmarkTuple, PoseModelVariant, PoseQualityFlag } from './pose.js';
import type { ExerciseClassificationInput, ExerciseClassificationOutput } from './exercise-classification.js';
import type { ExerciseMotionAnalysisInput, ExerciseMotionAnalysisOutput } from './exercise-motion.js';
import type { GaitAnalysisInput, GaitAnalysisOutput } from './gait.js';
import type { NoteGenerationInput, TherapyNoteGenerationOutput } from './therapy-note.js';
import type { SpeechTranscriptionOutput, TranscriptionInput } from './transcription.js';
import type { PoseChunkRef, PoseModelInfo, PostureAnalysisInput, PostureAnalysisOutput, PostureFrameSeries, PostureMetricResult, PostureProvenance, PostureQuality, PostureRepresentativeFrame } from './posture.js';

export const ANALYSIS_SCHEMA_VERSION = '1.0';

export const AI_ENGINE_ANALYSIS_TYPES = [
  'PIPELINE_CHECK',
  'POSTURE_ANALYSIS',
  'MOTION_ANALYSIS',
  'GAIT_ANALYSIS',
  'TRANSCRIPTION',
  'NOTE_GENERATION',
  'KNOWLEDGE_INDEXING',
  'KNOWLEDGE_EMBEDDING_REBUILD',
  'KNOWLEDGE_ANSWER_GENERATION',
  'AGENT_WORKFLOW_RUN',
  'AGENT_WORKFLOW_RESUME',
  'REPORT_GENERATION',
  'POSE_ESTIMATION',
  'EXERCISE_CLASSIFICATION',
] as const;
export type AiEngineAnalysisType = (typeof AI_ENGINE_ANALYSIS_TYPES)[number];
/** LLM(STEP 15): 사전 학습 언어 모델(로컬 Ollama) + 서버 측 결정적 검증·조립 */
export type AnalysisEngineKind = 'NUMERIC_CHECK' | 'AI_MODEL' | 'GEOMETRY_ALGORITHM' | 'LLM';
export type PipelineMetricUnit = 'deg' | 'count' | 'normalized_coordinate' | 'bytes' | 'ms';
export type SimulationMode = 'NONE' | 'DELAY' | 'TRANSIENT_ERROR' | 'PERMANENT_ERROR';

export type AiDevice = 'cpu' | 'cuda' | 'mps';

export interface PipelineCheckInput {
  /** 합성 좌표 [x, y] 또는 [x, y, z], 각 값 -10~10, 최대 64개 */
  points?: number[][];
}

export interface InputFileRef {
  bucket: string;
  /** organizations/{orgId}/files/{fileId} */
  key: string;
  sizeBytes: number;
  sha256: string;
  mimeType: string;
}

export interface ExecutionOptions {
  simulation?: SimulationMode;
  delayMs?: number;
}

export interface AnalysisExecuteRequest {
  schemaVersion: '1.0';
  requestId?: string | null;
  jobId: Uuid;
  attemptId: Uuid;
  attemptNumber: number;
  organizationId: Uuid;
  analysisType: AiEngineAnalysisType;
  input?: PipelineCheckInput | null;
  inputFile?: InputFileRef | null;
  /** 개발·테스트 전용. production에서는 NONE 외 값 거부 */
  options?: ExecutionOptions | null;
  /** POSTURE_ANALYSIS 전용(STEP 09) */
  postureInput?: PostureAnalysisInput | null;
  /** MOTION_ANALYSIS 전용(STEP 10) — 운동·측면·촬영 방향 + 분석 정의/Reference 스냅샷 */
  exerciseInput?: ExerciseMotionAnalysisInput | null;
  /** EXERCISE_CLASSIFICATION 전용(STEP 11) — 좌표 chunk 참조 + 작업 생성 시 고정한 모델 ID·패키지 체크섬 */
  classificationInput?: ExerciseClassificationInput | null;
  /** GAIT_ANALYSIS 전용(STEP 12): 좌표 chunk 참조 + 보행 촬영 프로토콜 */
  gaitInput?: GaitAnalysisInput | null;
  /** STEP 14 상담 음성 전사: 상담·녹음 ID + 고정 모델 ID·Revision(음성은 inputFile로 참조) */
  transcriptionInput?: TranscriptionInput | null;
  /** STEP 15 치료 일지 초안: 확정 전사본 세그먼트(최소 정보) + 고정 모델 ID·Prompt 버전·입력 해시 */
  noteGenerationInput?: NoteGenerationInput | null;
}

export interface AnalysisMetric {
  code: string;
  value: number;
  unit: PipelineMetricUnit;
}

export interface EngineDescriptor {
  name: string;
  version: string;
  kind: AnalysisEngineKind;
  /** 학습 모델을 실행하지 않았으면 null */
  modelName: string | null;
  modelVersion: string | null;
  device: AiDevice;
}

export interface ExecutionInfo {
  durationMs: number;
  startedAt: string;
  finishedAt: string;
}

/** STEP 08 서버 MediaPipe Pose(IMAGE 모드) 결과 — 서버 모델이 실제 추론한 좌표. 미검출이면 좌표 null */
export interface PoseEstimationOutput {
  inferenceSource?: 'SERVER_MODEL';
  modelName: string;
  modelVariant: PoseModelVariant;
  modelFileVersion: string;
  modelChecksum: string;
  sdkVersion: string;
  frameWidth: number;
  frameHeight: number;
  detectedPoseCount: number;
  normalized: PoseLandmarkTuple[] | null;
  world: PoseLandmarkTuple[] | null;
  qualityFlags: PoseQualityFlag[];
  inferenceDurationMs: number;
}

export interface AnalysisExecuteResponse {
  schemaVersion?: '1.0';
  requestId: string | null;
  jobId: Uuid;
  attemptId: Uuid;
  analysisType: AiEngineAnalysisType;
  status?: 'COMPLETED';
  source: AnalysisResultSource;
  engine: EngineDescriptor;
  metrics: AnalysisMetric[];
  qualityFlags: string[];
  warnings: string[];
  execution: ExecutionInfo;
  /** POSE_ESTIMATION 전용 */
  pose?: PoseEstimationOutput | null;
  /** POSTURE_ANALYSIS 전용(STEP 09) */
  posture?: PostureAnalysisOutput | null;
  /** MOTION_ANALYSIS 전용(STEP 10) */
  exerciseMotion?: ExerciseMotionAnalysisOutput | null;
  /** EXERCISE_CLASSIFICATION 전용(STEP 11) */
  exerciseClassification?: ExerciseClassificationOutput | null;
  /** GAIT_ANALYSIS 전용(STEP 12) */
  gait?: GaitAnalysisOutput | null;
  /** STEP 14 상담 음성 전사 결과(초안) */
  transcription?: SpeechTranscriptionOutput | null;
  /** STEP 15 치료 일지 초안(근거 기반 SOAP, 검토 필요) */
  therapyNote?: TherapyNoteGenerationOutput | null;
}

export interface Capability {
  type: AiEngineAnalysisType;
  available: boolean;
  unavailableReason: string | null;
  engineName: string | null;
  engineVersion: string | null;
  engineKind: AnalysisEngineKind | null;
  requiresStorage: boolean;
}

export interface CapabilitiesResponse {
  schemaVersion?: '1.0';
  service: string;
  version: string;
  device: AiDevice;
  maxConcurrentExecutions: number;
  capabilities: Capability[];
}

/** FastAPI 오류 본문 — retryable은 AI 실행 오류에만 존재 */
export interface AiServerErrorBody {
  success: false;
  error: { code: string; message: string; retryable?: boolean; details?: unknown[] };
  requestId: string;
}

type Keys<T> = readonly (keyof T)[];
/** 스키마 properties 와의 일치 검사용 키 목록 (tests/ai-contract.test.ts) */
export const ANALYSIS_CONTRACT_KEYS = {
  AnalysisExecuteRequest: [
    'schemaVersion', 'requestId', 'jobId', 'attemptId', 'attemptNumber', 'organizationId', 'analysisType', 'input', 'inputFile', 'options', 'postureInput', 'exerciseInput', 'classificationInput', 'gaitInput', 'transcriptionInput', 'noteGenerationInput',
  ] satisfies Keys<AnalysisExecuteRequest>,
  AnalysisExecuteResponse: [
    'schemaVersion', 'requestId', 'jobId', 'attemptId', 'analysisType', 'status', 'source', 'engine', 'metrics', 'qualityFlags', 'warnings', 'execution', 'pose', 'posture', 'exerciseMotion', 'exerciseClassification', 'gait', 'transcription', 'therapyNote',
  ] satisfies Keys<AnalysisExecuteResponse>,
  PoseEstimationOutput: [
    'inferenceSource', 'modelName', 'modelVariant', 'modelFileVersion', 'modelChecksum', 'sdkVersion', 'frameWidth', 'frameHeight',
    'detectedPoseCount', 'normalized', 'world', 'qualityFlags', 'inferenceDurationMs',
  ] satisfies Keys<PoseEstimationOutput>,
  PostureAnalysisInput: [
    'motionSessionId', 'captureView', 'facingDirection', 'cameraMirrored', 'captureProtocolVersion', 'algorithmVersion', 'landmarkSource', 'coordinateSchemaVersion', 'poseModel', 'chunks',
  ] satisfies Keys<PostureAnalysisInput>,
  PostureAnalysisOutput: [
    'schemaVersion', 'motionSessionId', 'algorithmVersion', 'metricDefinitionVersion', 'qualityConfigVersion', 'configurationHash', 'inputManifestHash', 'captureProtocolVersion',
    'captureView', 'facingDirection', 'cameraMirrored', 'coordinateSpace', 'provenance', 'quality', 'metrics', 'frameSeries', 'representativeFrame',
  ] satisfies Keys<PostureAnalysisOutput>,
  PoseChunkRef: ['bucket', 'key', 'sizeBytes', 'sha256', 'sequenceNumber'] satisfies Keys<PoseChunkRef>,
  PoseModelInfo: ['name', 'variant', 'version', 'checksum', 'sdkVersion'] satisfies Keys<PoseModelInfo>,
  PostureProvenance: ['landmarkSource', 'analysisSource', 'poseModelName', 'poseModelVariant', 'poseModelVersion', 'poseModelChecksum', 'coordinateSchemaVersion'] satisfies Keys<PostureProvenance>,
  PostureQuality: [
    'status', 'totalFrames', 'usableTimestampFrames', 'analysisWindowFrames', 'detectedFramesInWindow', 'framesWithAnyValidMetric', 'duplicateTimestampFrames', 'gapCount',
    'maxIntervalMs', 'medianIntervalMs', 'observedFps', 'recordingDurationMs', 'analysisWindowStartMs', 'analysisWindowEndMs', 'warmupApplied', 'segmentCount', 'visibilityProvided', 'qualityFlags',
  ] satisfies Keys<PostureQuality>,
  PostureMetricResult: [
    'code', 'displayName', 'unit', 'value', 'qualityStatus', 'qualityFlags', 'invalidReasons', 'validSamples', 'invalidSamples', 'coverageRatio', 'mean', 'median', 'min', 'max',
    'std', 'q1', 'q3', 'iqr', 'mad', 'meanMinusMedian', 'outlierCount', 'outlierCheckApplied', 'medianExcludingOutliers', 'signDefinition', 'metricVersion',
  ] satisfies Keys<PostureMetricResult>,
  PostureFrameSeries: ['relativeTimeMs', 'inAnalysisWindow', 'values', 'downsampled'] satisfies Keys<PostureFrameSeries>,
  PostureRepresentativeFrame: ['frameIndex', 'relativeTimeMs', 'frameWidth', 'frameHeight', 'landmarks', 'metricValues'] satisfies Keys<PostureRepresentativeFrame>,
  CapabilitiesResponse: ['schemaVersion', 'service', 'version', 'device', 'maxConcurrentExecutions', 'capabilities'] satisfies Keys<CapabilitiesResponse>,
  PipelineCheckInput: ['points'] satisfies Keys<PipelineCheckInput>,
  InputFileRef: ['bucket', 'key', 'sizeBytes', 'sha256', 'mimeType'] satisfies Keys<InputFileRef>,
  ExecutionOptions: ['simulation', 'delayMs'] satisfies Keys<ExecutionOptions>,
  AnalysisMetric: ['code', 'value', 'unit'] satisfies Keys<AnalysisMetric>,
  EngineDescriptor: ['name', 'version', 'kind', 'modelName', 'modelVersion', 'device'] satisfies Keys<EngineDescriptor>,
  ExecutionInfo: ['durationMs', 'startedAt', 'finishedAt'] satisfies Keys<ExecutionInfo>,
  Capability: ['type', 'available', 'unavailableReason', 'engineName', 'engineVersion', 'engineKind', 'requiresStorage'] satisfies Keys<Capability>,
} as const;
