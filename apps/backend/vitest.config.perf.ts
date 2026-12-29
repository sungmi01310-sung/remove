import { defineConfig } from 'vitest/config';

/** STEP 06 합성 데이터 성능 측정(테스트 DB 전용, 수동 실행) — `yarn test:perf`. 결과: test-results/rehab-perf.json */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/perf/**/*.perf-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 900_000,
    hookTimeout: 600_000,
    env: { NODE_ENV: 'test' },
  },
});
