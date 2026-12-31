/**
 * STEP 17 AI Copilot(LangGraph Agent) 공유 타입.
 *
 * 기준: apps/ai-server/app/schemas/agent.py (Pydantic) → contracts/ai-contract.schema.json
 * - 모델이 낸 계획은 실행 권한이 아니다. 환자·기관·역할은 서버가 정하며 Tool 인자로 받지 않는다.
 * - 화면의 실행 정보는 실제 실행 기록이며 모델의 내부 추론이 아니다.
 */
import type { IsoDateTime, Uuid } from './common.js';
import type { AIJobStatus, KnowledgeCategory } from './enums.js';
import type { LlmProviderInfo } from './therapy-note.js';

export const AGENT_ENGINE_NAME = 'rehabilitation-copilot';
/** Graph 구조·State 형식이 바뀌면 올린다. 다른 버전의 Checkpoint는 이어서 실행하지 않는다. */
export const AGENT_GRAPH_VERSION = '1.0.0';
export const AGENT_REQUEST_MIN_LENGTH = 2;
export const AGENT_REQUEST_MAX_LENGTH = 500;

export const AGENT_INTENTS = [
  'GENERAL_KNOWLEDGE_SEARCH',
  'PATIENT_OVERVIEW',
  'POSTURE_COMPARISON',
  'MOTION_RECORD_SUMMARY',
  'GAIT_COMPARISON',
  'CONSULTATION_SUMMARY',
  'SOAP_SUMMARY',
  'PREPARE_CONSULTATION',
  'DATA_QUALITY_CHECK',
  'COMBINED_REVIEW',
  'UNSUPPORTED_REQUEST',
  'AMBIGUOUS_REQUEST',
] as const;
export type AgentIntent = (typeof AGENT_INTENTS)[number];

export const AGENT_SKILLS = ['PATIENT_RECORD', 'MOTION_ANALYSIS', 'CONSULTATION', 'KNOWLEDGE_RAG'] as const;
export type AgentSkill = (typeof AGENT_SKILLS)[number];

/** 조회 기간. 날짜는 서버가 기관 시간대로 계산한다. */
export const AGENT_PERIODS = ['LAST_7_DAYS', 'LAST_14_DAYS', 'LAST_30_DAYS', 'LAST_90_DAYS', 'LAST_180_DAYS', 'LAST_365_DAYS'] as const;
export type AgentPeriod = (typeof AGENT_PERIODS)[number];
export const AGENT_PERIOD_DAYS: Record<AgentPeriod, number> = {
  LAST_7_DAYS: 7,
  LAST_14_DAYS: 14,
  LAST_30_DAYS: 30,
  LAST_90_DAYS: 90,
  LAST_180_DAYS: 180,
  LAST_365_DAYS: 365,
};

/** 등록된 Tool(모두 읽기 전용)과 담당 Agent. 여기에 없는 이름은 실행하지 않는다. */
export const AGENT_TOOL_SKILLS = {
  get_patient_context: 'PATIENT_RECORD',
  get_patient_record_summary: 'PATIENT_RECORD',
  get_exercise_plan_history: 'PATIENT_RECORD',
  get_exercise_session_history: 'PATIENT_RECORD',
  get_available_analysis_results: 'PATIENT_RECORD',
  get_record_coverage: 'PATIENT_RECORD',
  get_posture_results: 'MOTION_ANALYSIS',
  compare_posture_results: 'MOTION_ANALYSIS',
  get_motion_results: 'MOTION_ANALYSIS',
  get_joint_angle_metrics: 'MOTION_ANALYSIS',
  get_exercise_rep_summary: 'MOTION_ANALYSIS',
  get_gait_results: 'MOTION_ANALYSIS',
  compare_gait_results: 'MOTION_ANALYSIS',
  get_measurement_quality: 'MOTION_ANALYSIS',
  get_analysis_provenance: 'MOTION_ANALYSIS',
  get_reviewed_transcript: 'CONSULTATION',
  get_confirmed_soap_notes: 'CONSULTATION',
  get_consultation_history: 'CONSULTATION',
  get_consultation_record_evidence: 'CONSULTATION',
  get_unresolved_review_items: 'CONSULTATION',
  search_knowledge: 'KNOWLEDGE_RAG',
  get_knowledge_citation: 'KNOWLEDGE_RAG',
} as const satisfies Record<string, AgentSkill>;
export type AgentToolName = keyof typeof AGENT_TOOL_SKILLS;
export const AGENT_TOOL_NAMES = Object.keys(AGENT_TOOL_SKILLS) as AgentToolName[];

