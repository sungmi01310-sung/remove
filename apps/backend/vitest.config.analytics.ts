import { defineConfig } from 'vitest/config';

/**
 * STEP 18 기록 통계 통합 테스트(실제 PostgreSQL + pgvector + 전체 Nest 앱) — `yarn test:analytics`
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/analytics/**/*.analytics-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
