import { createApiClient } from "./api-client";
import { requireApiBaseUrl } from "./env";

/** NestJS API 클라이언트. 브라우저는 FastAPI를 직접 호출하지 않는다(docs/03 §A1). */
export const backendApi = createApiClient({ baseUrl: requireApiBaseUrl, timeoutMs: 8_000 });
