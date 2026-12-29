import { useAuthStore } from "@/stores/auth-store";
import { createApiClient } from "./api-client";
import { requireApiBaseUrl } from "./env";

/** NestJS API 클라이언트(health 등 인증이 필요 없는 호출). 브라우저는 FastAPI를 직접 호출하지 않는다(docs/03 §A1). */
export const backendApi = createApiClient({ baseUrl: requireApiBaseUrl, timeoutMs: 8_000 });

/**
 * 인증 API 클라이언트 (STEP 05): HttpOnly Cookie + CSRF Header + 자동 Refresh(Single Flight).
 * Refresh가 실패하면 인증 상태를 '만료'로 바꾸고, 화면의 AuthGate가 로그인 안내를 보여 준다.
 */
export const api = createApiClient({
  baseUrl: requireApiBaseUrl,
  timeoutMs: 10_000,
  auth: {
    refreshPath: "/auth/refresh",
    csrfPath: "/auth/csrf",
    onSessionExpired: () => {
      const s = useAuthStore.getState();
      if (s.status === "authenticated") s.setExpired();
    },
  },
});
