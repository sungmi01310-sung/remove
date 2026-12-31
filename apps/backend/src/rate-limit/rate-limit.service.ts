import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { AppConfigService } from '../config/app-config.service.js';
import type { CounterState, RateLimitStore } from './rate-limit.store.js';

export const RATE_LIMIT_STORE = Symbol('RATE_LIMIT_STORE');

/**
 * 요청 제한 정책.
 * - 인증 API: IP별 고정 창 (RATE_LIMIT_TTL초 동안 RATE_LIMIT_MAX회)
 * - 로그인 실패: SHA-256(정규화 이메일) + IP 조합별 실패 횟수 (LOGIN_FAILURE_WINDOW초 동안 LOGIN_MAX_FAILURES회)
 * - 저장소(Redis) 장애: RATE_LIMIT_FAIL_MODE=closed면 503으로 거부, open이면 경고 로그 후 허용(보안 기능을 조용히 끄지 않음)
 */
@Injectable()
export class RateLimitService implements OnModuleDestroy {
  private readonly logger = new Logger('RateLimit');

  constructor(
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    private readonly config: AppConfigService,
  ) {}

  get storeKind() {
    return this.store.kind;
  }

  private async guarded<T>(op: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await op();
    } catch (error) {
      this.logger.error({ message: 'rate_limit_store_unavailable', store: this.store.kind, failMode: this.config.rateLimitFailMode, error: error instanceof Error ? error.name : 'unknown' });
      if (this.config.rateLimitFailMode === 'closed') throw AuthErrors.rateLimitUnavailable();
      return fallback;
    }
  }

  /** 라우트 단위 IP 제한. 초과 시 429 */
  async consumeRoute(bucket: string, ip: string): Promise<void> {
    const state = await this.guarded(
      () => this.store.increment(`route:${bucket}:${ip}`, this.config.rateLimitTtlSeconds * 1000),
      { count: 0, ttlMs: 0 } satisfies CounterState,
    );
    if (state.count > this.config.rateLimitMax) throw AuthErrors.rateLimited();
  }

  /** 로그인한 사용자(Membership) 단위 제한. 한도 안이면 true */
  async consumeMember(bucket: string, membershipId: string, max: number, windowMs: number): Promise<boolean> {
    const state = await this.guarded(() => this.store.increment(`member:${bucket}:${membershipId}`, windowMs), { count: 0, ttlMs: 0 } satisfies CounterState);
    return state.count <= max;
  }

  private loginKey(normalizedEmail: string, ip: string) {
    return `login:${createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 32)}:${ip}`;
  }

  /** 로그인 시도 전 확인: 실패 한도를 넘었으면 비밀번호 검증 없이 429 */
  async assertLoginAllowed(normalizedEmail: string, ip: string): Promise<void> {
    const state = await this.guarded(() => this.store.get(this.loginKey(normalizedEmail, ip)), { count: 0, ttlMs: 0 });
    if (state.count >= this.config.loginMaxFailures) throw AuthErrors.rateLimited();
  }

  async recordLoginFailure(normalizedEmail: string, ip: string): Promise<void> {
    await this.guarded(() => this.store.increment(this.loginKey(normalizedEmail, ip), this.config.loginFailureWindowSeconds * 1000), {
      count: 0,
      ttlMs: 0,
    });
  }

  async clearLoginFailures(normalizedEmail: string, ip: string): Promise<void> {
    await this.guarded(() => this.store.reset(this.loginKey(normalizedEmail, ip)), undefined);
  }

  async onModuleDestroy() {
    await this.store.close();
  }
}