export const AGENT_EVIDENCE_TYPES = [
  'PATIENT_RECORD',
  'POSTURE_MEASUREMENT',
  'MOTION_MEASUREMENT',
  'GAIT_MEASUREMENT',
  'EXERCISE_RECORD',
  'REVIEWED_TRANSCRIPT',
  'CONFIRMED_SOAP',
  'KNOWLEDGE_DOCUMENT',
] as const;
export type AgentEvidenceType = (typeof AGENT_EVIDENCE_TYPES)[number];

export const AGENT_ATTRIBUTIONS = ['PATIENT_REPORTED', 'THERAPIST_OBSERVED', 'THERAPIST_DOCUMENTED', 'MEASURED_RESULT', 'UNKNOWN_SOURCE'] as const;
export type AgentAttribution = (typeof AGENT_ATTRIBUTIONS)[number];

export const AGENT_RUN_STATUSES = [
  'CREATED',
  'QUEUED',
  'PLANNING',
  'EXECUTING',
  'AGGREGATING',
  'GENERATING',
  'VALIDATING',
  'WAITING_FOR_REVIEW',
  'APPROVED',
  'REJECTED',
  'COMPLETED',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];
/** 다시 열리지 않는 상태 */
export const AGENT_TERMINAL_STATUSES = ['REJECTED', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'EXPIRED'] as const satisfies readonly AgentRunStatus[];

export const AGENT_OUTCOMES = ['ANSWERED', 'PARTIAL', 'INSUFFICIENT_EVIDENCE', 'NEEDS_CLARIFICATION', 'UNSUPPORTED'] as const;
export type AgentOutcome = (typeof AGENT_OUTCOMES)[number];

export const AGENT_OUTPUT_TYPES = ['PATIENT_OVERVIEW', 'MEASUREMENT_COMPARISON', 'CONSULTATION_BRIEF', 'RECORD_SUMMARY', 'DATA_QUALITY_REPORT', 'KNOWLEDGE_REFERENCE'] as const;
export type AgentOutputType = (typeof AGENT_OUTPUT_TYPES)[number];

export const AGENT_SECTION_TYPES = [
  'RECORD_OVERVIEW',
  'MEASUREMENT_COMPARISON',
  'MEASUREMENT_HISTORY',
  'EXERCISE_HISTORY',
  'CONSULTATION_RECORD',
  'SOAP_RECORD',
  'KNOWLEDGE',
  'DATA_QUALITY',
  'CHECKLIST',
  'EXPERIMENTAL_REFERENCE',
] as const;
export type AgentSectionType = (typeof AGENT_SECTION_TYPES)[number];

/** SUPPORTED_BY_REFERENCE는 출처·숫자·표현을 기계적으로 대조했다는 뜻이며 의학적 정확성을 보장하지 않는다. */
export const AGENT_VERIFICATIONS = ['SUPPORTED_BY_REFERENCE', 'REVIEW_REQUIRED', 'UNSUPPORTED', 'INVALID_CITATION', 'NUMERIC_MISMATCH', 'STALE_SOURCE', 'SOURCE_ACCESS_REVOKED'] as const;
export type AgentVerification = (typeof AGENT_VERIFICATIONS)[number];

