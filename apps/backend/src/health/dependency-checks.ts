import { Injectable } from '@nestjs/common';
import { Redis } from 'ioredis';
import type { DependencyCheck } from '@remove/shared-types';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';

type CheckResult = Pick<DependencyCheck, 'status' | 'latencyMs' | 'reason'>;

function classify(error: unknown): NonNullable<DependencyCheck['reason']> {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /timeout|timed out|ETIMEDOUT/i.test(text) ? 'TIMEOUT' : 'CONNECTION_FAILED';
}

async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 실제 연결을 수행하는 의존성 검사.
 * - PostgreSQL: PrismaService(Prisma 7 + @prisma/adapter-pg)로 `SELECT 1` 실행 (STEP 03)
 * - Redis: 연결 후 `PING` → `PONG` 확인 (ioredis — STEP 07 BullMQ에서도 사용)
 * 검사마다 짧은 타임아웃을 적용하고, 사용한 연결은 즉시 닫는다. 재시도하지 않는다.
 */
@Injectable()
export class DependencyChecks {
  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async postgres(): Promise<CheckResult> {
    const result = await this.prisma.ping(this.config.healthCheckTimeoutMs);
    return result.ok
      ? { status: 'up', latencyMs: result.latencyMs }
      : { status: 'down', latencyMs: result.latencyMs, reason: result.reason };
  }

  async redis(): Promise<CheckResult> {
    const timeoutMs = this.config.healthCheckTimeoutMs;
    const started = performance.now();
    const client = new Redis(this.config.redisUrl, {
      lazyConnect: true,
      connectTimeout: timeoutMs,
      commandTimeout: timeoutMs,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      retryStrategy: () => null, // 재연결 시도 없음
      connectionName: 'remove-backend-health',
    });
    client.on('error', () => undefined);
    try {
      await withDeadline(client.connect(), timeoutMs);
      const reply = await withDeadline(client.ping(), timeoutMs);
      if (reply !== 'PONG') {
        return { status: 'down', latencyMs: Math.round(performance.now() - started), reason: 'UNEXPECTED_RESPONSE' };
      }
      return { status: 'up', latencyMs: Math.round(performance.now() - started) };
    } catch (error) {
      return { status: 'down', latencyMs: Math.round(performance.now() - started), reason: classify(error) };
    } finally {
      client.disconnect();
    }
  }
}
