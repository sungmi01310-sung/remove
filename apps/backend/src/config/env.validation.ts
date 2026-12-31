import { plainToInstance, Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUrl, Matches, Max, Min, MinLength, validateSync } from 'class-validator';

const toBool = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? (value === '' ? undefined : ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())) : value;

/** 빈 문자열은 미설정으로 본다(.env의 `KEY=`) */
const emptyToUndefined = ({ value }: { value: unknown }) => (value === '' ? undefined : value);

const intOr =
  (fallback: number) =>
  ({ value }: { value: unknown }) =>
    value === undefined || value === '' ? fallback : Number(value);

/** "15m", "900s", "1h" → 초 */
export function parseDurationSeconds(value: string): number {
  const m = /^(\d+)\s*(s|m|h)?$/.exec(value.trim());
  if (!m) return NaN;
  const n = Number(m[1]);
  return m[2] === 'h' ? n * 3600 : m[2] === 'm' ? n * 60 : n;
}

/**
 * 환경변수 스키마.
 * - 필수(Required): 값이 없으면 서버가 시작되지 않고 누락 목록을 출력한다.
 * - 선택(Optional): 기본값을 사용한다.
 * 비밀 값(비밀번호·키)은 이 단계에서 직접 읽지 않으며, 접속 문자열은 로그/응답에 노출하지 않는다.
 */
export class EnvironmentVariables {
  // ── Optional ─────────────────────────────
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: 'development' | 'test' | 'production' = 'development';

  @IsString()
  APP_VERSION = '0.1.0';

  @Transform(({ value }) => (value === undefined || value === '' ? 4000 : Number(value)))
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT = 4000;

  @IsIn(['debug', 'info', 'warn', 'error'])
  LOG_LEVEL: 'debug' | 'info' | 'warn' | 'error' = 'info';

  /** 미설정 시 production에서는 false, 그 외 true */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  SWAGGER_ENABLED?: boolean;

  @Transform(({ value }) => (value === undefined || value === '' ? 3000 : Number(value)))
  @IsInt()
  @Min(100)
  @Max(60000)
  AI_SERVER_TIMEOUT_MS = 3000;

  @Transform(({ value }) => (value === undefined || value === '' ? 1500 : Number(value)))
  @IsInt()
  @Min(100)
  @Max(10000)
  HEALTH_CHECK_TIMEOUT_MS = 1500;

  @Transform(({ value }) => (value === undefined || value === '' ? 10 : Number(value)))
  @IsInt()
  @Min(1)
  @Max(100)
  DATABASE_POOL_MAX = 10;

  // ── 인증 (STEP 05) — Optional(기본값) ─────────────
  /** Access Token 유효기간 (예: 15m, 900s). 1분~1시간 */
  @IsString()
  @Matches(/^\d+\s*(s|m|h)?$/)
  JWT_ACCESS_TTL = '15m';

  @IsString()
  JWT_ISSUER = 'remove-api';

  @IsString()
  JWT_AUDIENCE = 'remove-web';

  /** 로그인 세션 절대 만료(일). Refresh로 연장되지 않는다 */
  @Transform(intOr(7))
  @IsInt()
  @Min(1)
  @Max(30)
  SESSION_TTL_DAYS = 7;

  /** 미설정 시 production=true, 그 외=false. production에서 false면 시작 실패 */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  AUTH_COOKIE_SECURE?: boolean;

  @IsIn(['lax', 'strict', 'none'])
  AUTH_COOKIE_SAME_SITE: 'lax' | 'strict' | 'none' = 'lax';

  /** 비우면 host-only Cookie (권장) */
  @IsOptional()
  @IsString()
  AUTH_COOKIE_DOMAIN?: string;

  /** 요청 제한 저장소. production에서는 redis만 허용 */
  @IsOptional()
  @IsIn(['redis', 'memory'])
  RATE_LIMIT_STORE?: 'redis' | 'memory';

  /** Redis 장애 시 정책: closed = 인증 요청을 503으로 거부(기본), open = 제한 없이 허용(경고 로그) */
  @IsIn(['closed', 'open'])
  RATE_LIMIT_FAIL_MODE: 'closed' | 'open' = 'closed';

