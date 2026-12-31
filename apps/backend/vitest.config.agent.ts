import { defineConfig } from 'vitest/config';

/**
 * STEP 17 AI Copilot 통합 테스트(실제 PostgreSQL + pgvector + 전체 Nest 앱) — `yarn test:agent`
 * - Object Storage와 AI 서버 자리만 테스트 더블이다. AI 서버 대역은 정해 둔 순서로 실제 Gateway HTTP API를 부른다(LLM·LangGraph 아님).
 * - 실제 LangGraph·PostgreSQL Checkpoint·LLM 연결은 AI 서버 테스트, evaluation/agent, Playwright(copilot)에서 확인한다.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/agent/**/*.agent-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
