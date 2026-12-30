import { defineConfig } from 'vitest/config';

/**
 * STEP 13 실시간 분석 Socket.IO 통합 테스트 — `yarn test:live`
 * - 실제 Nest 앱을 임의 포트에서 listen하고 실제 socket.io-client(WebSocket)로 연결한다(Echo 서버·Mock Socket 아님)
 * - 실제 PostgreSQL 테스트 DB. 세션 저장소는 LIVE_STORE(기본 memory — 이 개발 PC에는 Redis 없음).
 *   CI는 LIVE_STORE=redis + 실제 Redis로 같은 테스트와 다중 인스턴스 테스트(02-multi-instance)를 실행한다
 * - 좌표는 합성 동작(테스트 생성기)이다. 실제 사람 동작 정확도 검증이 아니다
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/live/**/*.live-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
