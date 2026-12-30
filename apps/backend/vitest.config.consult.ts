import { defineConfig } from 'vitest/config';

/**
 * STEP 14 상담 녹음·전사 API 통합 테스트(실제 PostgreSQL 테스트 DB + 전체 Nest 앱) — `yarn test:consultation`
 * - Object Storage는 메모리 테스트 더블(사전 서명 PUT을 흉내). 실제 RustFS·FastAPI·Whisper 경로는 CI 파이프라인 E2E·Playwright에서 검증
 * - Worker의 AI 호출은 스텁이며, 스텁 응답은 실제 whisper-tiny 출력(계약 Fixture)의 식별자만 요청에 맞춘 것이다
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/consultation/**/*.consult-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
