import { defineConfig, devices } from "@playwright/test";

/**
 * E2E (Playwright). 프로덕션 빌드를 next start로 띄워 검사한다.
 * - 로컬(Windows): 설치된 Microsoft Edge 사용 → PLAYWRIGHT_CHANNEL=msedge (브라우저 다운로드 불필요)
 * - 기타 환경: `npx playwright install chromium` 후 채널 없이 실행
 * 실행 전 `yarn build`가 필요하다.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", locale: "ko-KR", timezoneId: "Asia/Seoul" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel }, testIgnore: /mobile\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true, channel }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: `next start --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
