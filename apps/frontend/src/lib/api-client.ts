import { REQUEST_ID_HEADER, type ApiFailure, type ErrorCode } from "@remove/shared-types";

/** 서버 오류 코드 + 클라이언트에서만 발생하는 오류 코드 */
export type ClientErrorCode = ErrorCode | "NETWORK_ERROR" | "INVALID_RESPONSE" | "CONFIG_ERROR";

export class ApiError extends Error {
  readonly status: number | null;
  readonly code: ClientErrorCode;
  readonly requestId: string | null;

  constructor(params: { message: string; code: ClientErrorCode; status: number | null; requestId: string | null }) {
    super(params.message);
    this.name = "ApiError";
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId;
  }
}

export interface ApiResult<T> {
  status: number;
  data: T;
  requestId: string | null;
}

export interface RequestOptions extends Omit<RequestInit, "body" | "signal"> {
  body?: unknown;
  timeoutMs?: number;
  /** 2xx 외에 본문을 정상 데이터로 취급할 상태 코드 (예: readiness 503) */
  acceptStatuses?: number[];
  signal?: AbortSignal;
}

export interface ApiClientConfig {
  baseUrl: string | (() => string);
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 8_000;

function isApiFailure(value: unknown): value is ApiFailure {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { success?: unknown }).success === false &&
    typeof (value as { error?: { code?: unknown } }).error?.code === "string"
  );
}

function newRequestId(): string | null {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : null;
}

export function createApiClient(config: ApiClientConfig) {
  const fetchImpl = config.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const defaultTimeout = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function request<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
    const { body, timeoutMs = defaultTimeout, acceptStatuses = [], signal, headers, ...init } = options;

    let baseUrl: string;
    try {
      baseUrl = typeof config.baseUrl === "function" ? config.baseUrl() : config.baseUrl;
    } catch (error) {
      throw new ApiError({
        message: error instanceof Error ? error.message : "API 주소 설정 오류",
        code: "CONFIG_ERROR",
        status: null,
        requestId: null,
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException("timeout", "TimeoutError")), timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", onAbort, { once: true });

    const requestId = newRequestId();
    const finalHeaders = new Headers(headers);
    finalHeaders.set("Accept", "application/json");
    if (requestId) finalHeaders.set(REQUEST_ID_HEADER, requestId);
    if (body !== undefined) finalHeaders.set("Content-Type", "application/json");

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path.startsWith("/") ? path : `/${path}`}`, {
        ...init,
        headers: finalHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      const timedOut = controller.signal.reason instanceof DOMException && controller.signal.reason.name === "TimeoutError";
      throw new ApiError({
        message: timedOut ? "서버 응답 시간이 초과되었습니다." : "서버에 연결할 수 없습니다.",
        code: timedOut ? "REQUEST_TIMEOUT" : "NETWORK_ERROR",
        status: null,
        requestId,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }

    const responseRequestId = response.headers.get(REQUEST_ID_HEADER) ?? requestId;

    let payload: unknown = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        throw new ApiError({
          message: "서버 응답 형식이 올바르지 않습니다.",
          code: "INVALID_RESPONSE",
          status: response.status,
          requestId: responseRequestId,
        });
      }
    }

    if (response.ok || acceptStatuses.includes(response.status)) {
      return { status: response.status, data: payload as T, requestId: responseRequestId };
    }

    if (isApiFailure(payload)) {
      throw new ApiError({
        message: payload.error.message,
        code: payload.error.code,
        status: response.status,
        requestId: payload.requestId ?? responseRequestId,
      });
    }

    throw new ApiError({
      message: `요청이 실패했습니다. (HTTP ${response.status})`,
      code: response.status >= 500 ? "INTERNAL_SERVER_ERROR" : "INVALID_RESPONSE",
      status: response.status,
      requestId: responseRequestId,
    });
  }

  return {
    request,
    get: <T>(path: string, options?: Omit<RequestOptions, "method" | "body">) =>
      request<T>(path, { ...options, method: "GET" }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
