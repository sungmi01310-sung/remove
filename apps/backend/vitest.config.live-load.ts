import { defineConfig } from 'vitest/config';

/**
 * STEP 13 부하·메모리 측정 — `yarn test:live-load` (자동화 클라이언트, 실제 사용자 아님).
 * 결과 JSON은 docs/assets/step13/load/에 저장된다. 단계: LIVE_LOAD_LEVELS(기본 1,5,10,25,50,100), 단계당 LIVE_LOAD_DURATION_MS.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/live/load/**/*.live-load.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 1_800_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
    pool: 'forks',
    execArgv: ['--expose-gc'],
  },
});
