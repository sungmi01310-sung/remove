/**
 * STEP 16 Knowledge AI(RAG) 계약과 REST 모델.
 *
 * 내부 계약 기준: apps/ai-server/app/schemas/knowledge.py (Pydantic) → contracts/ai-contract.schema.json
 * - FastAPI는 DB에 접근하지 않는다. NestJS가 권한을 확인한 후보만 보낸다.
 * - 답변은 의료 판단이 아니라 등록 문서에서 확인한 내용이다. 모든 주장에는 원문에서 다시 찾은 인용이 있다.
 */
import type { IsoDateTime, Uuid } from './common.js';
import type {
  AIJobStatus,
  KnowledgeAnswerStatus,
  KnowledgeCategory,
  KnowledgeCitationIntegrity,
  KnowledgeIndexStatus,
  KnowledgePublicationAction,
  KnowledgeSourceFormat,
  KnowledgeVersionStatus,
  KnowledgeVisibility,
} from './enums.js';
import type { LlmProviderInfo } from './therapy-note.js';

export const KNOWLEDGE_RETRIEVAL_STRATEGIES = ['DENSE_ONLY', 'LEXICAL_ONLY', 'HYBRID_RRF', 'HYBRID_RRF_RERANK'] as const;
export type KnowledgeRetrievalStrategy = (typeof KNOWLEDGE_RETRIEVAL_STRATEGIES)[number];
export const KNOWLEDGE_QUESTION_MIN_LENGTH = 2;
export const KNOWLEDGE_QUESTION_MAX_LENGTH = 500;
export const KNOWLEDGE_SEARCH_MAX_RESULTS = 10;
export const KNOWLEDGE_MAX_CANDIDATES = 60;
export const RAG_PROMPT_VERSION = 'rag-answer-v1';

// ── 내부 계약(Worker/API ↔ FastAPI) ──

export interface KnowledgeFileRef {
  bucket: string;
  key: string;
  sizeBytes: number;
  sha256: string;
  mimeType: string;
}

export interface ChunkingOptions {
  strategy: 'FIXED_TOKEN' | 'PARAGRAPH' | 'SECTION';
  size: number;
  overlap: number;
}

export interface KnowledgeProcessRequest {
  schemaVersion: '1.0';
  requestId?: string | null;
  organizationId: Uuid;
  documentVersionId: Uuid;
  title: string;
  sourceFormat: KnowledgeSourceFormat;
  file: KnowledgeFileRef;
  chunking?: ChunkingOptions | null;
  embeddingModelId: string;
}

export interface PageSpan {
  pageNumber: number;
  start: number;
  end: number;
}

export interface KnowledgeChunkOut {
  index: number;
  content: string;
  searchText: string;
  sourceStart: number;
  sourceEnd: number;
  pageStart: number | null;
  pageEnd: number | null;
  sectionPath: string[];
  tokenCount: number;
  contentHash: string;
}

export interface KnowledgeProcessResponse {
  schemaVersion: '1.0';
  documentVersionId: Uuid;
  parserName: string;
  parserVersion: string;
  normalizerVersion: string;
  chunkerVersion: string;
  chunking: ChunkingOptions;
  chunkingConfigHash: string;
  sourceTextSha256: string;
  characterCount: number;
  pageCount: number | null;
  pages: PageSpan[];
  sectionCount: number;
  chunks: KnowledgeChunkOut[];
  warnings: string[];
  timings: Record<string, number>;
}

export interface KnowledgeEmbeddingRequest {
  schemaVersion: '1.0';
  requestId?: string | null;
  modelId: string;
  expectedModelKey?: string | null;
  purpose: 'QUERY' | 'PASSAGE';
  texts: string[];
}

export interface KnowledgeEmbeddingResponse {
  schemaVersion: '1.0';
  modelId: string;
  modelKey: string;
  dimension: number;
  normalized: true;
  vectors: number[][];
  durationMs: number;
}

