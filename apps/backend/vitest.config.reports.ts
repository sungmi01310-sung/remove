import { defineConfig } from 'vitest/config';

/**
 * STEP 19 리포트 통합 테스트(실제 PostgreSQL + 전체 Nest 앱 + 실제 Chromium 계열 브라우저로 만든 PDF) — `yarn test:reports`
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/reports/**/*.reports-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
