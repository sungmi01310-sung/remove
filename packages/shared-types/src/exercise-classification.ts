/**
 * STEP 11 운동 종류 분류(EXERCISE_CLASSIFICATION — exercise-classification 엔진, 학습된 PyTorch 모델) 계약·API 모델.
 *
 * 기준: apps/ai-server/app/schemas/exercise_classification.py (Pydantic) → contracts/ai-contract.schema.json
 * - classScores는 Softmax 점수이며 검증된 확률·의료적 확신도·운동 정확도가 아니다.
 * - 입력 좌표 출처(inputSource: 브라우저면 CLIENT_MODEL)와 분류 모델 출처(classificationSource)를 분리한다.
 * - recommendedNextAction은 화면 작업 안내일 뿐 치료·처방 제안이 아니다.
 * - 예측은 치료사 확인 전에는 세션·운동 버전·수행 기록·재활 계획을 바꾸지 않는다.
 */
import type { Uuid } from './common.js';
import type { PoseInferenceSource } from './pose.js';
import type { PoseChunkRef, PoseModelInfo } from './posture.js';
import type { AnalyzedBodySide, ExerciseType } from './exercise-motion.js';

export const CLASSIFICATION_ENGINE_NAME = 'exercise-classification';
/** 학습 클래스(고정 순서 — apps/ai-server/app/ml/exercise_classification/resources/class-mapping.json) */
export const CLASSIFICATION_CLASSES = ['ELBOW_FLEXION_EXTENSION', 'KNEE_FLEXION_EXTENSION', 'LATERAL_ARM_RAISE', 'IDLE', 'OTHER_MOTION'] as const;
export type ClassificationClass = (typeof CLASSIFICATION_CLASSES)[number];
export const CLASSIFICATION_STATUSES = ['CLASSIFIED', 'UNCERTAIN', 'UNKNOWN', 'MIXED_MOTION', 'INSUFFICIENT_DATA', 'NO_POSE', 'UNSUPPORTED_PROTOCOL'] as const;
export type ClassificationStatus = (typeof CLASSIFICATION_STATUSES)[number];
export type ClassificationNextAction = 'CONFIRM_EXERCISE_TYPE' | 'RECORD_MORE_DATA' | 'SELECT_EXERCISE_MANUALLY' | 'REVIEW_REQUIRED';
export type ClassificationModelStatus = 'EXPERIMENTAL' | 'DEMO_APPROVED' | 'ACTIVE';
export type WindowDecision = 'CLASSIFIED' | 'UNCERTAIN' | 'UNKNOWN';

export interface ExerciseClassificationInput {
  motionSessionId: Uuid;
  captureView: 'FRONT' | 'LEFT_SIDE' | 'RIGHT_SIDE' | 'UNKNOWN';
  landmarkSource: PoseInferenceSource;
  coordinateSchemaVersion: string;
  poseModel: PoseModelInfo;
  chunks: PoseChunkRef[];
  /** 작업 생성 시 고정한 모델(실행 중 다른 모델로 바뀌면 MODEL_VERSION_MISMATCH) */
  modelId: string;
  modelPackageChecksum: string;
}

export interface WindowPrediction {
  windowStartMs: number;
  windowEndMs: number;
  observedRatio: number;
  qualityStatus: string;
  predictedClass: ClassificationClass | null;
  score: number | null;
  decision: WindowDecision | null;
}

export interface ClassificationObservationSummary {
  totalFrames: number;
  detectedFrames: number;
  noPoseFrames: number;
  recordingDurationMs: number;
  observedFps: number | null;
  candidateWindows: number;
  acceptedWindows: number;
  rejectedWindows: Record<string, number>;
}

export interface DecisionThresholdsView {
  minTop1Score: number;
  minScoreMargin: number;
  unknownBelowScore: number;
  minWindowAgreement: number;
  mixedMinShare: number;
  source: string;
}