export const AGENT_ERROR_CODES = [
  'AGENT_MODEL_UNAVAILABLE',
  'AGENT_PLAN_INVALID',
  'AGENT_TOOL_NOT_FOUND',
  'AGENT_TOOL_ARGUMENT_INVALID',
  'AGENT_TOOL_TIMEOUT',
  'AGENT_TOOL_FAILED',
  'AGENT_TOOL_ACCESS_DENIED',
  'AGENT_CONSENT_REVOKED',
  'AGENT_CONTEXT_INVALID',
  'AGENT_EVIDENCE_STALE',
  'AGENT_VALIDATION_FAILED',
  'AGENT_BUDGET_EXCEEDED',
  'AGENT_CHECKPOINT_FAILED',
  'AGENT_CHECKPOINT_INCOMPATIBLE',
  'AGENT_REVIEW_CONFLICT',
  'AGENT_RUN_CANCELLED',
] as const;
export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[number];

// ── 내부 계약(NestJS ↔ FastAPI) ──

export const AGENT_REVIEW_DECISIONS = ['APPROVE', 'REQUEST_CHANGES', 'REJECT'] as const;
export type AgentReviewDecision = (typeof AGENT_REVIEW_DECISIONS)[number];

export const AGENT_THREAD_STATUSES = ['ACTIVE', 'CLOSED', 'DELETED'] as const;

export interface AgentResumeDecision {
  reviewId: Uuid;
  decision: AgentReviewDecision;
  draftVersion: number;
  draftContentHash: string;
}

export interface AgentExecuteRequest {
  schemaVersion: '1.0';
  requestId: string | null;
  mode: 'RUN' | 'RESUME';
  runId: Uuid;
  threadId: Uuid;
  attemptId: Uuid;
  /** 이 시도에만 유효한 Tool 호출 권한. Checkpoint·로그·모델 입력에 넣지 않는다. */
  capabilityToken: string;
  graphVersion: string;
  resume: AgentResumeDecision | null;
}

export interface AgentDraftRef {
  draftId: Uuid;
  version: number;
  contentSha256: string;
  evidenceSnapshotHash: string;
}

export interface AgentUsage {
  graphSteps: number;
  toolCalls: number;
  llmCalls: number;
  schemaRetries: number;
  repairs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  llmMs: number;
}

export interface AgentExecuteResponse {
  schemaVersion: '1.0';
  runId: Uuid;
  threadId: Uuid;
  graphVersion: string;
  status: 'WAITING_FOR_REVIEW' | 'COMPLETED' | 'PARTIAL' | 'REJECTED' | 'FAILED';
  outcome: AgentOutcome | null;
  errorCode: AgentErrorCode | null;
  intent: AgentIntent | null;
  intentSource: 'RULE' | 'LLM' | 'MEMORY' | null;
  route: 'FAST_PATH' | 'SUPERVISOR' | null;
  draft: AgentDraftRef | null;
  usage: AgentUsage;
  promptHashes: Record<string, string>;
  provider: LlmProviderInfo | null;
}

/** Graph가 시작할 때 Gateway에서 받는 실행 정보. 환자 식별정보는 없고 작업용 참조만 있다. */
export interface AgentRunContext {
  runId: Uuid;
  threadId: Uuid;
  request: string;
  hasPatient: boolean;
  /** 이 실행의 환자·기관 범위를 나타내는 불투명 참조. 모든 근거의 scopeRef와 같아야 한다. */
  scopeRef: string;
  today: string;
  includeExperimental: boolean;
  allowedSkills: AgentSkill[];
  /** 치료사의 수정 요청(있을 때만) */
  changeRequest: string | null;
  draftVersion: number;
}

export interface AgentToolCall {
  toolCallId: string;
  skill: AgentSkill;
  toolName: AgentToolName;
  arguments: AgentToolArguments;
}
export interface AgentToolArguments {
  period?: AgentPeriod;
  limit?: number;
  query?: string;
  category?: KnowledgeCategory;
  citationId?: string;
}

export interface AgentCalculation {
  calculationId: string;
  previousValue: number;
  latestValue: number;
  delta: number;
  /** 기준값이 0·음수이거나 각도처럼 비율이 맞지 않는 지표는 null */
  relativeChange: number | null;
  previousRecordedAt: IsoDateTime;
  comparability: 'COMPARABLE' | 'COMPARISON_LIMITED';
  reasons: string[];
}

