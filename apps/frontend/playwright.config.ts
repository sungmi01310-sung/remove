import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { E2E_API_PORT, E2E_FIXED_NOW, E2E_WEB_PORT, e2eDatabaseUrl } from "./e2e/env";
import { BLANK_CAMERA_FILE, POSE_CAMERA_FILE } from "./e2e/pose-camera-fixture";

/**
 * E2E (Playwright)
 * - 시연 모드 시나리오(desktop·mobile): 프론트엔드만 필요
 * - 실제 인증·재활 시나리오(auth·rehab): NestJS(4100, 테스트 DB remove_test, 고정 시각) + Next.js(3100)
 *
 * 준비: 1) yarn workspace @remove/backend build
 *       2) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 yarn workspace @remove/frontend build
 * 실행: PLAYWRIGHT_CHANNEL=msedge yarn workspace @remove/frontend test:e2e   (Windows: 설치된 Edge 사용)
 *
 * STEP 08 실시간 Pose(pose·pose-nopose 프로젝트): yarn setup:pose-models(모델·WASM·공식 테스트 이미지) 후 프론트엔드 빌드.
 *   브라우저 가짜 카메라(--use-file-for-fake-video-capture)에 공식 테스트 이미지(MJPEG)를 넣고 실제 MediaPipe 모델로 추론한다.
 *   좌표 저장(기록) 시나리오는 S3 호환 저장소가 필요하다: E2E_STORAGE_ENDPOINT/ACCESS_KEY/SECRET_KEY(/BUCKET).
 */