  /** 인증 API IP별 요청 제한 창(초)과 허용 횟수 */
  @Transform(intOr(60))
  @IsInt()
  @Min(1)
  @Max(3600)
  RATE_LIMIT_TTL = 60;

  @Transform(intOr(20))
  @IsInt()
  @Min(1)
  @Max(10000)
  RATE_LIMIT_MAX = 20;

  /** 로그인 실패 제한: (정규화 이메일 + IP) 조합당 창(초) 안의 최대 실패 횟수 */
  @Transform(intOr(5))
  @IsInt()
  @Min(1)
  @Max(1000)
  LOGIN_MAX_FAILURES = 5;

  @Transform(intOr(900))
  @IsInt()
  @Min(10)
  @Max(86400)
  LOGIN_FAILURE_WINDOW = 900;

  /** 신뢰할 리버스 프록시 홉 수(0 = X-Forwarded-For 무시) */
  @Transform(intOr(0))
  @IsInt()
  @Min(0)
  @Max(5)
  TRUST_PROXY = 0;

  /** 공개 회원가입(PATIENT)이 소속될 기관 slug. 비우면 공개 가입 비활성화 */
  @IsOptional()
  @IsString()
  PUBLIC_SIGNUP_ORGANIZATION_SLUG?: string;

  @Transform(intOr(72))
  @IsInt()
  @Min(1)
  @Max(336)
  INVITATION_TTL_HOURS = 72;

  /** 이메일 미연동 개발 환경에서 초대 토큰을 API 응답에 포함(production에서는 true 금지) */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  EXPOSE_DEV_INVITATION_TOKEN?: boolean;

  /**
   * 테스트·E2E 전용 고정 시각(ISO 8601, 예: 2027-01-13T03:00:00Z). 설정하면 서버의 '현재 시각'이 이 값으로 고정된다.
   * 날짜 경계·운동 일정 테스트를 재현 가능하게 하기 위함이며 production에서는 시작을 거부한다(STEP 06).
   */
  @IsOptional()
  @IsISO8601({ strict: true })
  APP_FIXED_NOW?: string;

  // ── 비동기 AI 파이프라인 (STEP 07) — Optional(기본값) ─────────────
  /**
   * NestJS Worker → FastAPI 내부 서비스 인증 Token(Bearer). 최소 32자.
   * production에서는 필수. 사용자 JWT는 AI 서버로 전달하지 않는다. NEXT_PUBLIC_ 변수로 노출 금지.
   */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(32)
  AI_INTERNAL_SERVICE_TOKEN?: string;

  /** 분석 실행 HTTP 호출 타임아웃(ms). FastAPI 내부 타임아웃보다 길게 둔다 */
  @Transform(intOr(35000))
  @IsInt()
  @Min(1000)
  @Max(600000)
  AI_INFERENCE_TIMEOUT_MS = 35000;

  /** BullMQ Queue 이름 */
  @IsString()
  @Matches(/^[a-z0-9-]{3,50}$/)
  AI_QUEUE_NAME = 'remove-analysis';

  /** 작업당 최대 시도 횟수(최초 1회 포함) */
  @Transform(intOr(3))
  @IsInt()
  @Min(1)
  @Max(10)
  AI_JOB_MAX_ATTEMPTS = 3;

  /** 재시도 지수 백오프 기준 지연(ms): base, base*2, base*4 … */
  @Transform(intOr(2000))
  @IsInt()
  @Min(100)
  @Max(600000)
  AI_JOB_BACKOFF_MS = 2000;

  /** Worker 프로세스의 동시 처리 작업 수 */
  @Transform(intOr(2))
  @IsInt()
  @Min(1)
  @Max(32)
  AI_WORKER_CONCURRENCY = 2;

  /** 실행 중 작업의 임대 시간(ms). 갱신이 끊기면 복구 배치가 재시도/실패로 전환한다 */
  @Transform(intOr(120000))
  @IsInt()
  @Min(10000)
  @Max(3600000)
  AI_JOB_LEASE_MS = 120000;