export interface AgentEvidence {
  evidenceId: string;
  type: AgentEvidenceType;
  scopeRef: string;
  sourceId: Uuid;
  sourceVersion: string;
  recordedAt: IsoDateTime | null;
  qualityStatus: string | null;
  reviewStatus: string | null;
  attribution: AgentAttribution;
  metricId: string | null;
  label: string;
  value: number | null;
  unit: string | null;
  calculation: AgentCalculation | null;
  /** 원문 그대로의 인용(전사 구간·일지 항목·문서 조각) */
  quote: string | null;
  speaker: string | null;
  segmentIndex: number | null;
  startMs: number | null;
  endMs: number | null;
  documentId: Uuid | null;
  documentVersionId: Uuid | null;
  chunkId: Uuid | null;
  page: number | null;
  sectionPath: string[];
  experimental: boolean;
  limitations: string[];
  contentHash: string;
}

export interface AgentMissingRecord {
  kind: string;
  reason: 'NO_RECORD' | 'NOT_REVIEWED' | 'ONLY_ONE_RECORD' | 'NOT_COMPARABLE' | 'TOOL_FAILED';
  detail: string | null;
}

export interface AgentToolResult {
  toolCallId: string;
  toolName: AgentToolName;
  evidence: AgentEvidence[];
  missing: AgentMissingRecord[];
  /** 검토 전·반려·품질 부족 등으로 뺀 건수 */
  excluded: Record<string, number>;
  limitations: string[];
  replayed: boolean;
}

export interface AgentClaim {
  claimId: string;
  text: string;
  evidenceIds: string[];
  /** RULE: 서버가 근거 값으로 만든 문장, LLM: 모델이 쓴 문장 */
  origin: 'RULE' | 'LLM';
  verification: AgentVerification;
  flags: string[];
}
export interface AgentSection {
  type: AgentSectionType;
  claims: AgentClaim[];
}
export interface AgentConflict {
  evidenceIds: string[];
  reason: string;
}
export interface AgentToolFailure {
  toolName: string;
  errorCode: string;
}
export interface AgentDraftContent {
  schemaVersion: '1.0';
  outputType: AgentOutputType;
  title: string;
  period: { start: string; end: string } | null;
  sections: AgentSection[];
  missingRecords: AgentMissingRecord[];
  measurementLimitations: string[];
  conflicts: AgentConflict[];
  toolFailures: AgentToolFailure[];
  excluded: Record<string, number>;
  /** 검증에서 뺀 문장 수와 사유(문장은 저장하지 않는다) */
  removedClaims: { reasons: string[] }[];
  /** 확인이 필요할 때의 안내(고정 문구) */
  notice: string | null;
  reviewRequired: boolean;
}

export interface AgentTraceSpanIn {
  spanKey: string;
  parentKey: string | null;
  kind: 'NODE' | 'LLM';
  name: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'INTERRUPTED';
  startedAt: IsoDateTime;
  endedAt: IsoDateTime | null;
  durationMs: number | null;
  resultCount: number | null;
  errorCode: string | null;
  modelId: string | null;
  promptVersion: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  retryCount: number;
}

