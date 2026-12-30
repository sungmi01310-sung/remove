import { NestFactory } from '@nestjs/core';
import { setTestEnv } from './helpers.js';

setTestEnv({ OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9', OBJECT_STORAGE_ACCESS_KEY: 'test-only-key', OBJECT_STORAGE_SECRET_KEY: 'test-only-secret-0123456789' });

/**
 * 회귀(STEP 10 실제 인프라에서 발견): Worker의 AnalysisProcessor 생성자 인자 `StorageService | null`은 데코레이터 메타데이터가 Object로
 * 기록되어 Nest DI가 null을 주입했고, 운동 분석 시계열 저장이 항상 EXERCISE_STORAGE_UNAVAILABLE로 실패했다.
 * 실제 WorkerModule을 구성해 저장소가 주입되는지 확인한다(단위 테스트는 저장소를 직접 넘겨 이 문제를 놓쳤다).
 */
describe('Worker DI', () => {
  it('WorkerModule의 AnalysisProcessor에 StorageService가 주입된다', async () => {
    const { WorkerModule } = await import('../../src/worker/worker.module.js');
    const { AnalysisProcessor } = await import('../../src/worker/analysis.processor.js');
    const ctx = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    try {
      const p = ctx.get(AnalysisProcessor) as unknown as { storage: { configured: boolean } | null };
      expect(p.storage).not.toBeNull();
      expect(p.storage?.configured).toBe(true);
    } finally {
      await ctx.close();
    }
  });
});
