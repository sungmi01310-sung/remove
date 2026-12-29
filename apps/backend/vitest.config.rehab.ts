import { defineConfig } from 'vitest/config';

/**
 * STEP 06 환자 관리·재활 통합 테스트 (실제 PostgreSQL 테스트 DB + 전체 Nest 앱) — `yarn test:rehab`
 * - TEST_DATABASE_URL 이름은 `_test`로 끝나야 한다(test/database/test-db.ts 안전 장치).
 * - 서버 시각은 APP_FIXED_NOW(2027-01-13 12:00 KST)로 고정한다.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/rehab/**/*.rehab-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