export interface KnowledgeCandidateIn {
  chunkId: Uuid;
  documentId: Uuid;
  documentVersionId: Uuid;
  title: string;
  sectionPath: string[];
  content: string;
  sourceStart: number;
  sourceEnd: number;
  pageStart?: number | null;
  pageEnd?: number | null;
  denseRank?: number | null;
  denseScore?: number | null;
  lexicalRank?: number | null;
  lexicalScore?: number | null;
}

export interface KnowledgeRankRequest {
  schemaVersion: '1.0';
  requestId?: string | null;
  question: string;
  strategy?: KnowledgeRetrievalStrategy | null;
  embeddingModelKey?: string | null;
  finalTop?: number | null;
  candidates: KnowledgeCandidateIn[];
}

export interface RankedItem {
  chunkId: Uuid;
  rank: number;
  denseRank: number | null;
  denseScore: number | null;
  lexicalRank: number | null;
  lexicalScore: number | null;
  rrfScore: number | null;
  fusedRank: number | null;
  rerankerScore: number | null;
  sourceId: string | null;
  excludedReason: string | null;
}

export interface RetrievalMetadata {
  requestedStrategy: KnowledgeRetrievalStrategy;
  retrievalStrategy: KnowledgeRetrievalStrategy;
  retrievalConfigVersion: string;
  embeddingModelKey: string | null;
  rerankerModelKey: string | null;
  denseCandidateCount: number;
  lexicalCandidateCount: number;
  fusedCandidateCount: number;
  finalContextCount: number;
  contextTokenEstimate: number;
  fusionMs: number;
  rerankingMs: number;
  evidenceWeak: boolean;
  warnings: string[];
}

export interface KnowledgeRankResponse {
  schemaVersion: '1.0';
  items: RankedItem[];
  retrieval: RetrievalMetadata;
}

export interface KnowledgeAnswerRequest extends KnowledgeRankRequest {
  organizationId: Uuid;
  questionId: Uuid;
  llmModelId: string;
  promptVersion: string;
}

export interface KnowledgeCitationOut {
  sourceId: string;
  chunkId: Uuid;
  documentId: Uuid;
  documentVersionId: Uuid;
  integrity: KnowledgeCitationIntegrity;
  quote: string;
  sourceStart: number | null;
  sourceEnd: number | null;
}

export interface KnowledgeClaimOut {
  claimId: string;
  text: string;
  citations: KnowledgeCitationOut[];
  textOverlap: number;
  reviewFlags: string[];
}

export interface KnowledgeConflictOut {
  kind: 'NUMERIC_MISMATCH';
  sides: KnowledgeCitationOut[];
}

export interface RejectedClaimOut {
  reasons: string[];
}

export interface RagTokenUsage {
  promptTokens: number | null;
  completionTokens: number | null;
}

export interface KnowledgeAnswerResponse {
  schemaVersion: '1.0';
  questionId: Uuid;
  pipelineName: 'knowledge-answer-generation';
  pipelineVersion: string;
  status: KnowledgeAnswerStatus;
  statusReason: string | null;
  claims: KnowledgeClaimOut[];
  conflicts: KnowledgeConflictOut[];
  limitations: string[];
  rejectedClaims: RejectedClaimOut[];
  retrieval: RetrievalMetadata | null;
  items: RankedItem[];
  provider: LlmProviderInfo | null;
  promptVersion: string;
  promptHash: string;
  generationConfig: Record<string, unknown>;
  schemaRetryCount: number;
  tokenUsage: RagTokenUsage | null;
  timings: Record<string, number>;
}

export interface KnowledgeModelState {
  modelId: string;
  modelKey: string;
  kind: 'EMBEDDING' | 'RERANKER';
  license: string;
  dimension: number | null;
  maxSequenceLength: number;
  installed: boolean;
  loaded: boolean;
  active: boolean;
}

export interface KnowledgeModelsResponse {
  schemaVersion: '1.0';
  enabled: boolean;
  retrievalConfigVersion: string;
  chunking: ChunkingOptions;
  strategy: KnowledgeRetrievalStrategy;
  rerankerEnabled: boolean;
  promptVersion: string;
  llmAvailable: boolean;
  llmUnavailableReason: string | null;
  llmModelId: string;
  models: KnowledgeModelState[];
}