  /** QUEUED 상태로 이 시간 이상 처리되지 않으면 Queue 유실로 보고 다시 발행한다(ms) */
  @Transform(intOr(600000))
  @IsInt()
  @Min(60000)
  @Max(86400000)
  AI_JOB_REQUEUE_AFTER_MS = 600000;

  /** Outbox 발행 폴링 주기(ms) */
  @Transform(intOr(1000))
  @IsInt()
  @Min(100)
  @Max(60000)
  OUTBOX_POLL_INTERVAL_MS = 1000;

  /** 개발·테스트 전용 PIPELINE_CHECK API(POST /dev/ai/pipeline-check). production에서는 true 금지 */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  ENABLE_DEV_PIPELINE_CHECK?: boolean;

  /** Prometheus 지표 HTTP 포트(별도 리스너). 비우면 비활성. 공개 포트로 노출하지 않는다 */
  @IsOptional()
  @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value)))
  @IsInt()
  @Min(1)
  @Max(65535)
  METRICS_PORT?: number;

  /** 지표 리스너 바인드 주소. 컨테이너 내부 네트워크에서만 접근하도록 설정한다 */
  @IsString()
  METRICS_HOST = '127.0.0.1';

  // ── Object Storage (S3 호환: MinIO/RustFS) — STEP 07 ─────────────
  /** 서버 내부에서 접근하는 S3 호환 엔드포인트(예: http://object-storage:9000). 비우면 파일 기능 비활성 */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'] })
  OBJECT_STORAGE_ENDPOINT?: string;

  /** 브라우저가 서명 URL로 업로드할 때 사용하는 엔드포인트(미설정 시 OBJECT_STORAGE_ENDPOINT) */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'] })
  OBJECT_STORAGE_PUBLIC_ENDPOINT?: string;

  @IsString()
  OBJECT_STORAGE_REGION = 'us-east-1';

  /** 비공개 버킷 이름(Public 정책을 설정하지 않는다) */
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
  OBJECT_STORAGE_BUCKET = 'remove-private';

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  OBJECT_STORAGE_ACCESS_KEY?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  OBJECT_STORAGE_SECRET_KEY?: string;

  /** 업로드 서명 URL 유효 시간(초) */
  @Transform(intOr(300))
  @IsInt()
  @Min(30)
  @Max(3600)
  FILE_UPLOAD_URL_TTL_SECONDS = 300;

  /** 분석 입력 파일(ANALYSIS_INPUT) 최대 크기(byte) */
  @Transform(intOr(100 * 1024 * 1024))
  @IsInt()
  @Min(1024)
  @Max(2 * 1024 * 1024 * 1024)
  FILE_MAX_ANALYSIS_INPUT_BYTES = 100 * 1024 * 1024;

  // ── 실시간 Pose 기록 (STEP 08) ─────────────
  /** 좌표 기록(서버 저장) 기능. 동의·권한 검증은 별도로 항상 수행 */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  POSE_RECORDING_ENABLED?: boolean;

  /** 세션 최대 기록 시간(초) */
  @Transform(intOr(600))
  @IsInt()
  @Min(10)
  @Max(3600)
  POSE_MAX_SESSION_SECONDS = 600;

  /** 배치당 최대 프레임 수 */
  @Transform(intOr(60))
  @IsInt()
  @Min(1)
  @Max(600)
  POSE_MAX_BATCH_FRAMES = 60;

  /** 배치 요청 본문 최대 크기(byte) — 이 경로에만 적용(전역 JSON 한도는 유지) */
  @Transform(intOr(1024 * 1024))
  @IsInt()
  @Min(16 * 1024)
  @Max(8 * 1024 * 1024)
  POSE_MAX_BATCH_BYTES = 1024 * 1024;

  /** 사용자(Membership)당 동시 기록 세션 수 */
  @Transform(intOr(2))
  @IsInt()
  @Min(1)
  @Max(10)
  POSE_MAX_ACTIVE_SESSIONS_PER_USER = 2;

  /** 배치가 이 시간(초) 동안 오지 않으면 세션 임대 만료(정리 배치가 FAILED/EXPIRED로 종료) */
  @Transform(intOr(120))
  @IsInt()
  @Min(15)
  @Max(3600)
  POSE_SESSION_IDLE_TIMEOUT_SECONDS = 120;

  /** 서버 모델 Pose 진단 추론(POST /dev/ai/pose-estimation, 개발·테스트 전용). production에서 true 금지 */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  AI_POSE_ENGINE_ENABLED?: boolean;

  // ── 실시간 운동 분석 (STEP 13, Socket.IO) ─────────────
  /** 실시간 분석(Socket 연결·세션 생성) 기능. 동의·권한 검증은 별도로 항상 수행 */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  LIVE_ANALYSIS_ENABLED?: boolean;

  /** 실시간 세션 상태·Ticket·Writer Lease 저장소. production·다중 인스턴스는 redis만 허용(memory는 단일 인스턴스 개발·테스트용) */
  @IsOptional()
  @IsIn(['redis', 'memory'])
  LIVE_STORE?: 'redis' | 'memory';

  /** 일회용 Socket Ticket 유효 시간(초) */
  @Transform(intOr(30))
  @IsInt()
  @Min(5)
  @Max(120)
  LIVE_SOCKET_TICKET_TTL_SECONDS = 30;

  /** 실시간 세션 최대 길이(초) — 지나면 EXPIRED */
  @Transform(intOr(900))
  @IsInt()
  @Min(30)
  @Max(3600)
  LIVE_SESSION_MAX_SECONDS = 900;

  /** Writer Lease 유효 시간(ms) — Batch·Heartbeat마다 연장, 만료되면 다른 연결이 넘겨받을 수 있다 */
  @Transform(intOr(10000))
  @IsInt()
  @Min(2000)
  @Max(60000)
  LIVE_WRITER_LEASE_MS = 10000;

  /** 연결당 초당 최대 Frame Batch 수(초과분은 RATE_LIMIT_EXCEEDED로 거부) */
  @Transform(intOr(20))
  @IsInt()
  @Min(1)
  @Max(100)
  LIVE_MAX_BATCHES_PER_SECOND = 20;

  /** 세션당 처리 대기 Batch 상한(초과 시 오래된 Batch부터 버리고 카운트 — 최신 우선) */
  @Transform(intOr(8))
  @IsInt()
  @Min(1)
  @Max(64)
  LIVE_QUEUE_MAX_BATCHES = 8;

  /** 사용자(Membership)·인스턴스당 동시 Socket 연결 수 */
  @Transform(intOr(4))
  @IsInt()
  @Min(1)
  @Max(20)
  LIVE_MAX_CONNECTIONS_PER_USER = 4;

  // ── 상담 음성 전사 (STEP 14) ─────────────
  /** 상담 음성 업로드 최대 크기(byte). 기본 50 MiB */
  @Transform(intOr(50 * 1024 * 1024))
  @IsInt()
  @Min(1024)
  @Max(200 * 1024 * 1024)
  CONSULTATION_AUDIO_MAX_BYTES = 50 * 1024 * 1024;

  /** 상담 녹음 최대 길이(초). 기본 15분 — FastAPI AI_STT_MAX_DURATION_SECONDS와 맞춘다 */
  @Transform(intOr(900))
  @IsInt()
  @Min(10)
  @Max(3600)
  CONSULTATION_AUDIO_MAX_SECONDS = 900;

  /** 원본 상담 음성 보관 기간(일, 데모 정책 — 법정 보관 기간이 아님). 지나면 정리 배치가 음성을 삭제 */
  @Transform(intOr(30))
  @IsInt()
  @Min(1)
  @Max(3650)
  CONSULTATION_AUDIO_RETENTION_DAYS = 30;

  /** 전사에 사용할 Whisper 모델(작업 생성 시 고정). AI 서버에 설치된 모델이어야 한다 */
  @IsOptional()
  @IsIn(['whisper-tiny', 'whisper-base', 'whisper-small'])
  STT_MODEL_ID?: 'whisper-tiny' | 'whisper-base' | 'whisper-small';

  /** STT 작업 HTTP Timeout 상한(초). 실제 Timeout = min(상한, 60초 + 음성 길이 × 3) */
  @Transform(intOr(900))
  @IsInt()
  @Min(30)
  @Max(3600)
  AI_STT_TIMEOUT_SECONDS = 900;

  /** 음성 전사 전용 BullMQ Worker 동시 실행 수(기존 분석 Queue와 분리) */
  @Transform(intOr(1))
  @IsInt()
  @Min(1)
  @Max(8)
  AI_SPEECH_WORKER_CONCURRENCY = 1;

  /**
   * STEP 15 LLM 치료 일지 초안 생성 사용 여부(기본 false). AI 서버 AI_LLM_ENABLED와 함께 켠다.
   * 외부 LLM API는 사용하지 않는다(로컬 Ollama). 꺼져 있으면 생성 요청은 NOTE_GENERATION_DISABLED.
   */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  NOTE_GENERATION_ENABLED?: boolean;

  /** 치료 일지 초안에 쓸 LLM 모델 ID(작업 생성 시 고정). AI 서버 허용 목록(llm_model_manifest.json)과 같아야 한다 */
  @IsOptional()
  @Matches(/^[a-z0-9][a-z0-9.-]{1,62}[a-z0-9]$/)
  NOTE_LLM_MODEL_ID?: string;

  /** LLM 생성 작업 HTTP Timeout(초). CPU 추론은 수 분~수십 분이 걸릴 수 있다 */
  @Transform(intOr(1800))
  @IsInt()
  @Min(60)
  @Max(7200)
  AI_LLM_TIMEOUT_SECONDS = 1800;

  /** LLM 생성 전용 BullMQ Queue(llm-generation) Worker 동시 실행 수(메모리 보호, 기본 1) */
  @Transform(intOr(1))
  @IsInt()
  @Min(1)
  @Max(4)
  AI_LLM_WORKER_CONCURRENCY = 1;

  // ── Knowledge AI (STEP 16) ─────────────
  /** 지식 검색·근거 기반 답변 사용 여부(기본 false). AI 서버 AI_RAG_ENABLED와 함께 켠다. 외부 임베딩·LLM API는 쓰지 않는다 */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  KNOWLEDGE_ENABLED?: boolean;

  /** 검색 색인을 처음 만드는 기관의 기본 임베딩 모델. 이미 색인이 있는 기관은 재색인·전환 절차로만 바뀐다 */
  @IsIn(['multilingual-e5-small', 'multilingual-e5-base', 'bge-m3'])
  KNOWLEDGE_EMBEDDING_MODEL_ID: 'multilingual-e5-small' | 'multilingual-e5-base' | 'bge-m3' = 'multilingual-e5-small';

  /** 답변 생성 LLM 모델 ID. AI 서버 허용 목록과 같아야 한다 */
  @Matches(/^[a-z0-9][a-z0-9.-]{1,62}[a-z0-9]$/)
  KNOWLEDGE_LLM_MODEL_ID = 'qwen3-4b-instruct-q4km';

  /** 벡터 검색 방식. exact는 허용된 문서를 모두 비교하고, hnsw는 근사 색인을 쓴다 */
  @IsIn(['exact', 'hnsw'])
  KNOWLEDGE_VECTOR_SEARCH: 'exact' | 'hnsw' = 'exact';

  /** 사용자(Membership)별 분당 검색·질문 요청 수 */
  @Transform(intOr(20))
  @IsInt()
  @Min(1)
  @Max(1000)
  KNOWLEDGE_REQUESTS_PER_MINUTE = 20;

  /** 기관별 진행 중 문서 처리·답변 생성 작업 수 상한(각각 적용) */
  @Transform(intOr(4))
  @IsInt()
  @Min(1)
  @Max(100)
  KNOWLEDGE_ORG_MAX_ACTIVE_JOBS = 4;

  /** 질문·답변 본문 보관 시간. 지나면 정리 배치가 본문과 인용을 지운다 */
  @Transform(intOr(24))
  @IsInt()
  @Min(1)
  @Max(720)
  KNOWLEDGE_QUESTION_RETENTION_HOURS = 24;

  /** 검색 요청에서 AI 서버 호출 한 번의 최대 대기(ms). 모델을 처음 올릴 때 오래 걸린다 */
  @Transform(intOr(60000))
  @IsInt()
  @Min(1000)
  @Max(300000)
  KNOWLEDGE_SEARCH_TIMEOUT_MS = 60000;

  /** 문서 처리·임베딩 배치 호출 한 번의 최대 대기(ms) */
  @Transform(intOr(240000))
  @IsInt()
  @Min(10000)
  @Max(1800000)
  KNOWLEDGE_PROCESS_TIMEOUT_MS = 240000;

  /** 문서 처리 Queue(knowledge) Worker 동시 실행 수(메모리 보호, 기본 1) */
  @Transform(intOr(1))
  @IsInt()
  @Min(1)
  @Max(4)
  KNOWLEDGE_WORKER_CONCURRENCY = 1;

  /** 검색 분석 정보(순위·점수·시간) 응답 포함. 개발·평가 환경 전용, production에서 true 금지 */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  KNOWLEDGE_DEBUG_ENABLED?: boolean;

  // ── 리포트 PDF (STEP 19) ─────────────
  /** PDF를 만들 브라우저. 이름(msedge, chrome, chromium) 또는 실행 파일 경로. 기본: Windows는 msedge, 그 밖에는 chrome */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  REPORT_BROWSER?: string;

  /** PDF 전용 Queue 동시 실행 수(최대 2) */
  @Transform(intOr(1))
  @IsInt()
  @Min(1)
  @Max(2)
  REPORT_MAX_CONCURRENCY = 1;

  /** 문서 하나를 PDF로 만드는 최대 시간(초) */
  @Transform(intOr(60))
  @IsInt()
  @Min(5)
  @Max(600)
  REPORT_RENDER_TIMEOUT_SECONDS = 60;

  @Transform(intOr(80))
  @IsInt()
  @Min(1)
  @Max(500)
  REPORT_MAX_PAGES = 80;

  @Transform(intOr(20_971_520))
  @IsInt()
  @Min(100_000)
  @Max(104_857_600)
  REPORT_MAX_FILE_BYTES = 20_971_520;

  // ── AI Copilot (STEP 17) ─────────────
  /** LangGraph Copilot 사용 여부(기본 false). AI 서버 AI_AGENT_ENABLED와 함께 켠다 */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  AGENT_ENABLED?: boolean;

  /** AI 서버가 기록 조회 Gateway를 부를 때 쓰는 Token. AI_INTERNAL_SERVICE_TOKEN(반대 방향)과 달라야 한다 */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(32)
  AGENT_GATEWAY_TOKEN?: string;

  /** 한 번의 실행 시도에서 AI 서버 응답을 기다리는 최대 시간(초). AI_AGENT_TIMEOUT_SECONDS보다 길게 둔다 */
  @Transform(intOr(960))
  @IsInt()
  @Min(60)
  @Max(7200)
  AGENT_TIMEOUT_SECONDS = 960;

  /** Copilot 전용 Queue(agent-workflow) Worker 동시 실행 수. LLM 호출은 AI 서버에서 따로 한 번에 하나만 돈다 */
  @Transform(intOr(2))
  @IsInt()
  @Min(1)
  @Max(4)
  AGENT_WORKER_CONCURRENCY = 2;

  /** 치료사 한 명의 분당 실행 요청 수 */
  @Transform(intOr(10))
  @IsInt()
  @Min(1)
  @Max(1000)
  AGENT_REQUESTS_PER_MINUTE = 10;

  /** 치료사 한 명이 동시에 진행할 수 있는 실행 수(검토 대기 제외) */
  @Transform(intOr(3))
  @IsInt()
  @Min(1)
  @Max(50)
  AGENT_MAX_ACTIVE_RUNS = 3;

  /** 초안 검토 대기 시간. 지나면 만료되고 다시 요청해야 한다 */
  @Transform(intOr(24))
  @IsInt()
  @Min(1)
  @Max(168)
  AGENT_REVIEW_TTL_HOURS = 24;

  /** 마지막 사용 후 대화·초안·근거·Checkpoint 보관 일수 */
  @Transform(intOr(7))
  @IsInt()
  @Min(1)
  @Max(90)
  AGENT_THREAD_RETENTION_DAYS = 7;

  /** 인스턴스 식별자(로그·지표용, 비밀 아님). 미설정 시 hostname+pid */
  @IsOptional()
  @IsString()
  LIVE_INSTANCE_ID?: string;

  // ── Required ─────────────────────────────
  /** Access Token 서명 키(HS256). 최소 32자, 무작위 값 */
  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET!: string;

  /** CSRF 토큰 HMAC 키. 최소 32자, JWT_ACCESS_SECRET과 달라야 함 */
  @IsString()
  @MinLength(32)
  CSRF_SECRET!: string;

  /** CORS 허용 Origin. 쉼표로 여러 개 지정 가능. 와일드카드(*) 금지 */
  @IsString()
  FRONTEND_URL!: string;

  @IsUrl({ require_tld: false, protocols: ['http', 'https'] })
  AI_SERVER_URL!: string;

  @IsString()
  DATABASE_URL!: string;

  @IsString()
  REDIS_URL!: string;
}