export interface ExerciseClassificationOutput {
  schemaVersion?: '1.0';
  engineName?: typeof CLASSIFICATION_ENGINE_NAME;
  motionSessionId: Uuid;
  inputSource: PoseInferenceSource;
  inputPoseModelVersion: string;
  inputArtifactHash: string;
  classificationSource?: 'SERVER_TRAINED_MODEL';
  classificationModelId: string;
  classificationModelVersion: string;
  classificationModelChecksum: string;
  modelWeightsChecksum: string;
  modelArchitecture: 'LSTM' | 'CNN1D' | 'DSCNN1D';
  modelStatus: ClassificationModelStatus;
  trainingDataSource: string[];
  datasetVersion: string;
  evaluationStatus: string;
  featureVersion: string;
  featureSet: string;
  featureSchemaHash: string;
  classificationStatus: ClassificationStatus;
  predictedExerciseType: ClassificationClass | null;
  predictedScore: number | null;
  scoreMargin: number | null;
  top2Class: ClassificationClass | null;
  top2Score: number | null;
  windowAgreement: number | null;
  scoreCalibrationStatus: string;
  temperature: number;
  thresholds: DecisionThresholdsView;
  classScores: Partial<Record<ClassificationClass, number>>;
  windowPredictions: WindowPrediction[];
  observationSummary: ClassificationObservationSummary;
  qualityFlags: string[];
  limitations: string[];
  recommendedNextAction: ClassificationNextAction;
  inferenceDevice: 'cpu' | 'cuda';
  inferenceTimeMs: number;
  timingsMs: Record<string, number>;
}

export interface ClassificationModelEntry {
  modelId: string;
  modelVersion: string | null;
  architecture: 'LSTM' | 'CNN1D' | 'DSCNN1D' | null;
  promotionStatus: string;
  trainingDataSource: string[];
  packageChecksum: string | null;
  verification: string;
  serving: boolean;
  metadata: Record<string, unknown> | null;
  evaluation: Record<string, unknown> | null;
}

/** STEP 20 평가 결과 요약 한 줄. 값은 평가 도구가 결과 파일에서 읽어 넣는다 */
export interface AiEvaluationItem {
  area: string;
  label: string;
  value: number;
  unit: string;
  betterIs: 'HIGHER' | 'LOWER';
  baseline: { label: string; value: number; runId: string } | null;
  sampleCount: number | null;
  dataset: string | null;
  split: string | null;
  dataType: string | null;
  modelVersion: string | null;
  runId: string;
  measuredAt: string;
}

export interface AiEvaluationSummary {
  schemaVersion: string;
  items: AiEvaluationItem[];
  /** 실행하지 못한 평가와 이유(수치 없음) */
  notRun: Array<{ area: string; label: string; reason: string }>;
}

export interface ClassificationModelsResponse {
  schemaVersion?: '1.0';
  available: boolean;
  unavailableReason: string | null;
  activeModelId: string | null;
  activeModelVersion: string | null;
  activePackageChecksum: string | null;
  activeStatus: ClassificationModelStatus | null;
  models: ClassificationModelEntry[];
}

// ── API 모델 ────────────────────────────────────────────────────────────────

export type ClassificationConfirmationDecision = 'CONFIRMED_PREDICTION' | 'MANUAL_SELECTION' | 'REJECTED_PREDICTION';

export interface ClassificationConfirmationView {
  id: Uuid;
  decision: ClassificationConfirmationDecision;
  predictedExerciseType: ClassificationClass | null;
  exerciseTemplateId: Uuid | null;
  exerciseName: string | null;
  exerciseType: ExerciseType | null;
  analyzedBodySide: AnalyzedBodySide | null;
  note: string | null;
  confirmedByName: string;
  createdAt: string;
}

/** 세션에 이미 지정된 운동과 AI 예측 비교(치료사 판단용 — 자동 변경 없음) */
export type AssignedExerciseMatch = 'MATCH' | 'EXERCISE_TYPE_MISMATCH' | 'NO_ASSIGNED_EXERCISE' | 'NOT_CLASSIFIED';

