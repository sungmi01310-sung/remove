import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';

export interface CounterState {
  count: number;
  /** 남은 창 시간(ms) */
  ttlMs: number;
}

/** 요청 제한 카운터 저장소. 고정 창(fixed window) 방식. */
export interface RateLimitStore {
  readonly kind: 'redis' | 'memory';
  increment(key: string, windowMs: number): Promise<CounterState>;
  get(key: string): Promise<CounterState>;
  reset(key: string): Promise<void>;
  close(): Promise<void>;
}

/** 단일 인스턴스 개발·테스트용. production에서는 env 검증이 사용을 막는다. */
export class MemoryRateLimitStore implements RateLimitStore {
  readonly kind = 'memory' as const;
  private readonly map = new Map<string, { count: number; expiresAt: number }>();

  private live(key: string) {
    const e = this.map.get(key);
    if (e && e.expiresAt <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return e;
  }

  async increment(key: string, windowMs: number): Promise<CounterState> {
    const now = Date.now();
    const e = this.live(key) ?? { count: 0, expiresAt: now + windowMs };
    e.count += 1;
    this.map.set(key, e);
    return { count: e.count, ttlMs: e.expiresAt - now };
  }

  async get(key: string): Promise<CounterState> {
    const e = this.live(key);
    return e ? { count: e.count, ttlMs: e.expiresAt - Date.now() } : { count: 0, ttlMs: 0 };
  }

  async reset(key: string): Promise<void> {
    this.map.delete(key);
  }

  async close(): Promise<void> {
    this.map.clear();
  }
}

/** INCR + 첫 요청에서만 PEXPIRE를 원자적으로 수행 */
const INCR_SCRIPT = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local t = redis.call('PTTL', KEYS[1])
return {c, t}`;

/** 여러 API 인스턴스가 공유하는 Redis 카운터. 장애 시 예외를 던진다(정책은 호출부에서 결정). */
export class RedisRateLimitStore implements RateLimitStore {
  readonly kind = 'redis' as const;
  private readonly logger = new Logger('RateLimitRedis');
  private readonly client: Redis;

  constructor(url: string) {
    this.client = new Redis(url, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 1500,
      keyPrefix: 'remove:rl:',
    });
    this.client.on('error', (err: Error) => this.logger.warn({ message: 'redis_rate_limit_error', error: err.name }));
  }

  private async ready() {
    if (this.client.status === 'wait' || this.client.status === 'end') await this.client.connect();
  }

  async increment(key: string, windowMs: number): Promise<CounterState> {
    await this.ready();
    const [count, ttl] = (await this.client.eval(INCR_SCRIPT, 1, key, String(windowMs))) as [number, number];
    return { count, ttlMs: Math.max(0, ttl) };
  }

  async get(key: string): Promise<CounterState> {
    await this.ready();
    const [v, ttl] = await Promise.all([this.client.get(key), this.client.pttl(key)]);
    return { count: v ? Number(v) : 0, ttlMs: Math.max(0, ttl) };
  }

  async reset(key: string): Promise<void> {
    await this.ready();
    await this.client.del(key);
  }

  async close(): Promise<void> {
    if (this.client.status !== 'end') this.client.disconnect();
  }
}
