import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseDurationSeconds, type EnvironmentVariables } from './env.validation.js';

/** 타입이 보장된 설정 접근자. 비밀 값은 필요한 모듈에서만 직접 읽는다. */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {}

  get nodeEnv() {
    return this.config.get('NODE_ENV', { infer: true });
  }
  get isProduction() {
    return this.nodeEnv === 'production';
  }
  get version() {
    return this.config.get('APP_VERSION', { infer: true });
  }
  get port() {
    return this.config.get('PORT', { infer: true });
  }
  get logLevel() {
    return this.config.get('LOG_LEVEL', { infer: true });
  }
  get swaggerEnabled() {
    return this.config.get('SWAGGER_ENABLED', { infer: true }) === true;
  }
  get corsOrigins(): string[] {
    return this.config
      .get('FRONTEND_URL', { infer: true })
      .split(',')
      .map((origin: string) => origin.trim())
      .filter(Boolean);
  }
  get aiServerUrl(): string {
    return this.config.get('AI_SERVER_URL', { infer: true }).replace(/\/+$/, '');
  }
  get aiServerTimeoutMs() {
    return this.config.get('AI_SERVER_TIMEOUT_MS', { infer: true });
  }
  get healthCheckTimeoutMs() {
    return this.config.get('HEALTH_CHECK_TIMEOUT_MS', { infer: true });
  }
  get databaseUrl(): string {
    return this.config.get('DATABASE_URL', { infer: true });
  }
  get databasePoolMax() {
    return this.config.get('DATABASE_POOL_MAX', { infer: true });
  }
  get redisUrl(): string {
    return this.config.get('REDIS_URL', { infer: true });
  }
  // ── 인증 (STEP 05) ──
  get jwtAccessSecret(): string {
    return this.config.get('JWT_ACCESS_SECRET', { infer: true });
  }
  get csrfSecret(): string {
    return this.config.get('CSRF_SECRET', { infer: true });
  }
  get accessTokenTtlSeconds(): number {
    return parseDurationSeconds(this.config.get('JWT_ACCESS_TTL', { infer: true }));
  }
  get jwtIssuer(): string {
    return this.config.get('JWT_ISSUER', { infer: true });
  }
  get jwtAudience(): string {
    return this.config.get('JWT_AUDIENCE', { infer: true });
  }
  get sessionTtlMs(): number {
    return this.config.get('SESSION_TTL_DAYS', { infer: true }) * 86_400_000;
  }
  get cookieSecure(): boolean {
    return this.config.get('AUTH_COOKIE_SECURE', { infer: true }) === true;
  }
  get cookieSameSite(): 'lax' | 'strict' | 'none' {
    return this.config.get('AUTH_COOKIE_SAME_SITE', { infer: true });
  }
  get cookieDomain(): string | undefined {
    return this.config.get('AUTH_COOKIE_DOMAIN', { infer: true }) || undefined;
  }
  get rateLimitStore(): 'redis' | 'memory' {
    return this.config.get('RATE_LIMIT_STORE', { infer: true }) ?? 'memory';
  }
  get rateLimitFailMode(): 'closed' | 'open' {
    return this.config.get('RATE_LIMIT_FAIL_MODE', { infer: true });
  }
  get rateLimitTtlSeconds(): number {
    return this.config.get('RATE_LIMIT_TTL', { infer: true });
  }
  get rateLimitMax(): number {
    return this.config.get('RATE_LIMIT_MAX', { infer: true });
  }
  get loginMaxFailures(): number {
    return this.config.get('LOGIN_MAX_FAILURES', { infer: true });
  }
  get loginFailureWindowSeconds(): number {
    return this.config.get('LOGIN_FAILURE_WINDOW', { infer: true });
  }
  get trustProxy(): number {
    return this.config.get('TRUST_PROXY', { infer: true });
  }
  get publicSignupOrganizationSlug(): string | undefined {
    return this.config.get('PUBLIC_SIGNUP_ORGANIZATION_SLUG', { infer: true }) || undefined;
  }
  get invitationTtlMs(): number {
    return this.config.get('INVITATION_TTL_HOURS', { infer: true }) * 3_600_000;
  }
  /** 테스트용 고정 시각(production에서는 env 검증 단계에서 거부) */
  get fixedNow(): Date | null {
    const v = this.config.get('APP_FIXED_NOW', { infer: true });
    return v && !this.isProduction ? new Date(v) : null;
  }

  // ── STEP 07 비동기 AI 파이프라인 ──
  /** 내부 서비스 Token. Worker의 FastAPI 호출에서만 사용한다(로그·응답 출력 금지) */
  get aiInternalServiceToken(): string | undefined {
    return this.config.get('AI_INTERNAL_SERVICE_TOKEN', { infer: true }) || undefined;
  }
  get aiInferenceTimeoutMs(): number {
    return this.config.get('AI_INFERENCE_TIMEOUT_MS', { infer: true });
  }
  get aiQueueName(): string {
    return this.config.get('AI_QUEUE_NAME', { infer: true });
  }
  get aiJobMaxAttempts(): number {
    return this.config.get('AI_JOB_MAX_ATTEMPTS', { infer: true });
  }
  get aiJobBackoffMs(): number {
    return this.config.get('AI_JOB_BACKOFF_MS', { infer: true });
  }
  get aiWorkerConcurrency(): number {
    return this.config.get('AI_WORKER_CONCURRENCY', { infer: true });
  }
  get aiJobLeaseMs(): number {
    return this.config.get('AI_JOB_LEASE_MS', { infer: true });
  }
  get aiJobRequeueAfterMs(): number {
    return this.config.get('AI_JOB_REQUEUE_AFTER_MS', { infer: true });
  }
  get outboxPollIntervalMs(): number {
    return this.config.get('OUTBOX_POLL_INTERVAL_MS', { infer: true });
  }
  /** 개발·테스트 전용 PIPELINE_CHECK (production에서는 env 검증이 true를 거부) */
  get devPipelineCheckEnabled(): boolean {
    return this.config.get('ENABLE_DEV_PIPELINE_CHECK', { infer: true }) === true && !this.isProduction;
  }
  get metricsPort(): number | undefined {
    return this.config.get('METRICS_PORT', { infer: true }) ?? undefined;
  }
  get metricsHost(): string {
    return this.config.get('METRICS_HOST', { infer: true });
  }
  get storage(): {
    endpoint: string;
    publicEndpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
  } | null {
    const endpoint = this.config.get('OBJECT_STORAGE_ENDPOINT', { infer: true });
    const accessKeyId = this.config.get('OBJECT_STORAGE_ACCESS_KEY', { infer: true });
    const secretAccessKey = this.config.get('OBJECT_STORAGE_SECRET_KEY', { infer: true });
    if (!endpoint || !accessKeyId || !secretAccessKey) return null;
    return {
      endpoint: endpoint.replace(/\/+$/, ''),
      publicEndpoint: (this.config.get('OBJECT_STORAGE_PUBLIC_ENDPOINT', { infer: true }) || endpoint).replace(/\/+$/, ''),
      region: this.config.get('OBJECT_STORAGE_REGION', { infer: true }),
      bucket: this.config.get('OBJECT_STORAGE_BUCKET', { infer: true }),
      accessKeyId,
      secretAccessKey,
    };
  }
  get storageBucket(): string {
    return this.config.get('OBJECT_STORAGE_BUCKET', { infer: true });
  }
  get fileUploadUrlTtlSeconds(): number {
    return this.config.get('FILE_UPLOAD_URL_TTL_SECONDS', { infer: true });
  }
  get fileMaxAnalysisInputBytes(): number {
    return this.config.get('FILE_MAX_ANALYSIS_INPUT_BYTES', { infer: true });
  }

  // ── STEP 08 Pose 기록 ──
  get poseRecordingEnabled(): boolean {
    return this.config.get('POSE_RECORDING_ENABLED', { infer: true }) !== false;
  }
  get poseMaxSessionSeconds(): number {
    return this.config.get('POSE_MAX_SESSION_SECONDS', { infer: true });
  }
  get poseMaxBatchFrames(): number {
    return this.config.get('POSE_MAX_BATCH_FRAMES', { infer: true });
  }
  get poseMaxBatchBytes(): number {
    return this.config.get('POSE_MAX_BATCH_BYTES', { infer: true });
  }
  get poseMaxActiveSessionsPerUser(): number {
    return this.config.get('POSE_MAX_ACTIVE_SESSIONS_PER_USER', { infer: true });
  }
  get poseSessionIdleTimeoutMs(): number {
    return this.config.get('POSE_SESSION_IDLE_TIMEOUT_SECONDS', { infer: true }) * 1000;
  }
  get aiPoseEngineEnabled(): boolean {
    return this.config.get('AI_POSE_ENGINE_ENABLED', { infer: true }) === true && !this.isProduction;
  }

  // ── STEP 13 실시간 운동 분석 ──
  get liveAnalysisEnabled(): boolean {
    return this.config.get('LIVE_ANALYSIS_ENABLED', { infer: true }) !== false;
  }
  get liveStore(): 'redis' | 'memory' {
    return this.config.get('LIVE_STORE', { infer: true }) ?? 'memory';
  }
  get liveSocketTicketTtlMs(): number {
    return this.config.get('LIVE_SOCKET_TICKET_TTL_SECONDS', { infer: true }) * 1000;
  }
  get liveSessionMaxMs(): number {
    return this.config.get('LIVE_SESSION_MAX_SECONDS', { infer: true }) * 1000;
  }
  get liveWriterLeaseMs(): number {
    return this.config.get('LIVE_WRITER_LEASE_MS', { infer: true });
  }
  get liveMaxBatchesPerSecond(): number {
    return this.config.get('LIVE_MAX_BATCHES_PER_SECOND', { infer: true });
  }
  get liveQueueMaxBatches(): number {
    return this.config.get('LIVE_QUEUE_MAX_BATCHES', { infer: true });
  }
  get liveMaxConnectionsPerUser(): number {
    return this.config.get('LIVE_MAX_CONNECTIONS_PER_USER', { infer: true });
  }
  get liveInstanceId(): string | undefined {
    return this.config.get('LIVE_INSTANCE_ID', { infer: true }) ?? undefined;
  }

  // ── STEP 14 상담 음성 전사 ──
  get consultationAudioMaxBytes(): number {
    return this.config.get('CONSULTATION_AUDIO_MAX_BYTES', { infer: true });
  }
  get consultationAudioMaxSeconds(): number {
    return this.config.get('CONSULTATION_AUDIO_MAX_SECONDS', { infer: true });
  }
  get consultationAudioRetentionDays(): number {
    return this.config.get('CONSULTATION_AUDIO_RETENTION_DAYS', { infer: true });
  }
  get sttModelId(): 'whisper-tiny' | 'whisper-base' | 'whisper-small' {
    return this.config.get('STT_MODEL_ID', { infer: true }) ?? 'whisper-small';
  }
  get aiSttTimeoutMs(): number {
    return this.config.get('AI_STT_TIMEOUT_SECONDS', { infer: true }) * 1000;
  }
  get aiSpeechWorkerConcurrency(): number {
    return this.config.get('AI_SPEECH_WORKER_CONCURRENCY', { infer: true });
  }
  // ── STEP 15 LLM 치료 일지 초안 ──
  get noteGenerationEnabled(): boolean {
    return this.config.get('NOTE_GENERATION_ENABLED', { infer: true }) ?? false;
  }
  get noteLlmModelId(): string {
    return this.config.get('NOTE_LLM_MODEL_ID', { infer: true }) ?? 'qwen3-4b-instruct-q4km';
  }
  get aiLlmTimeoutMs(): number {
    return this.config.get('AI_LLM_TIMEOUT_SECONDS', { infer: true }) * 1000;
  }
  get aiLlmWorkerConcurrency(): number {
    return this.config.get('AI_LLM_WORKER_CONCURRENCY', { infer: true });
  }

  // ── STEP 16 Knowledge AI ──
  get knowledgeEnabled(): boolean {
    return this.config.get('KNOWLEDGE_ENABLED', { infer: true }) ?? false;
  }
  get knowledgeEmbeddingModelId(): string {
    return this.config.get('KNOWLEDGE_EMBEDDING_MODEL_ID', { infer: true });
  }
  get knowledgeLlmModelId(): string {
    return this.config.get('KNOWLEDGE_LLM_MODEL_ID', { infer: true });
  }
  get knowledgeVectorSearch(): 'exact' | 'hnsw' {
    return this.config.get('KNOWLEDGE_VECTOR_SEARCH', { infer: true });
  }
  get knowledgeRequestsPerMinute(): number {
    return this.config.get('KNOWLEDGE_REQUESTS_PER_MINUTE', { infer: true });
  }
  get knowledgeOrgMaxActiveJobs(): number {
    return this.config.get('KNOWLEDGE_ORG_MAX_ACTIVE_JOBS', { infer: true });
  }
  get knowledgeQuestionRetentionMs(): number {
    return this.config.get('KNOWLEDGE_QUESTION_RETENTION_HOURS', { infer: true }) * 3_600_000;
  }
  get knowledgeSearchTimeoutMs(): number {
    return this.config.get('KNOWLEDGE_SEARCH_TIMEOUT_MS', { infer: true });
  }
  get knowledgeProcessTimeoutMs(): number {
    return this.config.get('KNOWLEDGE_PROCESS_TIMEOUT_MS', { infer: true });
  }
  get knowledgeWorkerConcurrency(): number {
    return this.config.get('KNOWLEDGE_WORKER_CONCURRENCY', { infer: true });
  }
  get knowledgeDebugEnabled(): boolean {
    return this.config.get('KNOWLEDGE_DEBUG_ENABLED', { infer: true }) === true && !this.isProduction;
  }

  // ── STEP 19 리포트 PDF ──
  /** msedge·chrome 같은 설치된 브라우저 이름 또는 실행 파일 경로 */
  get reportBrowser(): string {
    return this.config.get('REPORT_BROWSER', { infer: true }) ?? (process.platform === 'win32' ? 'msedge' : 'chrome');
  }
  get reportMaxConcurrency(): number {
    return this.config.get('REPORT_MAX_CONCURRENCY', { infer: true });
  }
  get reportRenderTimeoutMs(): number {
    return this.config.get('REPORT_RENDER_TIMEOUT_SECONDS', { infer: true }) * 1000;
  }
  get reportMaxPages(): number {
    return this.config.get('REPORT_MAX_PAGES', { infer: true });
  }
  get reportMaxFileBytes(): number {
    return this.config.get('REPORT_MAX_FILE_BYTES', { infer: true });
  }

  // ── STEP 17 AI Copilot ──
  get agentEnabled(): boolean {
    return this.config.get('AGENT_ENABLED', { infer: true }) ?? false;
  }
  get agentGatewayToken(): string | undefined {
    return this.config.get('AGENT_GATEWAY_TOKEN', { infer: true }) || undefined;
  }
  get agentTimeoutMs(): number {
    return this.config.get('AGENT_TIMEOUT_SECONDS', { infer: true }) * 1000;
  }
  get agentWorkerConcurrency(): number {
    return this.config.get('AGENT_WORKER_CONCURRENCY', { infer: true });
  }
  get agentRequestsPerMinute(): number {
    return this.config.get('AGENT_REQUESTS_PER_MINUTE', { infer: true });
  }
  get agentMaxActiveRuns(): number {
    return this.config.get('AGENT_MAX_ACTIVE_RUNS', { infer: true });
  }
  get agentReviewTtlMs(): number {
    return this.config.get('AGENT_REVIEW_TTL_HOURS', { infer: true }) * 3_600_000;
  }
  get agentThreadRetentionMs(): number {
    return this.config.get('AGENT_THREAD_RETENTION_DAYS', { infer: true }) * 86_400_000;
  }

  get exposeDevInvitationToken(): boolean {
    return this.config.get('EXPOSE_DEV_INVITATION_TOKEN', { infer: true }) === true && !this.isProduction;
  }
}