export interface ExerciseClassificationResultSummary {
  /** 동의가 없어 측정값을 비운 목록 행(치료사). 측정하지 못한 것과 구분한다 */
  valuesHidden?: boolean;
  id: Uuid;
  aiJobId: Uuid;
  patientId: Uuid;
  motionSessionId: Uuid;
  captureView: string;
  classificationStatus: ClassificationStatus;
  predictedExerciseType: ClassificationClass | null;
  predictedScore: number | null;
  modelId: string;
  modelVersion: string | null;
  modelStatus: string;
  syntheticTrainingOnly: boolean;
  assignedExerciseType: ExerciseType | null;
  assignedMatch: AssignedExerciseMatch;
  latestConfirmation: ClassificationConfirmationView | null;
  reviewStatus: 'REVIEWED' | 'REJECTED' | 'NOT_REVIEWED';
  publication: 'PUBLISHED' | 'PRIVATE';
  createdAt: string;
}

export interface ExerciseClassificationResultDetail extends ExerciseClassificationResultSummary {
  result: ExerciseClassificationOutput;
  engineName: string;
  engineVersion: string;
  publishedAt: string | null;
  sessionStartedAt: string | null;
  confirmations: ClassificationConfirmationView[];
  reviews: { id: Uuid; decision: 'REVIEWED' | 'REJECTED'; note: string | null; reviewerName: string; createdAt: string }[];
}

export interface CreateClassificationConfirmationRequest {
  decision: ClassificationConfirmationDecision;
  /** CONFIRMED_PREDICTION·MANUAL_SELECTION: 분석 정의가 있는 운동 버전 */
  exerciseTemplateId?: Uuid;
  /** 측정할 쪽(모델이 측면을 검증하지 않으므로 치료사 선택) */
  analyzedBodySide?: AnalyzedBodySide;
  note?: string;
}

type Keys<T> = readonly (keyof T)[];
/** 스키마 properties와의 일치 검사용 키 목록 (tests/ai-contract.test.ts) */
export const CLASSIFICATION_CONTRACT_KEYS = {
  ExerciseClassificationInput: ['motionSessionId', 'captureView', 'landmarkSource', 'coordinateSchemaVersion', 'poseModel', 'chunks', 'modelId', 'modelPackageChecksum'] satisfies Keys<ExerciseClassificationInput>,
  ExerciseClassificationOutput: [
    'schemaVersion', 'engineName', 'motionSessionId', 'inputSource', 'inputPoseModelVersion', 'inputArtifactHash', 'classificationSource', 'classificationModelId',
    'classificationModelVersion', 'classificationModelChecksum', 'modelWeightsChecksum', 'modelArchitecture', 'modelStatus', 'trainingDataSource', 'datasetVersion',
    'evaluationStatus', 'featureVersion', 'featureSet', 'featureSchemaHash', 'classificationStatus', 'predictedExerciseType', 'predictedScore', 'scoreMargin', 'top2Class',
    'top2Score', 'windowAgreement', 'scoreCalibrationStatus', 'temperature', 'thresholds', 'classScores', 'windowPredictions', 'observationSummary', 'qualityFlags',
    'limitations', 'recommendedNextAction', 'inferenceDevice', 'inferenceTimeMs', 'timingsMs',
  ] satisfies Keys<ExerciseClassificationOutput>,
  WindowPrediction: ['windowStartMs', 'windowEndMs', 'observedRatio', 'qualityStatus', 'predictedClass', 'score', 'decision'] satisfies Keys<WindowPrediction>,
  ClassificationObservationSummary: ['totalFrames', 'detectedFrames', 'noPoseFrames', 'recordingDurationMs', 'observedFps', 'candidateWindows', 'acceptedWindows', 'rejectedWindows'] satisfies Keys<ClassificationObservationSummary>,
  DecisionThresholdsView: ['minTop1Score', 'minScoreMargin', 'unknownBelowScore', 'minWindowAgreement', 'mixedMinShare', 'source'] satisfies Keys<DecisionThresholdsView>,
  ClassificationModelEntry: ['modelId', 'modelVersion', 'architecture', 'promotionStatus', 'trainingDataSource', 'packageChecksum', 'verification', 'serving', 'metadata', 'evaluation'] satisfies Keys<ClassificationModelEntry>,
  ClassificationModelsResponse: ['schemaVersion', 'available', 'unavailableReason', 'activeModelId', 'activeModelVersion', 'activePackageChecksum', 'activeStatus', 'models'] satisfies Keys<ClassificationModelsResponse>,
} as const;