const fakeCamera = (file: string) => ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${file}`];
const storageEnv: Record<string, string> = process.env.E2E_STORAGE_ENDPOINT
  ? {
      OBJECT_STORAGE_ENDPOINT: process.env.E2E_STORAGE_ENDPOINT,
      OBJECT_STORAGE_ACCESS_KEY: process.env.E2E_STORAGE_ACCESS_KEY ?? "",
      OBJECT_STORAGE_SECRET_KEY: process.env.E2E_STORAGE_SECRET_KEY ?? "",
      OBJECT_STORAGE_BUCKET: process.env.E2E_STORAGE_BUCKET ?? "remove-test",
    }
  : {};
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;
const WEB = `http://localhost:${E2E_WEB_PORT}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: WEB, trace: "retain-on-failure", locale: "ko-KR", timezoneId: "Asia/Seoul" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel }, testIgnore: /(mobile|auth|rehab|ai-pipeline|pose|pose-nopose|live|consultation|therapy-note|knowledge|copilot|analytics|reports)\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true, channel }, testMatch: /mobile\.spec\.ts/ },
    { name: "auth", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel }, testMatch: /(auth|rehab|ai-pipeline)\.spec\.ts/ },
    // STEP 18: 기록 통계(API와 DB만 필요)
    { name: "analytics", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel }, testMatch: /analytics\.spec\.ts$/ },
    // STEP 19: 리포트 전체 경로(API → BullMQ → Worker의 Chromium → 저장소 → 내려받기). Worker와 저장소가 필요하다
    { name: "reports", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel }, testMatch: /reports\.spec\.ts$/, timeout: 120_000 },
    // STEP 08: 실제 MediaPipe 모델 + 가짜 카메라(공식 테스트 이미지 / 사람 없는 화면)
    { name: "pose", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel, launchOptions: { args: fakeCamera(POSE_CAMERA_FILE) } }, testMatch: /(^|[\\/])pose\.spec\.ts$/, timeout: 180_000 },
    // STEP 13: 실시간 분석(실제 모델 + 가짜 카메라 → WebSocket → 서버 잠정 분석 → 치료사 모니터 → 확정 분석)
    { name: "live", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel, launchOptions: { args: fakeCamera(POSE_CAMERA_FILE) } }, testMatch: /(^|[\\/])live\.spec\.ts$/, timeout: 300_000 },
    // STEP 14: 상담 녹음(가짜 마이크에 생성 음성 WAV 공급) → 업로드 → Whisper 전사 → 검토
    { name: "consultation", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel, permissions: ["microphone"], launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.resolve(__dirname, "e2e", "assets", "consultation-ko-tts.wav")}`, "--autoplay-policy=no-user-gesture-required"] } }, testMatch: /consultation\.spec\.ts$/, timeout: 300_000 },
    // STEP 15: 실제 로컬 LLM(Ollama) 일지 초안 — E2E_REAL_LLM=1 일 때만 실행(CI에는 LLM 모델이 없음)
    { name: "therapy-note", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel, permissions: ["microphone"], launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.resolve(__dirname, "e2e", "assets", "consultation-ko-tts.wav")}`, "--autoplay-policy=no-user-gesture-required"] } }, testMatch: /therapy-note\.spec\.ts$/, timeout: 900_000 },
    // STEP 16: 지식 문서 등록 → 실제 임베딩·pgvector 검색 → 답변(CI는 Mock LLM, 16g는 E2E_REAL_LLM=1일 때 실제 LLM)
    { name: "knowledge", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel }, testMatch: /knowledge\.spec\.ts$/, timeout: 180_000 },
    // STEP 17: Copilot 전체 경로(API → BullMQ → LangGraph → Tool Gateway → 검토). CI는 Mock LLM, 17h는 E2E_REAL_LLM=1일 때 실제 LLM
    { name: "copilot", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel }, testMatch: /copilot\.spec\.ts$/, timeout: 180_000 },
    { name: "pose-nopose", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel, launchOptions: { args: fakeCamera(BLANK_CAMERA_FILE) } }, testMatch: /pose-nopose\.spec\.ts/, timeout: 180_000 },
  ],
  webServer: [
    {
      command: "node dist/main.js",
      cwd: path.resolve(__dirname, "..", "backend"),
      url: `http://127.0.0.1:${E2E_API_PORT}/api/v1/health/live`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: "test",
        PORT: String(E2E_API_PORT),
        DATABASE_URL: e2eDatabaseUrl(),
        FRONTEND_URL: WEB,
        AI_SERVER_URL: "http://127.0.0.1:8000",
        REDIS_URL: "redis://127.0.0.1:6379",
        JWT_ACCESS_SECRET: "e2e-only-jwt-access-signing-key-0123456789abcd",
        CSRF_SECRET: "e2e-only-csrf-hmac-signing-key-0123456789abcdef",
        RATE_LIMIT_STORE: "memory",
        RATE_LIMIT_MAX: "1000",
        LOGIN_MAX_FAILURES: "100",
        PUBLIC_SIGNUP_ORGANIZATION_SLUG: "demo-personal",
        EXPOSE_DEV_INVITATION_TOKEN: "true",
        AUTH_COOKIE_SECURE: "false",
        LOG_LEVEL: "warn",
        APP_FIXED_NOW: E2E_FIXED_NOW,
        // STEP 07: 개발용 파이프라인 점검 API(작업 생성·조회·취소는 DB만으로 동작). E2E 전용 일회용 Token
        ENABLE_DEV_PIPELINE_CHECK: "true",
        AI_INTERNAL_SERVICE_TOKEN: process.env.E2E_AI_INTERNAL_TOKEN ?? "e2e-only-internal-service-token-0123456789abcdef",
        ...(process.env.E2E_AI_SERVER_URL ? { AI_SERVER_URL: process.env.E2E_AI_SERVER_URL } : {}),
        ...(process.env.E2E_REDIS_URL ? { REDIS_URL: process.env.E2E_REDIS_URL } : {}),
        // STEP 14: CI에 설치한 STT 모델(작업 생성 시 고정)
        STT_MODEL_ID: process.env.E2E_STT_MODEL_ID ?? "whisper-tiny",
        // STEP 16: AI 서버(AI_RAG_ENABLED=true)와 Worker가 준비된 환경에서만 켠다
        KNOWLEDGE_ENABLED: process.env.E2E_KNOWLEDGE === "1" ? "true" : "false",
        KNOWLEDGE_DEBUG_ENABLED: process.env.E2E_KNOWLEDGE === "1" ? "true" : "false",
        KNOWLEDGE_REQUESTS_PER_MINUTE: "200",
        ...(process.env.E2E_KNOWLEDGE_LLM_MODEL_ID ? { KNOWLEDGE_LLM_MODEL_ID: process.env.E2E_KNOWLEDGE_LLM_MODEL_ID } : {}),
        // STEP 17: AI 서버(AI_AGENT_ENABLED=true)와 Worker가 준비된 환경에서만 켠다
        ...(process.env.E2E_COPILOT === "1" ? { AGENT_ENABLED: "true", AGENT_GATEWAY_TOKEN: process.env.E2E_AGENT_GATEWAY_TOKEN ?? "", AGENT_REQUESTS_PER_MINUTE: "200" } : {}),
        ...storageEnv,
      },
    },
    { command: `next start --port ${E2E_WEB_PORT}`, url: WEB, reuseExistingServer: true, timeout: 60_000 },
  ],
});
