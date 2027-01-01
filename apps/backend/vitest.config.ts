import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    // 테스트는 실제 .env 파일 대신 각 테스트가 주입한 환경변수를 사용한다.
    // 설정 모듈은 import할 때 로컬 .env를 읽으므로 그 전에 값을 정해 둔다.
    env: { NODE_ENV: 'test', FRONTEND_URL: 'http://localhost:3000' },
  },
});