type Keys<T> = readonly (keyof T)[];
const RANK_KEYS = ['schemaVersion', 'requestId', 'question', 'strategy', 'embeddingModelKey', 'finalTop', 'candidates'] as const satisfies Keys<KnowledgeRankRequest>;
export const KNOWLEDGE_CONTRACT_KEYS = {
  KnowledgeFileRef: ['bucket', 'key', 'sizeBytes', 'sha256', 'mimeType'] satisfies Keys<KnowledgeFileRef>,
  ChunkingOptions: ['strategy', 'size', 'overlap'] satisfies Keys<ChunkingOptions>,
  KnowledgeProcessRequest: [
    'schemaVersion', 'requestId', 'organizationId', 'documentVersionId', 'title', 'sourceFormat', 'file', 'chunking', 'embeddingModelId',
  ] satisfies Keys<KnowledgeProcessRequest>,
  PageSpan: ['pageNumber', 'start', 'end'] satisfies Keys<PageSpan>,
  KnowledgeChunkOut: [
    'index', 'content', 'searchText', 'sourceStart', 'sourceEnd', 'pageStart', 'pageEnd', 'sectionPath', 'tokenCount', 'contentHash',
  ] satisfies Keys<KnowledgeChunkOut>,
  KnowledgeProcessResponse: [
    'schemaVersion', 'documentVersionId', 'parserName', 'parserVersion', 'normalizerVersion', 'chunkerVersion', 'chunking', 'chunkingConfigHash', 'sourceTextSha256',
    'characterCount', 'pageCount', 'pages', 'sectionCount', 'chunks', 'warnings', 'timings',
  ] satisfies Keys<KnowledgeProcessResponse>,
  KnowledgeEmbeddingRequest: ['schemaVersion', 'requestId', 'modelId', 'expectedModelKey', 'purpose', 'texts'] satisfies Keys<KnowledgeEmbeddingRequest>,
  KnowledgeEmbeddingResponse: ['schemaVersion', 'modelId', 'modelKey', 'dimension', 'normalized', 'vectors', 'durationMs'] satisfies Keys<KnowledgeEmbeddingResponse>,
  KnowledgeCandidateIn: [
    'chunkId', 'documentId', 'documentVersionId', 'title', 'sectionPath', 'content', 'sourceStart', 'sourceEnd', 'pageStart', 'pageEnd', 'denseRank', 'denseScore',
    'lexicalRank', 'lexicalScore',
  ] satisfies Keys<KnowledgeCandidateIn>,
  KnowledgeRankRequest: RANK_KEYS,
  RankedItem: [
    'chunkId', 'rank', 'denseRank', 'denseScore', 'lexicalRank', 'lexicalScore', 'rrfScore', 'fusedRank', 'rerankerScore', 'sourceId', 'excludedReason',
  ] satisfies Keys<RankedItem>,
  RetrievalMetadata: [
    'requestedStrategy', 'retrievalStrategy', 'retrievalConfigVersion', 'embeddingModelKey', 'rerankerModelKey', 'denseCandidateCount', 'lexicalCandidateCount',
    'fusedCandidateCount', 'finalContextCount', 'contextTokenEstimate', 'fusionMs', 'rerankingMs', 'evidenceWeak', 'warnings',
  ] satisfies Keys<RetrievalMetadata>,
  KnowledgeRankResponse: ['schemaVersion', 'items', 'retrieval'] satisfies Keys<KnowledgeRankResponse>,
  KnowledgeAnswerRequest: [...RANK_KEYS, 'organizationId', 'questionId', 'llmModelId', 'promptVersion'] satisfies Keys<KnowledgeAnswerRequest>,
  KnowledgeCitationOut: [
    'sourceId', 'chunkId', 'documentId', 'documentVersionId', 'integrity', 'quote', 'sourceStart', 'sourceEnd',
  ] satisfies Keys<KnowledgeCitationOut>,
  KnowledgeClaimOut: ['claimId', 'text', 'citations', 'textOverlap', 'reviewFlags'] satisfies Keys<KnowledgeClaimOut>,
  KnowledgeConflictOut: ['kind', 'sides'] satisfies Keys<KnowledgeConflictOut>,
  RejectedClaimOut: ['reasons'] satisfies Keys<RejectedClaimOut>,
  RagTokenUsage: ['promptTokens', 'completionTokens'] satisfies Keys<RagTokenUsage>,
  KnowledgeAnswerResponse: [
    'schemaVersion', 'questionId', 'pipelineName', 'pipelineVersion', 'status', 'statusReason', 'claims', 'conflicts', 'limitations', 'rejectedClaims', 'retrieval',
    'items', 'provider', 'promptVersion', 'promptHash', 'generationConfig', 'schemaRetryCount', 'tokenUsage', 'timings',
  ] satisfies Keys<KnowledgeAnswerResponse>,
  KnowledgeModelState: [
    'modelId', 'modelKey', 'kind', 'license', 'dimension', 'maxSequenceLength', 'installed', 'loaded', 'active',
  ] satisfies Keys<KnowledgeModelState>,
  KnowledgeModelsResponse: [
    'schemaVersion', 'enabled', 'retrievalConfigVersion', 'chunking', 'strategy', 'rerankerEnabled', 'promptVersion', 'llmAvailable', 'llmUnavailableReason',
    'llmModelId', 'models',
  ] satisfies Keys<KnowledgeModelsResponse>,
} as const;

