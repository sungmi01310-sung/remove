/**
 * STEP 07 비동기 AI 파이프라인 · 파일 API 계약 (Frontend ↔ NestJS).
 *
 * 흐름: Next.js → NestJS(AIJob + Outbox, 202) → Worker(Outbox → BullMQ) → Worker(BullMQ → FastAPI) → PostgreSQL
 * - Frontend는 작업 상태를 폴링(GET /analysis/jobs/:id)하고, 종료 상태에서 폴링을 멈춘다.
 * - SYNTHETIC_TEST(PIPELINE_CHECK) 결과는 연결 검증용이며 임상 결과가 아니다.
 */
import type { AIJobStatus, AIJobType, AnalysisResultSource, MediaAssetStatus, MediaPurpose } from './enums.js';
import type { IsoDateTime, Uuid } from './common.js';
import type { AiDevice, AnalysisEngineKind, AnalysisMetric, Capability, SimulationMode } from './analysis-contract.js';

export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
/** Idempotency-Key: 영문·숫자·-_ 8~100자 */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;

/** POST /dev/ai/pipeline-check (개발·테스트 전용, production 비활성) */
export interface CreatePipelineCheckRequest {
  /** 합성 좌표(실제 환자 Pose 데이터 아님) */
  points?: number[][];
  /** READY 상태의 DIAGNOSTIC_TEST 파일 */
  inputFileId?: Uuid;
  simulation?: { mode: SimulationMode; delayMs?: number };
}

/** POST /analysis/jobs — 환자 분석 요청 (STEP 07에서는 엔진 미구현 시 AI_ENGINE_UNAVAILABLE) */
export interface CreateAnalysisJobRequest {
  analysisType: Exclude<AIJobType, 'PIPELINE_CHECK' | 'POSE_ESTIMATION'>;
  patientId: Uuid;
  assessmentId?: Uuid;
  motionSessionId?: Uuid;
  inputFileId?: Uuid;
  /** POSTURE/MOTION_ANALYSIS: 같은 입력의 기존 결과가 있어도 새 작업 생성 */
  reanalyze?: boolean;
  /** STEP 10 MOTION_ANALYSIS: 비교할 기준 동작(없으면 서버가 같은 정의·측면·촬영 방향의 사용 가능한 최신 기준을 고른다) */
  referenceMotionId?: Uuid;
  /** STEP 10 MOTION_ANALYSIS(STEP 11 연동): 운동이 지정되지 않은 세션은 치료사가 확인한 분류 결과의 운동·측면으로 분석 */
  classificationConfirmationId?: Uuid;
}

export interface AnalysisJobView {
  id: Uuid;
  jobType: AIJobType;
  status: AIJobStatus;
  progress: number;
  attempts: number;
  maxAttempts: number;
  patientId: Uuid | null;
  inputFileId: Uuid | null;
  createdAt: IsoDateTime;
  queuedAt: IsoDateTime | null;
  startedAt: IsoDateTime | null;
  finishedAt: IsoDateTime | null;
  cancelRequestedAt: IsoDateTime | null;
  cancelledAt: IsoDateTime | null;
  /** 사용자에게 보여줄 수 있는 오류 코드만(내부 메시지·스택 없음) */
  error: { code: string; retryable: boolean } | null;
  resultAvailable: boolean;
}

/** POST 응답(202) — 같은 Idempotency-Key 재요청이면 replayed=true, 기존 작업 반환 */
export interface AnalysisJobAccepted {
  job: AnalysisJobView;
  replayed: boolean;
}

export interface AnalysisResultView {
  id: Uuid;
  aiJobId: Uuid;
  analysisType: AIJobType;
  resultSource: AnalysisResultSource;
  engineName: string;
  engineVersion: string;
  engineKind: AnalysisEngineKind;
  /** 학습 모델을 실행하지 않았으면 null */
  modelName: string | null;
  modelVersion: string | null;
  device: AiDevice | null;
  metrics: AnalysisMetric[];
  qualityFlags: string[];
  warnings: string[];
  /** AI 서버 내부 실행 시간 */
  inferenceDurationMs: number;
  /** Worker 기준 전체 처리 시간(HTTP 왕복 포함) */
  totalProcessingDurationMs: number;
  /** 환자 분석 결과의 치료사 검토 상태(PIPELINE_CHECK는 null) */
  reviewStatus: 'NOT_REVIEWED' | 'REVIEWED' | 'REJECTED' | null;
  createdAt: IsoDateTime;
}

/** GET /ai/capabilities */
export interface AiCapabilitiesView {
  aiServer: 'AVAILABLE' | 'UNAVAILABLE';
  capabilities: Capability[];
  checkedAt: IsoDateTime;
}

// ── 파일 ──────────────────────────────────────────────

export interface FileUploadIntentRequest {
  purpose: MediaPurpose;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** 클라이언트가 계산한 SHA-256(hex). 서버가 업로드 후 다시 계산해 비교한다 */
  sha256: string;
  patientId?: Uuid;
}

export interface FileUploadIntentResponse {
  fileId: Uuid;
  uploadUrl: string;
  uploadMethod: 'PUT';
  /** 업로드 요청에 그대로 넣어야 하는 헤더 */
  requiredHeaders: Record<string, string>;
  expiresAt: IsoDateTime;
}

export interface FileView {
  id: Uuid;
  purpose: MediaPurpose;
  status: MediaAssetStatus;
  mimeType: string;
  sizeBytes: number;
  originalFileName: string | null;
  patientId: Uuid | null;
  createdAt: IsoDateTime;
  verifiedAt: IsoDateTime | null;
}
