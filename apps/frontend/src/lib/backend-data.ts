import { IDEMPOTENCY_KEY_HEADER, type ApiSuccess } from "@remove/shared-types";
import { api } from "./backend-api";

/** 공통 응답 봉투 { success, data, requestId }에서 data만 꺼낸다 */
export async function unwrap<T>(p: Promise<{ data: ApiSuccess<T> }>): Promise<T> {
  return (await p).data.data;
}

interface PostOptions {
  /** 같은 제출을 다시 보내도 한 번만 처리되게 하는 키 */
  key?: string;
  timeoutMs?: number;
}

export const get = <T,>(path: string) => unwrap(api.get<ApiSuccess<T>>(path));
export const post = <T,>(path: string, body: unknown = {}, { key, timeoutMs }: PostOptions = {}) =>
  unwrap(api.post<ApiSuccess<T>>(path, body, { ...(timeoutMs ? { timeoutMs } : {}), ...(key ? { headers: { [IDEMPOTENCY_KEY_HEADER]: key } } : {}) }));
export const patch = <T,>(path: string, body: unknown = {}) => unwrap(api.patch<ApiSuccess<T>>(path, body));
export const put = <T,>(path: string, body: unknown) => unwrap(api.put<ApiSuccess<T>>(path, body));
export const del = <T,>(path: string, body?: unknown) => unwrap(api.delete<ApiSuccess<T>>(path, body === undefined ? undefined : { body }));
