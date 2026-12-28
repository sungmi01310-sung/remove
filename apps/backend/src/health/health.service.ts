import { Injectable } from '@nestjs/common';
import type {
  AiConnectionResponse,
  DatabaseHealthResponse,
  DependencyCheck,
  LivenessResponse,
  ReadinessResponse,
} from '@remove/shared-types';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { AiIntegrationService } from '../integrations/ai/ai-integration.service.js';
import { DependencyChecks } from './dependency-checks.js';

export const BACKEND_SERVICE_NAME = 'remove-backend';

/**
 * 필수 여부:
 * - postgres, redis: 필수(실패 시 not_ready / HTTP 503)
 * - aiServer: 상태는 보고하지만 필수 아님 — AI 서버 장애 시에도 핵심 기능은 동작해야 한다(docs/02 NFR-REL-03)
 * - qdrant, object-storage: 해당 기능 도입 전까지 검사하지 않음(notChecked)
 */
@Injectable()
export class HealthService {
  constructor(
    private readonly config: AppConfigService,
    private readonly aiClient: AiIntegrationService,
    private readonly deps: DependencyChecks,
    private readonly prisma: PrismaService,
  ) {}

  live(): LivenessResponse {
    return { status: 'ok', service: BACKEND_SERVICE_NAME, version: this.config.version, timestamp: new Date().toISOString() };
  }

  async ready(requestId: string): Promise<ReadinessResponse> {
    const timeoutMs = this.config.healthCheckTimeoutMs;
    const [postgres, redis, ai] = await Promise.all([
      this.deps.postgres(),
      this.deps.redis(),
      this.aiClient.checkHealth(requestId, timeoutMs),
    ]);

    const checks: DependencyCheck[] = [
      { name: 'postgres', required: true, ...postgres },
      { name: 'redis', required: true, ...redis },
      ai.ok
        ? { name: 'aiServer', required: false, status: 'up', latencyMs: ai.latencyMs }
        : { name: 'aiServer', required: false, status: 'down', latencyMs: ai.latencyMs, reason: ai.reason },
    ];

    const allRequiredUp = checks.every((check) => !check.required || check.status === 'up');
    return {
      status: allRequiredUp ? 'ready' : 'not_ready',
      service: BACKEND_SERVICE_NAME,
      timestamp: new Date().toISOString(),
      checks,
      notChecked: ['qdrant', 'object-storage'],
    };
  }

  async ai(requestId: string): Promise<AiConnectionResponse> {
    const result = await this.aiClient.checkHealth(requestId);
    return result.ok
      ? { status: 'connected', service: 'remove-ai-server', aiServerStatus: 'ok', version: result.version, latencyMs: result.latencyMs }
      : { status: 'unavailable', service: 'remove-ai-server' };
  }

  /** 실제 쿼리로 DB 연결을 확인하고, 성공 시 적용된 마지막 마이그레이션 이름을 함께 반환한다. */
  async database(): Promise<DatabaseHealthResponse> {
    const ping = await this.prisma.ping(this.config.healthCheckTimeoutMs);
    const timestamp = new Date().toISOString();
    if (!ping.ok) {
      return { status: 'down', service: 'postgresql', latencyMs: ping.latencyMs, reason: ping.reason, timestamp };
    }
    const schemaVersion = await this.prisma.latestMigration();
    return { status: 'up', service: 'postgresql', latencyMs: ping.latencyMs, schemaVersion, timestamp };
  }
}