type Keys<T> = readonly (keyof T)[];
export const AGENT_CONTRACT_KEYS = {
  AgentResumeDecision: ['reviewId', 'decision', 'draftVersion', 'draftContentHash'] satisfies Keys<AgentResumeDecision>,
  AgentExecuteRequest: ['schemaVersion', 'requestId', 'mode', 'runId', 'threadId', 'attemptId', 'capabilityToken', 'graphVersion', 'resume'] satisfies Keys<AgentExecuteRequest>,
  AgentDraftRef: ['draftId', 'version', 'contentSha256', 'evidenceSnapshotHash'] satisfies Keys<AgentDraftRef>,
  AgentUsage: ['graphSteps', 'toolCalls', 'llmCalls', 'schemaRetries', 'repairs', 'promptTokens', 'completionTokens', 'llmMs'] satisfies Keys<AgentUsage>,
  AgentExecuteResponse: [
    'schemaVersion', 'runId', 'threadId', 'graphVersion', 'status', 'outcome', 'errorCode', 'intent', 'intentSource', 'route', 'draft', 'usage', 'promptHashes', 'provider',
  ] satisfies Keys<AgentExecuteResponse>,
  AgentRunContext: ['runId', 'threadId', 'request', 'hasPatient', 'scopeRef', 'today', 'includeExperimental', 'allowedSkills', 'changeRequest', 'draftVersion'] satisfies Keys<AgentRunContext>,
  AgentCalculation: ['calculationId', 'previousValue', 'latestValue', 'delta', 'relativeChange', 'previousRecordedAt', 'comparability', 'reasons'] satisfies Keys<AgentCalculation>,
  AgentEvidence: [
    'evidenceId', 'type', 'scopeRef', 'sourceId', 'sourceVersion', 'recordedAt', 'qualityStatus', 'reviewStatus', 'attribution', 'metricId', 'label', 'value', 'unit', 'calculation',
    'quote', 'speaker', 'segmentIndex', 'startMs', 'endMs', 'documentId', 'documentVersionId', 'chunkId', 'page', 'sectionPath', 'experimental', 'limitations', 'contentHash',
  ] satisfies Keys<AgentEvidence>,
  AgentMissingRecord: ['kind', 'reason', 'detail'] satisfies Keys<AgentMissingRecord>,
  AgentToolResult: ['toolCallId', 'toolName', 'evidence', 'missing', 'excluded', 'limitations', 'replayed'] satisfies Keys<AgentToolResult>,
  AgentClaim: ['claimId', 'text', 'evidenceIds', 'origin', 'verification', 'flags'] satisfies Keys<AgentClaim>,
  AgentSection: ['type', 'claims'] satisfies Keys<AgentSection>,
  AgentConflict: ['evidenceIds', 'reason'] satisfies Keys<AgentConflict>,
  AgentToolFailure: ['toolName', 'errorCode'] satisfies Keys<AgentToolFailure>,
  AgentDraftContent: [
    'schemaVersion', 'outputType', 'title', 'period', 'sections', 'missingRecords', 'measurementLimitations', 'conflicts', 'toolFailures', 'excluded', 'removedClaims', 'notice', 'reviewRequired',
  ] satisfies Keys<AgentDraftContent>,
  AgentTraceSpanIn: [
    'spanKey', 'parentKey', 'kind', 'name', 'status', 'startedAt', 'endedAt', 'durationMs', 'resultCount', 'errorCode', 'modelId', 'promptVersion', 'inputTokens', 'outputTokens', 'retryCount',
  ] satisfies Keys<AgentTraceSpanIn>,
} as const;

// ── REST 모델 ──

export interface CreateAgentThreadRequest {
  patientId?: Uuid | null;
}
export interface AgentThreadView {
  id: Uuid;
  patientId: Uuid | null;
  patientName: string | null;
  status: (typeof AGENT_THREAD_STATUSES)[number];
  createdAt: IsoDateTime;
  lastActivityAt: IsoDateTime;
  expiresAt: IsoDateTime;
}
export interface AgentThreadDetail extends AgentThreadView {
  runs: AgentRunSummary[];
}

export interface CreateAgentRunRequest {
  threadId: Uuid;
  request: string;
  includeExperimental?: boolean;
}
export interface AgentRunSummary {
  id: Uuid;
  threadId: Uuid;
  patientId: Uuid | null;
  patientName: string | null;
  status: AgentRunStatus;
  outcome: AgentOutcome | null;
  intent: AgentIntent | null;
  request: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: IsoDateTime;
  completedAt: IsoDateTime | null;
}
export interface AgentRunDetail extends AgentRunSummary {
  intentSource: 'RULE' | 'LLM' | 'MEMORY' | null;
  route: 'FAST_PATH' | 'SUPERVISOR' | null;
  includeExperimental: boolean;
  graphVersion: string;
  jobStatus: AIJobStatus | null;
  llmModelId: string | null;
  isMock: boolean;
  usage: AgentUsage | null;
  reviewExpiresAt: IsoDateTime | null;
  currentDraftVersion: number;
  reviews: AgentReviewView[];
}
export interface AgentRunAccepted {
  runId: Uuid;
  jobId: Uuid;
  status: AgentRunStatus;
  replayed: boolean;
}
export interface AgentReviewView {
  id: Uuid;
  draftVersion: number;
  decision: AgentReviewDecision;
  comment: string | null;
  createdAt: IsoDateTime;
}

