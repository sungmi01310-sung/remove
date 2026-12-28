/** FastAPI GET /health/live 응답 (apps/ai-server/app/schemas/health.py 와 동일) */
export interface AiLivenessPayload {
  status: 'ok';
  service: 'remove-ai-server';
  version: string;
  timestamp: string;
}

export type AiFailureReason = 'TIMEOUT' | 'CONNECTION_FAILED' | 'UNEXPECTED_RESPONSE';

export type AiHealthResult =
  | { ok: true; version: string; latencyMs: number }
  | { ok: false; reason: AiFailureReason; latencyMs: number };

export interface AiRequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  /** 요청 추적용 ID. FastAPI로 X-Request-Id 헤더로 전달한다. */
  requestId: string;
  timeoutMs?: number;
}

/** AI 서버 호출 실패. 외부 응답에는 사용하지 않고 내부 분기·로그용으로만 사용한다. */
export class AiServerError extends Error {
  constructor(
    readonly reason: AiFailureReason,
    readonly httpStatus?: number,
  ) {
    super(`AI server request failed: ${reason}`);
    this.name = 'AiServerError';
  }
}
