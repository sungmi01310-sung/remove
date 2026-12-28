import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from './env.validation.js';

/** 타입이 보장된 설정 접근자. 비밀 값은 필요한 모듈에서만 직접 읽는다. */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {}

  get nodeEnv() {
    return this.config.get('NODE_ENV', { infer: true });
  }
  get isProduction() {
    return this.nodeEnv === 'production';
  }
  get version() {
    return this.config.get('APP_VERSION', { infer: true });
  }
  get port() {
    return this.config.get('PORT', { infer: true });
  }
  get logLevel() {
    return this.config.get('LOG_LEVEL', { infer: true });
  }
  get swaggerEnabled() {
    return this.config.get('SWAGGER_ENABLED', { infer: true }) === true;
  }
  get corsOrigins(): string[] {
    return this.config
      .get('FRONTEND_URL', { infer: true })
      .split(',')
      .map((origin: string) => origin.trim())
      .filter(Boolean);
  }
  get aiServerUrl(): string {
    return this.config.get('AI_SERVER_URL', { infer: true }).replace(/\/+$/, '');
  }
  get aiServerTimeoutMs() {
    return this.config.get('AI_SERVER_TIMEOUT_MS', { infer: true });
  }
  get healthCheckTimeoutMs() {
    return this.config.get('HEALTH_CHECK_TIMEOUT_MS', { infer: true });
  }
  get databaseUrl(): string {
    return this.config.get('DATABASE_URL', { infer: true });
  }
  get databasePoolMax() {
    return this.config.get('DATABASE_POOL_MAX', { infer: true });
  }
  get redisUrl(): string {
    return this.config.get('REDIS_URL', { infer: true });
  }
}
