import { AUTH_COOKIE, CSRF_HEADER, REQUEST_ID_HEADER, type ApiFailure, type ErrorCode } from "@remove/shared-types";

/** 서버 오류 코드 + 클라이언트에서만 발생하는 오류 코드 */
export type ClientErrorCode = ErrorCode | "NETWORK_ERROR" | "INVALID_RESPONSE" | "CONFIG_ERROR";

export class ApiError extends Error {
  readonly status: number | null;
  readonly code: ClientErrorCode;
  readonly requestId: string | null;
  /** 서버 오류 상세(필드·사유 — 입력값은 포함하지 않음) */
  readonly details: Array<{ field: string; reason: string }>;

  constructor(params: { message: string; code: ClientErrorCode; status: number | null; requestId: string | null; details?: Array<{ field: string; reason: string }> }) {
    super(params.message);
    this.name = "ApiError";
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId;
    this.details = params.details ?? [];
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
  /** 401 시 자동 Refresh 시도 여부 (기본 true, auth 설정이 있을 때만 동작) */
  retryOnUnauthorized?: boolean;
}

/**
 * Cookie 인증 설정 (STEP 05).
 * - 모든 요청에 credentials:"include", 상태 변경 요청에 X-CSRF-Token 자동 첨부
 * - Access 만료(401 AUTH_TOKEN_EXPIRED/AUTH_UNAUTHORIZED) → Refresh 1회(동시 요청은 하나로 합침) → 원래 요청 1회 재시도
 * - 403은 권한 부족이므로 Refresh하지 않는다. Refresh API 자체의 401은 다시 Refresh하지 않는다.
 */
export interface ApiAuthConfig {
  refreshPath: string;
  csrfPath: string;
  /** Refresh 실패(세션 만료·폐기) 시 호출 — 로그인 화면 이동 등 */
  onSessionExpired?: (error: ApiError) => void;
  /** 테스트에서 document.cookie 대신 주입 */
  readCsrfCookie?: () => string | null;
}

export interface ApiClientConfig {
  baseUrl: string | (() => string);
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  auth?: ApiAuthConfig;
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** Refresh 대상 401 코드(만료·인증 없음). 세션 폐기·재사용 감지 등은 Refresh해도 소용없으므로 제외 */
const REFRESHABLE = new Set<ClientErrorCode>(["AUTH_TOKEN_EXPIRED", "AUTH_UNAUTHORIZED", "UNAUTHORIZED"]);

/** 브라우저 Cookie에서 CSRF 값 읽기 (remove_csrf는 HttpOnly가 아니다) */
export function readCsrfFromDocument(): string | null {
  if (typeof document === "undefined") return null;
  const hit = document.cookie.split("; ").find((c) => c.startsWith(`${AUTH_COOKIE.csrf}=`));
  return hit ? decodeURIComponent(hit.slice(AUTH_COOKIE.csrf.length + 1)) : null;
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

  const auth = config.auth;
  const readCsrf = auth?.readCsrfCookie ?? readCsrfFromDocument;
  let refreshInFlight: Promise<boolean> | null = null;

  /** 동시에 여러 요청이 401을 받아도 Refresh는 한 번만(Single Flight). 다른 탭과는 Web Locks로 직렬화한다. */
  function refreshOnce(): Promise<boolean> {
    if (!auth) return Promise.resolve(false);
    refreshInFlight ??= (async () => {
      const run = async () => {
        try {
          await request(auth.refreshPath, { method: "POST", retryOnUnauthorized: false });
          return true;
        } catch (error) {
          if (error instanceof ApiError) auth.onSessionExpired?.(error);
          return false;
        }
      };
      const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
      return locks ? locks.request("remove-auth-refresh", run) : run();
    })().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  async function ensureCsrf(): Promise<string | null> {
    let token = readCsrf();
    if (!token && auth) {
      await request(auth.csrfPath, { method: "GET", retryOnUnauthorized: false });
      token = readCsrf();
    }
    return token;
  }

  async function request<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
    try {
      return await send<T>(path, options);
    } catch (error) {
      const retry = options.retryOnUnauthorized !== false && auth && path !== auth.refreshPath;
      if (!retry || !(error instanceof ApiError) || error.status !== 401) throw error;
      if (REFRESHABLE.has(error.code)) {
        if (!(await refreshOnce())) throw error; // Refresh 실패 시 onSessionExpired는 refreshOnce에서 호출됨
        try {
          return await send<T>(path, options);
        } catch (retryError) {
          if (retryError instanceof ApiError && retryError.status === 401) auth.onSessionExpired?.(retryError);
          throw retryError;
        }
      }
      // 세션 폐기·재사용 감지 등 Refresh로 복구할 수 없는 401 → 세션 만료 처리
      auth.onSessionExpired?.(error);
      throw error;
    }
  }

  async function send<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { body, timeoutMs = defaultTimeout, acceptStatuses = [], signal, headers, retryOnUnauthorized: _r, ...init } = options;
    const method = (init.method ?? "GET").toUpperCase();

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
    if (auth && UNSAFE.has(method)) {
      const csrf = await ensureCsrf();
      if (csrf) finalHeaders.set(CSRF_HEADER, csrf);
    }

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path.startsWith("/") ? path : `/${path}`}`, {
        ...init,
        headers: finalHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        ...(auth ? { credentials: "include" as const } : {}),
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
        details: payload.error.details?.map((d) => ({ field: d.field ?? "", reason: d.reason })),
      });
    }

    throw new ApiError({
      message: `요청이 실패했습니다. (HTTP ${response.status})`,
      code: response.status >= 500 ? "INTERNAL_SERVER_ERROR" : "INVALID_RESPONSE",
      status: response.status,
      requestId: responseRequestId,
    });
  }

  type NoBody = Omit<RequestOptions, "method" | "body">;
  return {
    request,
    get: <T>(path: string, options?: NoBody) => request<T>(path, { ...options, method: "GET" }),
    post: <T>(path: string, body?: unknown, options?: NoBody) => request<T>(path, { ...options, method: "POST", body: body ?? {} }),
    patch: <T>(path: string, body?: unknown, options?: NoBody) => request<T>(path, { ...options, method: "PATCH", body: body ?? {} }),
    put: <T>(path: string, body?: unknown, options?: NoBody) => request<T>(path, { ...options, method: "PUT", body }),
    delete: <T>(path: string, options?: RequestOptions) => request<T>(path, { ...options, method: "DELETE" }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
