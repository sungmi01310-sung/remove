import { defineConfig } from 'vitest/config';

/**
 * STEP 16 Knowledge AI 통합 테스트(실제 PostgreSQL + pgvector + 전체 Nest 앱) — `yarn test:knowledge`
 * - Object Storage와 AI 서버 호출만 테스트 더블이다. 벡터는 단어 해시로 만든 결정적 값이며 실제 모델 출력이 아니다.
 * - 실제 임베딩·재정렬·LLM은 AI 서버 테스트와 evaluation/knowledge, Playwright(knowledge)에서 확인한다.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/knowledge/**/*.knowledge-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
