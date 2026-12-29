import { Global, Logger, Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service.js';
import { RateLimitGuard } from './rate-limit.guard.js';
import { RATE_LIMIT_STORE, RateLimitService } from './rate-limit.service.js';
import { MemoryRateLimitStore, RedisRateLimitStore, type RateLimitStore } from './rate-limit.store.js';

@Global()
@Module({
  providers: [
    {
      provide: RATE_LIMIT_STORE,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): RateLimitStore => {
        if (config.rateLimitStore === 'redis') return new RedisRateLimitStore(config.redisUrl);
        new Logger('RateLimit').warn({ message: 'rate_limit_memory_store', note: '단일 인스턴스 전용 — 개발·테스트에서만 사용' });
        return new MemoryRateLimitStore();
      },
    },
    RateLimitService,
    RateLimitGuard,
  ],
  exports: [RateLimitService, RateLimitGuard],
})
export class RateLimitModule {}