// ── REST 모델 ──

/** 처리 중인 상태(화면 폴링·중복 실행 방지에 사용) */
export const KNOWLEDGE_PROCESSING_STATUSES: readonly KnowledgeVersionStatus[] = ['VALIDATING', 'PARSING', 'CHUNKING', 'EMBEDDING', 'INDEXING'];

export interface KnowledgeAccessView {
  enabled: boolean;
  canManage: boolean;
  canPublish: boolean;
  canPublishGlobal: boolean;
  /** 검색 분석 정보 표시 여부(개발·평가 환경 전용 서버 설정) */
  debugEnabled: boolean;
}

export interface KnowledgeVersionSummary {
  id: Uuid;
  documentId: Uuid;
  versionNumber: number;
  versionLabel: string | null;
  sourceFormat: KnowledgeSourceFormat;
  status: KnowledgeVersionStatus;
  progress: number;
  errorCode: string | null;
  errorMessage: string | null;
  isActive: boolean;
  pageCount: number | null;
  chunkCount: number | null;
  characterCount: number | null;
  warnings: string[];
  createdByName: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  publishedAt: IsoDateTime | null;
  revokedAt: IsoDateTime | null;
}

export interface KnowledgeVersionDetail extends KnowledgeVersionSummary {
  originalFileName: string;
  sizeBytes: number;
  fileSha256: string;
  parserVersion: string | null;
  normalizerVersion: string | null;
  chunkerVersion: string | null;
  chunking: ChunkingOptions | null;
  /** 현재 검색 모델로 만든 벡터 수(chunkCount와 같아야 공개할 수 있다) */
  embeddings: { modelKey: string; count: number; active: boolean }[];
  reviewedByName: string | null;
  reviewedAt: IsoDateTime | null;
  activeJobId: Uuid | null;
}

export interface KnowledgeDocumentSummary {
  id: Uuid;
  title: string;
  description: string | null;
  category: KnowledgeCategory;
  visibility: KnowledgeVisibility;
  /** 우리 기관 소유 문서인지(공용 문서는 다른 기관이 관리할 수 있다) */
  owned: boolean;
  createdByName: string | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  activeVersion: { id: Uuid; versionNumber: number; versionLabel: string | null; publishedAt: IsoDateTime | null } | null;
  /** 관리 권한이 있을 때만 */
  latestVersion: { id: Uuid; versionNumber: number; versionLabel: string | null; status: KnowledgeVersionStatus; progress: number; errorCode: string | null } | null;
}

