import { defineConfig } from 'vitest/config';

/**
 * 인증·권한 통합 테스트 (실제 PostgreSQL 테스트 DB + 전체 Nest 앱) — `yarn test:auth`
 * - TEST_DATABASE_URL 이름은 `_test`로 끝나야 한다(test/database/test-db.ts 안전 장치 재사용).
 * - globalSetup: migrate deploy(비파괴) 후 데이터 비우기. 파일마다 고유 이메일·기관을 만들어 서로 간섭하지 않는다.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/auth/**/*.auth-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
