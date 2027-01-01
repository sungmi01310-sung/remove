import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { REQUEST_ID_HEADER, type AiEvaluationSummary, type AnalysisExecuteRequest, type AnalysisExecuteResponse, type CapabilitiesResponse, type ClassificationModelsResponse } from '@remove/shared-types';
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
 * - /internal/* 호출에는 내부 서비스 Token(Bearer)만 붙인다. 사용자 JWT·Cookie는 절대 전달하지 않는다.
 * - Token 미설정 상태에서 내부 API를 호출하면 요청을 보내지 않고 실패한다.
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
    // AbortSignal.timeout은 정수 ms만 받는다(소수면 ERR_OUT_OF_RANGE) — 계산된 Timeout(STEP 14 음성 길이 기반)도 올림해 정수로 만든다
    const timeoutMs = Math.max(1, Math.ceil(options.timeoutMs ?? this.config.aiServerTimeoutMs));
    const headers: Record<string, string> = {
      Accept: 'application/json',
      [REQUEST_ID_HEADER]: options.requestId,
    };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.internal) {
      const token = this.config.aiInternalServiceToken;
      if (!token) throw new AiServerError('CONNECTION_FAILED', undefined, 'INTERNAL_TOKEN_NOT_CONFIGURED', false);
      headers.Authorization = `Bearer ${token}`;
    }

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeoutSignal, options.signal]) : timeoutSignal;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.aiServerUrl}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal,
      });
    } catch (error) {
      if (options.signal?.aborted && !timeoutSignal.aborted) throw new AiServerError('CANCELLED');
      const reason =
        error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')
          ? 'TIMEOUT'
          : 'CONNECTION_FAILED';
      throw new AiServerError(reason);
    }

    if (!response.ok) {
      // FastAPI 공통 오류 본문에서 code·retryable만 읽는다. message는 고정 사유 코드 형식일 때만 detail로 쓴다(문장은 버림).
      let code: string | undefined;
      let retryable: boolean | undefined;
      let detail: string | undefined;
      try {
        const body = (await response.json()) as { error?: { code?: unknown; retryable?: unknown; message?: unknown } };
        if (typeof body?.error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(body.error.code)) code = body.error.code;
        if (typeof body?.error?.retryable === 'boolean') retryable = body.error.retryable;
        if (typeof body?.error?.message === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(body.error.message)) detail = body.error.message;
      } catch {
        // 본문이 JSON이 아니면 상태 코드만 사용한다
      }
      throw new AiServerError('UNEXPECTED_RESPONSE', response.status, code, retryable, detail);
    }

    try {
      return { status: response.status, data: (await response.json()) as T };
    } catch {
      throw new AiServerError('UNEXPECTED_RESPONSE', response.status);
    }
  }

  /** 분석 실행 (Worker 전용). 응답 계약 검증은 호출자가 validateExecuteResponse로 수행한다. */
  async executeAnalysis(body: AnalysisExecuteRequest, requestId: string, signal?: AbortSignal, timeoutMs?: number): Promise<AnalysisExecuteResponse> {
    const { data } = await this.request<AnalysisExecuteResponse>('/internal/v1/analysis/execute', {
      method: 'POST',
      body,
      requestId,
      internal: true,
      signal,
      // STEP 14: 음성 전사는 음성 길이에 비례한 작업별 Timeout(호출자가 상한 안에서 계산)
      timeoutMs: timeoutMs ?? this.config.aiInferenceTimeoutMs,
    });
    return data;
  }

  async getCapabilities(requestId: string): Promise<CapabilitiesResponse> {
    const { data } = await this.request<CapabilitiesResponse>('/internal/v1/capabilities', { requestId, internal: true });
    if (!data || !Array.isArray(data.capabilities)) throw new AiServerError('INVALID_OUTPUT');
    return data;
  }

  /** STEP 11: 운동 분류 모델 상태·레지스트리(가중치 없음). 작업 생성 시 모델 고정·모델 정보 화면에 사용 */
  async getClassificationModels(requestId: string): Promise<ClassificationModelsResponse> {
    const { data } = await this.request<ClassificationModelsResponse>('/internal/v1/models/exercise-classification', { requestId, internal: true });
    if (!data || typeof data.available !== 'boolean' || !Array.isArray(data.models)) throw new AiServerError('INVALID_OUTPUT');
    return data;
  }

  /** STEP 20: 평가 결과 요약(AI 서버가 결과 파일에서 만든 JSON, 개인정보 없음) */
  async getEvaluationSummary(requestId: string): Promise<AiEvaluationSummary> {
    const { data } = await this.request<AiEvaluationSummary>('/internal/v1/evaluation/summary', { requestId, internal: true });
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.notRun)) throw new AiServerError('INVALID_OUTPUT');
    return data;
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
      const reason = error instanceof AiServerError && (error.reason === 'TIMEOUT' || error.reason === 'CONNECTION_FAILED') ? error.reason : 'UNEXPECTED_RESPONSE';
      this.logger.warn({ message: 'ai_server_health_failed', requestId, reason });
      return { ok: false, reason, latencyMs: elapsed() };
    }
  }
}
