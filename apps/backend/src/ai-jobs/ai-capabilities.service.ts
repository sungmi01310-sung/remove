import { Injectable, Logger } from '@nestjs/common';
import type { AiCapabilitiesView } from '@remove/shared-types';
import { ClockService } from '../common/time/clock.service.js';
import { AiIntegrationService } from '../integrations/ai/ai-integration.service.js';
import { AiServerError } from '../integrations/ai/ai-integration.types.js';

const CACHE_MS = 30_000;

/** FastAPI 엔진 사용 가능 여부(30초 캐시). AI 서버 장애는 예외 대신 aiServer=UNAVAILABLE로 보고한다. */
@Injectable()
export class AiCapabilitiesService {
  private readonly logger = new Logger('AiCapabilities');
  private cache: { value: AiCapabilitiesView; at: number } | null = null;

  constructor(
    private readonly ai: AiIntegrationService,
    private readonly clock: ClockService,
  ) {}

  async get(requestId: string): Promise<AiCapabilitiesView> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < CACHE_MS) return this.cache.value;
    try {
      const res = await this.ai.getCapabilities(requestId);
      const value: AiCapabilitiesView = { aiServer: 'AVAILABLE', capabilities: res.capabilities, checkedAt: this.clock.now().toISOString() };
      this.cache = { value, at: now };
      return value;
    } catch (error) {
      const reason = error instanceof AiServerError ? (error.code ?? error.reason) : 'UNKNOWN';
      this.logger.warn({ message: 'ai_capabilities_unavailable', requestId, reason });
      return { aiServer: 'UNAVAILABLE', capabilities: [], checkedAt: this.clock.now().toISOString() };
    }
  }
}