export interface KnowledgeDocumentDetail extends KnowledgeDocumentSummary {
  sourceUrl: string | null;
  publisher: string | null;
  license: string | null;
  versions: KnowledgeVersionDetail[];
  history: KnowledgePublicationEvent[];
  can: { manage: boolean; publish: boolean };
}

export interface KnowledgePublicationEvent {
  id: Uuid;
  versionNumber: number;
  action: KnowledgePublicationAction;
  previousStatus: KnowledgeVersionStatus;
  newStatus: KnowledgeVersionStatus;
  reason: string | null;
  actorName: string;
  createdAt: IsoDateTime;
}

export interface KnowledgeChunkPreview {
  chunkIndex: number;
  content: string;
  sectionPath: string[];
  pageStart: number | null;
  pageEnd: number | null;
  tokenCount: number;
}

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CreateKnowledgeDocumentRequest {
  title: string;
  description?: string;
  category: KnowledgeCategory;
  visibility?: KnowledgeVisibility;
  sourceUrl?: string;
  publisher?: string;
  license?: string;
  /** 자료를 등록·사용할 권한이 있음을 등록자가 확인(필수 true) */
  usageRightsConfirmed: true;
  fileId: Uuid;
  versionLabel?: string;
}

export interface CreateKnowledgeVersionRequest {
  fileId: Uuid;
  versionLabel?: string;
}

export interface KnowledgeSearchRequest {
  query: string;
  category?: KnowledgeCategory;
  limit?: number;
  /** 검색 방식 비교(개발·평가 환경에서만 허용) */
  strategy?: KnowledgeRetrievalStrategy;
}

export interface KnowledgeSearchHit {
  rank: number;
  chunkId: Uuid;
  documentId: Uuid;
  documentVersionId: Uuid;
  title: string;
  versionLabel: string | null;
  versionNumber: number;
  category: KnowledgeCategory;
  visibility: KnowledgeVisibility;
  pageStart: number | null;
  pageEnd: number | null;
  sectionPath: string[];
  content: string;
}

export interface KnowledgeRetrievalDebug {
  strategy: KnowledgeRetrievalStrategy;
  configVersion: string;
  embeddingModel: string | null;
  embeddingDimension: number | null;
  rerankerModel: string | null;
  contextTokenEstimate: number;
  timings: { queryEmbeddingMs: number; databaseMs: number; fusionMs: number; rerankMs: number; totalMs: number; generationMs?: number | null };
  items: RankedItem[];
}

export interface KnowledgeSearchResponse {
  hits: KnowledgeSearchHit[];
  corpusVersion: string;
  strategy: KnowledgeRetrievalStrategy;
  /** 근거가 약하다는 신호(점수 기준 미달) — 결과는 그대로 보여 주되 안내한다 */
  evidenceWeak: boolean;
  warnings: string[];
  debug: KnowledgeRetrievalDebug | null;
}

export interface AskKnowledgeQuestionRequest {
  question: string;
  category?: KnowledgeCategory;
}

export interface KnowledgeQuestionAccepted {
  questionId: Uuid;
  jobId: Uuid;
  status: AIJobStatus;
}