const REQUIRED_KEYS = ['FRONTEND_URL', 'AI_SERVER_URL', 'DATABASE_URL', 'REDIS_URL', 'JWT_ACCESS_SECRET', 'CSRF_SECRET'] as const;

export function validateEnv(raw: Record<string, unknown>): EnvironmentVariables {
  const missing = REQUIRED_KEYS.filter((key) => raw[key] === undefined || raw[key] === '');
  if (missing.length > 0) {
    throw new Error(
      `필수 환경변수가 설정되지 않았습니다: ${missing.join(', ')}. ` +
        'apps/backend/.env.example 을 참고해 apps/backend/.env 를 작성하거나 실행 환경에 주입하세요.',
    );
  }

  const config = plainToInstance(EnvironmentVariables, raw, { enableImplicitConversion: false });
  const errors = validateSync(config, { skipMissingProperties: false, whitelist: false });
  if (errors.length > 0) {
    // 값 자체는 출력하지 않고 변수 이름과 규칙만 출력한다(비밀 값 노출 방지).
    const details = errors.map((e) => `${e.property}(${Object.keys(e.constraints ?? {}).join('|')})`).join(', ');
    throw new Error(`환경변수 형식이 올바르지 않습니다: ${details}`);
  }

  if (config.FRONTEND_URL.split(',').some((origin) => origin.trim() === '*')) {
    throw new Error('FRONTEND_URL에 와일드카드(*)를 사용할 수 없습니다. 허용할 Origin을 명시하세요.');
  }

  if (config.SWAGGER_ENABLED === undefined) {
    config.SWAGGER_ENABLED = config.NODE_ENV !== 'production';
  }

  // ── 인증 설정 교차 검증 (운영에서 불완전한 설정으로 시작하지 않는다) ──
  const prod = config.NODE_ENV === 'production';
  const accessTtl = parseDurationSeconds(config.JWT_ACCESS_TTL);
  if (!(accessTtl >= 60 && accessTtl <= 3600)) throw new Error('JWT_ACCESS_TTL은 1분~1시간 범위여야 합니다.');
  if (config.JWT_ACCESS_SECRET === config.CSRF_SECRET) throw new Error('JWT_ACCESS_SECRET과 CSRF_SECRET은 서로 다른 값이어야 합니다.');
  if (/change[_-]?me|replace|example|secret123/i.test(config.JWT_ACCESS_SECRET + config.CSRF_SECRET)) {
    throw new Error('JWT_ACCESS_SECRET/CSRF_SECRET에 예시 값을 사용할 수 없습니다. 무작위 값을 생성하세요.');
  }
  config.AUTH_COOKIE_SECURE ??= prod;
  config.RATE_LIMIT_STORE ??= prod ? 'redis' : 'memory';
  config.EXPOSE_DEV_INVITATION_TOKEN ??= false;
  if (prod && !config.AUTH_COOKIE_SECURE) throw new Error('production에서는 AUTH_COOKIE_SECURE=false를 사용할 수 없습니다.');
  if (config.AUTH_COOKIE_SAME_SITE === 'none' && !config.AUTH_COOKIE_SECURE) throw new Error('AUTH_COOKIE_SAME_SITE=none에는 AUTH_COOKIE_SECURE=true가 필요합니다.');
  if (prod && config.RATE_LIMIT_STORE !== 'redis') throw new Error('production에서는 RATE_LIMIT_STORE=redis만 허용됩니다(인스턴스 간 공유 제한).');
  if (prod && config.APP_FIXED_NOW) throw new Error('production에서는 APP_FIXED_NOW(고정 시각)를 사용할 수 없습니다.');
  if (prod && config.EXPOSE_DEV_INVITATION_TOKEN) throw new Error('production에서는 EXPOSE_DEV_INVITATION_TOKEN=true를 사용할 수 없습니다.');

  // ── STEP 07 비동기 AI 파이프라인 ──
  config.ENABLE_DEV_PIPELINE_CHECK ??= false;
  if (prod && config.ENABLE_DEV_PIPELINE_CHECK) throw new Error('production에서는 ENABLE_DEV_PIPELINE_CHECK=true를 사용할 수 없습니다.');
  if (prod && !config.AI_INTERNAL_SERVICE_TOKEN) throw new Error('production에서는 AI_INTERNAL_SERVICE_TOKEN이 필요합니다.');
  if (config.AI_INTERNAL_SERVICE_TOKEN && [config.JWT_ACCESS_SECRET, config.CSRF_SECRET].includes(config.AI_INTERNAL_SERVICE_TOKEN)) {
    throw new Error('AI_INTERNAL_SERVICE_TOKEN은 JWT_ACCESS_SECRET·CSRF_SECRET과 다른 값이어야 합니다.');
  }
  if (config.AI_INTERNAL_SERVICE_TOKEN && /change[_-]?me|replace|example/i.test(config.AI_INTERNAL_SERVICE_TOKEN)) {
    throw new Error('AI_INTERNAL_SERVICE_TOKEN에 예시 값을 사용할 수 없습니다. 무작위 값을 생성하세요.');
  }
  config.POSE_RECORDING_ENABLED ??= true;
  config.LIVE_ANALYSIS_ENABLED ??= true;
  config.LIVE_STORE ??= prod ? 'redis' : 'memory';
  if (prod && config.LIVE_STORE !== 'redis') throw new Error('production에서는 LIVE_STORE=redis만 허용됩니다(다중 인스턴스 세션 상태·Ticket 공유).');
  config.AI_POSE_ENGINE_ENABLED ??= false;
  if (prod && config.KNOWLEDGE_DEBUG_ENABLED) throw new Error('production에서는 KNOWLEDGE_DEBUG_ENABLED=true를 사용할 수 없습니다(검색 점수·순위 노출).');
  if (prod && config.AI_POSE_ENGINE_ENABLED) throw new Error('production에서는 AI_POSE_ENGINE_ENABLED=true를 사용할 수 없습니다(개발·테스트 전용 진단 추론).');
  if (config.AGENT_ENABLED && !config.AGENT_GATEWAY_TOKEN) throw new Error('AGENT_ENABLED=true에는 AGENT_GATEWAY_TOKEN이 필요합니다.');
  if (config.AGENT_GATEWAY_TOKEN) {
    if ([config.JWT_ACCESS_SECRET, config.CSRF_SECRET, config.AI_INTERNAL_SERVICE_TOKEN].includes(config.AGENT_GATEWAY_TOKEN)) {
      throw new Error('AGENT_GATEWAY_TOKEN은 JWT_ACCESS_SECRET·CSRF_SECRET·AI_INTERNAL_SERVICE_TOKEN과 다른 값이어야 합니다.');
    }
    if (/change[_-]?me|replace|example/i.test(config.AGENT_GATEWAY_TOKEN)) throw new Error('AGENT_GATEWAY_TOKEN에 예시 값을 사용할 수 없습니다. 무작위 값을 생성하세요.');
  }
  const storageKeys = [config.OBJECT_STORAGE_ENDPOINT, config.OBJECT_STORAGE_ACCESS_KEY, config.OBJECT_STORAGE_SECRET_KEY];
  if (storageKeys.some(Boolean) && !storageKeys.every(Boolean)) {
    throw new Error('OBJECT_STORAGE_ENDPOINT/ACCESS_KEY/SECRET_KEY는 함께 설정해야 합니다.');
  }
  return config;
}
