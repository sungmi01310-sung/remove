import base from "./playwright.config";
import { defineConfig } from "@playwright/test";

/**
 * 포트폴리오 화면 캡처(수동 실행): E2E와 같은 독립 환경(테스트 DB remove_test · 고정 시각 · 합성 Seed)을 사용한다.
 * 개발 DB를 변경하지 않는다. 실행: PLAYWRIGHT_CHANNEL=msedge npx playwright test --config playwright.screenshots.config.ts
 */
const channel = process.env.PLAYWRIGHT_CHANNEL || undefined;
export default defineConfig({
  ...base,
  testDir: "./e2e-shots",
  projects: [{ name: "shots", use: { viewport: { width: 1440, height: 900 }, channel, locale: "ko-KR", timezoneId: "Asia/Seoul" } }],
  webServer: (base.webServer as Array<{ env?: Record<string, string> }>).map((w, i) => (i === 0 ? { ...w, env: { ...w.env, SWAGGER_ENABLED: "true" } } : w)) as typeof base.webServer,
});
