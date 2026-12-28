import { defineConfig } from 'vitest/config';

/**
 * DB 통합 테스트 (실제 PostgreSQL 필요) — `yarn test:database`
 * - TEST_DATABASE_URL 의 DB 이름은 반드시 `_test` 로 끝나야 한다(개발 DB 보호).
 * - globalSetup 이 migrate deploy 후 모든 테이블을 비운다.
 * - 파일 간 데이터 간섭을 막기 위해 순차 실행한다.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/database/**/*.db-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
