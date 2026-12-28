import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { REQUEST_ID_HEADER } from '@remove/shared-types';
import { AppConfigService } from '../../config/app-config.service.js';
import {
  AiServerError,
  type AiHealthResult,
  type AiLivenessPayload,
  type AiRequestOptions,
} from './ai-integration.types.js';

export const FETCH_IMPL = Symbol('FETCH_IMPL');

/**
 * NestJS → FastAPI 내부 HTTP 클라이언트.
 * - 주소는 AI_SERVER_URL 환경변수로만 결정한다(하드코딩 금지).
 * - 모든 요청에 타임아웃을 적용하고 재시도하지 않는다(재시도 정책은 STEP 07 BullMQ에서 작업 단위로 관리).
 * - 실패 시 예외를 호출자에게 전달할 뿐 프로세스를 종료시키지 않는다.
 * - 로그에는 실패 사유 코드만 남기고 내부 주소·응답 본문은 남기지 않는다.
 */
@Injectable()
export class AiIntegrationService {
  private readonly logger = new Logger(AiIntegrationService.name);
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly config: AppConfigService,
    @Optional() @Inject(FETCH_IMPL) fetchImpl?: typeof fetch,
  ) {
    this.fetchImpl = fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  }

  async request<T>(path: string, options: AiRequestOptions): Promise<{ status: number; data: T }> {
    const timeoutMs = options.timeoutMs ?? this.config.aiServerTimeoutMs;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      [REQUEST_ID_HEADER]: options.requestId,
    };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.aiServerUrl}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const reason =
        error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')
          ? 'TIMEOUT'
          : 'CONNECTION_FAILED';
      throw new AiServerError(reason);
    }

    if (!response.ok) {
      throw new AiServerError('UNEXPECTED_RESPONSE', response.status);
    }

    try {
      return { status: response.status, data: (await response.json()) as T };
    } catch {
      throw new AiServerError('UNEXPECTED_RESPONSE', response.status);
    }
  }

  /** FastAPI /health/live 호출 결과를 검증한다. 실패해도 예외를 던지지 않는다. */
  async checkHealth(requestId: string, timeoutMs?: number): Promise<AiHealthResult> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    try {
      const { data } = await this.request<Partial<AiLivenessPayload>>('/health/live', { requestId, timeoutMs });
      if (data?.status !== 'ok' || data.service !== 'remove-ai-server' || typeof data.version !== 'string') {
        throw new AiServerError('UNEXPECTED_RESPONSE');
      }
      return { ok: true, version: data.version, latencyMs: elapsed() };
    } catch (error) {
      const reason = error instanceof AiServerError ? error.reason : 'UNEXPECTED_RESPONSE';
      this.logger.warn({ message: 'ai_server_health_failed', requestId, reason });
      return { ok: false, reason, latencyMs: elapsed() };
    }
  }
}
