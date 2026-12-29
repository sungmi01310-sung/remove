import { defineConfig } from 'vitest/config';

/**
 * STEP 07 비동기 AI 파이프라인 테스트
 * - `yarn test:pipeline-db`: 실제 PostgreSQL 테스트 DB (API 작업 생성·Outbox·Worker 정합성·DB 제약). Redis·FastAPI 불필요
 * - `yarn test:pipeline`   : 실제 PostgreSQL + Redis(BullMQ) + FastAPI + S3 호환 저장소 E2E (vitest.config.pipeline-e2e.ts)
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/pipeline/**/*.pipeline-db-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
