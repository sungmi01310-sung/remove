import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { E2E_API_PORT, E2E_FIXED_NOW, E2E_WEB_PORT, e2eDatabaseUrl } from "./e2e/env";

/**
 * E2E (Playwright)
 * - 시연 모드 시나리오(desktop·mobile): 프론트엔드만 필요
 * - 실제 인증·재활 시나리오(auth·rehab): NestJS(4100, 테스트 DB remove_test, 고정 시각) + Next.js(3100)
 *
 * 준비: 1) yarn workspace @remove/backend build
 *       2) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 yarn workspace @remove/frontend build
 * 실행: PLAYWRIGHT_CHANNEL=msedge yarn workspace @remove/frontend test:e2e   (Windows: 설치된 Edge 사용)
 */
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
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel }, testIgnore: /(mobile|auth|rehab|ai-pipeline)\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true, channel }, testMatch: /mobile\.spec\.ts/ },
    { name: "auth", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel }, testMatch: /(auth|rehab|ai-pipeline)\.spec\.ts/ },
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
      },
    },
    { command: `next start --port ${E2E_WEB_PORT}`, url: WEB, reuseExistingServer: true, timeout: 60_000 },
  ],
});
