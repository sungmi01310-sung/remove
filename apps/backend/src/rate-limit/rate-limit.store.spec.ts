import { MemoryRateLimitStore, RedisRateLimitStore, type RateLimitStore } from './rate-limit.store.js';

function contract(name: string, make: () => RateLimitStore, enabled = true) {
  (enabled ? describe : describe.skip)(name, () => {
    let store: RateLimitStore;
    const key = () => `spec:${Math.random().toString(36).slice(2)}`;
    beforeAll(() => {
      store = make();
    });
    afterAll(() => store.close());

    it('increment는 창 안에서 누적되고 남은 시간을 돌려준다', async () => {
      const k = key();
      expect((await store.increment(k, 5000)).count).toBe(1);
      const s = await store.increment(k, 5000);
      expect(s.count).toBe(2);
      expect(s.ttlMs).toBeGreaterThan(0);
      expect(s.ttlMs).toBeLessThanOrEqual(5000);
      expect((await store.get(k)).count).toBe(2);
    });

    it('창이 지나면 초기화', async () => {
      const k = key();
      await store.increment(k, 100);
      await new Promise((r) => setTimeout(r, 250));
      expect((await store.get(k)).count).toBe(0);
    });

    it('reset', async () => {
      const k = key();
      await store.increment(k, 5000);
      await store.reset(k);
      expect((await store.get(k)).count).toBe(0);
    });
  });
}

contract('MemoryRateLimitStore', () => new MemoryRateLimitStore());
/** Redis 공유 저장소: REDIS_TEST_URL이 있을 때만 실행(CI는 Redis 서비스 제공, 이 개발 PC에는 Redis 없음) */
contract('RedisRateLimitStore (실제 Redis)', () => new RedisRateLimitStore(process.env.REDIS_TEST_URL!), Boolean(process.env.REDIS_TEST_URL));

describe('RedisRateLimitStore 연결 실패', () => {
  it('Redis에 연결할 수 없으면 예외를 던진다(정책은 RateLimitService가 결정)', async () => {
    const store = new RedisRateLimitStore('redis://127.0.0.1:1');
    await expect(store.increment('x', 1000)).rejects.toThrow();
    await store.close();
  });
});