export interface KnowledgeQuestionStatusView {
  questionId: Uuid;
  jobId: Uuid;
  jobStatus: AIJobStatus;
  progress: number;
  answerStatus: KnowledgeAnswerStatus | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export type KnowledgeCitationAvailability = 'AVAILABLE' | 'SUPERSEDED' | 'UNAVAILABLE';

export interface KnowledgeCitationSummary {
  id: Uuid;
  ordinal: number;
  integrity: KnowledgeCitationIntegrity;
  availability: KnowledgeCitationAvailability;
  /** 사용할 수 없으면 null(철회·삭제 문서의 정보를 보여 주지 않는다) */
  title: string | null;
  versionLabel: string | null;
  page: number | null;
}

export interface KnowledgeClaimView {
  claimId: string;
  /** 근거 문서가 철회·삭제되면 null */
  text: string | null;
  reviewFlags: string[];
  citations: KnowledgeCitationSummary[];
}

export interface KnowledgeAnswerView {
  questionId: Uuid;
  question: string | null;
  answerStatus: KnowledgeAnswerStatus;
  statusReason: string | null;
  claims: KnowledgeClaimView[];
  conflicts: { conflictId: string; citations: KnowledgeCitationSummary[] }[];
  limitations: string[];
  rejectedClaimCount: number;
  isMock: boolean;
  llmModelId: string | null;
  createdAt: IsoDateTime;
  completedAt: IsoDateTime | null;
  /** 질문·답변 본문이 지워지는 시각 */
  expiresAt: IsoDateTime;
  debug: KnowledgeRetrievalDebug | null;
}

export interface KnowledgeCitationView {
  id: Uuid;
  ordinal: number;
  availability: KnowledgeCitationAvailability;
  integrity: KnowledgeCitationIntegrity;
  documentId: Uuid | null;
  title: string | null;
  versionNumber: number | null;
  versionLabel: string | null;
  versionStatus: KnowledgeVersionStatus | null;
  sourceUrl: string | null;
  publisher: string | null;
  sectionPath: string[];
  page: number | null;
  /** 원문에서 다시 잘라 낸 인용. 위치를 특정하지 못한 인용(AMBIGUOUS)은 null */
  quote: string | null;
  /** 앞뒤 문맥(같은 조각 안) */
  before: string | null;
  after: string | null;
}

export interface KnowledgeIndexView {
  id: Uuid;
  modelId: string;
  modelKey: string;
  dimension: number;
  status: KnowledgeIndexStatus;
  targetChunks: number;
  embeddedChunks: number;
  errorCode: string | null;
  createdAt: IsoDateTime;
  activatedAt: IsoDateTime | null;
}

/** ADMIN 운영 화면 — 문서 제목·본문·질문·답변·사용자 없음 */
export interface KnowledgeAdminMetrics {
  documents: { total: number; processing: number; failed: number; published: number; readyForReview: number };
  chunks: number;
  embeddings: number;
  jobs: { jobType: string; waiting: number; running: number; succeeded24h: number; failed24h: number }[];
  search24h: { count: number; meanMs: number | null; p95Ms: number | null };
  answers24h: { count: number; meanGenerationMs: number | null; p95GenerationMs: number | null; byStatus: { status: string; count: number }[] };
  errors24h: { code: string; count: number }[];
  /** 데이터베이스 전체 기준 크기(byte) */
  storage: { documentBytes: number; chunkTableBytes: number; embeddingTableBytes: number };
  indexes: KnowledgeIndexView[];
}

export interface KnowledgeAdminJob {
  id: Uuid;
  jobType: string;
  status: AIJobStatus;
  progress: number;
  attempts: number;
  errorCode: string | null;
  createdAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
}

export interface KnowledgeMemberPermissionView {
  membershipId: Uuid;
  name: string;
  canManage: boolean;
  canPublish: boolean;
  canPublishGlobal: boolean;
}

// ── STEP 17 대비 Tool 계약(타입만 정의, Agent는 구현하지 않음) ──

/** search_knowledge: 권한 범위는 입력으로 받지 않고 서버의 인증 컨텍스트에서 정한다 */
export interface SearchKnowledgeToolInput {
  query: string;
  category?: KnowledgeCategory;
  limit?: number;
}
export interface SearchKnowledgeToolOutput {
  hits: Pick<KnowledgeSearchHit, 'chunkId' | 'documentVersionId' | 'title' | 'versionLabel' | 'pageStart' | 'pageEnd' | 'sectionPath' | 'content'>[];
  evidenceWeak: boolean;
}
export interface GetKnowledgeCitationToolInput {
  citationId: Uuid;
}
export type GetKnowledgeCitationToolOutput = KnowledgeCitationView;
