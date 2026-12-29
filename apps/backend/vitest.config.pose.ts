import { defineConfig } from 'vitest/config';

/**
 * STEP 08 Pose 좌표 기록 API 통합 테스트 (실제 PostgreSQL 테스트 DB + 전체 Nest 앱) — `yarn test:pose`
 * - Object Storage는 메모리 테스트 더블(MemoryStorage)로 대체한다. 실제 S3 호환 저장소(RustFS) 경로는
 *   CI의 pipeline-spec(`yarn test:pipeline`)에서 검증한다.
 * - MediaPipe 모델을 실행하지 않는다(좌표는 테스트가 만든 합성 배치). 모델 통합 검증과 구분한다.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/pose/**/*.pose-spec.ts'],
    globalSetup: ['test/database/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { NODE_ENV: 'test' },
  },
});
