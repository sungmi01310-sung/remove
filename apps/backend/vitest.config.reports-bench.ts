import { defineConfig } from 'vitest/config';

/**
 * STEP 19 샘플 PDF 생성·성능 측정(실제 PostgreSQL + 전체 Nest 앱 + 실제 Chromium 계열 브라우저로 만든 PDF) — `yarn report:samples`, `yarn report:bench`
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/reports/**/*.reports-bench.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 600_000,
    hookTimeout: 600_000,
    env: { NODE_ENV: 'test' },
  },
});
