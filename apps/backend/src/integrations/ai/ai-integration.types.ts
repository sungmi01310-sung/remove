/** FastAPI GET /health/live 응답 (apps/ai-server/app/schemas/health.py 와 동일) */
export interface AiLivenessPayload {
  status: 'ok';
  service: 'remove-ai-server';
  version: string;
  timestamp: string;
}

/** CANCELLED: 호출자가 AbortSignal로 중단(작업 취소). INVALID_OUTPUT: 응답이 계약과 다름(STEP 07) */
export type AiFailureReason = 'TIMEOUT' | 'CONNECTION_FAILED' | 'UNEXPECTED_RESPONSE' | 'CANCELLED' | 'INVALID_OUTPUT';

export type AiHealthResult =
  | { ok: true; version: string; latencyMs: number }
  | { ok: false; reason: 'TIMEOUT' | 'CONNECTION_FAILED' | 'UNEXPECTED_RESPONSE'; latencyMs: number };

export interface AiRequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  /** 요청 추적용 ID. FastAPI로 X-Request-Id 헤더로 전달한다. */
  requestId: string;
  timeoutMs?: number;
  /** true면 내부 서비스 Token(Bearer)을 붙인다 — /internal/* 경로 전용 */
  internal?: boolean;
  /** 호출자 취소 신호(작업 취소 시 진행 중 HTTP 요청을 중단) */
  signal?: AbortSignal;
}

/** AI 서버 호출 실패. 외부 응답에는 사용하지 않고 내부 분기·로그용으로만 사용한다. */
export class AiServerError extends Error {
  constructor(
    readonly reason: AiFailureReason,
    readonly httpStatus?: number,
    /** FastAPI 오류 본문의 error.code (예: INFERENCE_TIMEOUT, ENGINE_UNAVAILABLE) */
    readonly code?: string,
    /** FastAPI 오류 본문의 error.retryable (AI 실행 오류에만 존재) */
    readonly retryable?: boolean,
    /** 세부 사유 코드(STEP 16: 문서 거부 사유 등). 대문자 코드일 때만 채운다 */
    readonly detail?: string,
  ) {
    super(`AI server request failed: ${reason}${code ? ` (${code})` : ''}`);
    this.name = 'AiServerError';
  }
}