export interface AgentEvidenceView extends Omit<AgentEvidence, 'scopeRef' | 'contentHash'> {
  /** CURRENT: 원본이 그대로, STALE: 원본이 바뀜, REVOKED: 볼 수 없게 됨 */
  state: 'CURRENT' | 'STALE' | 'REVOKED';
}
export interface AgentDraftView {
  runId: Uuid;
  draftId: Uuid;
  version: number;
  contentSha256: string;
  evidenceSnapshotHash: string;
  createdAt: IsoDateTime;
  /** 접근할 수 없게 된 근거의 문장은 text가 빈 문자열이고 verification이 SOURCE_ACCESS_REVOKED다 */
  content: AgentDraftContent;
  evidence: AgentEvidenceView[];
  isMock: boolean;
}
export interface AgentReviewRequestView {
  draft: AgentDraftView;
  reviewExpiresAt: IsoDateTime | null;
  /** 원본이 바뀌었으면 승인할 수 없다 */
  approvable: boolean;
  blockedReason: string | null;
}
export interface ReviewAgentDraftRequest {
  draftVersion: number;
  draftContentHash: string;
  evidenceSnapshotHash: string;
  comment?: string;
}

export type AgentNodeState = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'SKIPPED' | 'WAITING_FOR_REVIEW';
export interface AgentTraceView {
  runId: Uuid;
  traceId: string;
  graphVersion: string;
  nodes: {
    name: string;
    /** 결정적 서버 처리인지, 이 실행에서 모델을 호출했는지 */
    kind: 'RULE' | 'LLM_AGENT' | 'TOOL_AGENT' | 'HUMAN';
    state: AgentNodeState;
    executions: { startedAt: IsoDateTime; endedAt: IsoDateTime | null; durationMs: number | null; status: string; resultCount: number | null; errorCode: string | null; retryCount: number }[];
    tools: { toolName: string; status: string; durationMs: number; resultCount: number | null; errorCode: string | null; startedAt: IsoDateTime }[];
    llmCalls: { startedAt: IsoDateTime; durationMs: number | null; modelId: string | null; promptVersion: string | null; inputTokens: number | null; outputTokens: number | null; status: string }[];
  }[];
}

export interface AgentAccessView {
  enabled: boolean;
  requestsPerMinute: number;
}

/** ADMIN 운영 화면 — 요청·초안·근거·환자·사용자 없음 */
export interface AgentAdminMetrics {
  runs: { total24h: number; byStatus: { status: AgentRunStatus; count: number }[]; byIntent: { intent: string; count: number }[]; fastPath24h: number };
  waitingForReview: number;
  tools24h: { toolName: string; count: number; failed: number; p50Ms: number | null; p95Ms: number | null }[];
  nodes24h: { name: string; count: number; p50Ms: number | null; p95Ms: number | null }[];
  duration24h: { p50Ms: number | null; p95Ms: number | null };
  llm24h: { calls: number; p50Ms: number | null; p95Ms: number | null };
  timeouts24h: number;
  errors24h: { code: string; count: number }[];
  queue: { waiting: number; running: number };
}
export interface AgentAdminJob {
  id: Uuid;
  jobType: string;
  status: AIJobStatus;
  runStatus: AgentRunStatus;
  attempts: number;
  errorCode: string | null;
  createdAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
}
export interface AgentAdminHealth {
  enabled: boolean;
  aiServer: 'UP' | 'DOWN';
  graphVersion: string | null;
  checkpointer: 'READY' | 'UNAVAILABLE';
  checkpointCount: number | null;
  llmAvailable: boolean;
  llmModelId: string | null;
  reason: string | null;
}
