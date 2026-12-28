import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "@/lib/api-client";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("api-client", () => {
  it("base URL과 경로를 조합하고 JSON을 파싱하며 request id 헤더를 보낸다", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ status: "ok" }, 200, { "x-request-id": "srv-1" }));
    const client = createApiClient({ baseUrl: "http://api.test/api/v1", fetchImpl });

    const result = await client.get<{ status: string }>("/health/live");

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://api.test/api/v1/health/live");
    expect(new Headers(init.headers).get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(result).toEqual({ status: 200, data: { status: "ok" }, requestId: "srv-1" });
  });

  it("오류 봉투(success:false)를 ApiError로 변환한다", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({ success: false, error: { code: "NOT_FOUND", message: "없음" }, requestId: "r-404" }, 404),
    );
    const client = createApiClient({ baseUrl: "http://api.test", fetchImpl });

    await expect(client.get("/missing")).rejects.toMatchObject({
      name: "ApiError",
      status: 404,
      code: "NOT_FOUND",
      message: "없음",
      requestId: "r-404",
    });
  });

  it("acceptStatuses에 포함된 상태는 데이터로 반환한다", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ status: "not_ready" }, 503));
    const client = createApiClient({ baseUrl: "http://api.test", fetchImpl });

    const result = await client.get<{ status: string }>("/health/ready", { acceptStatuses: [503] });
    expect(result.status).toBe(503);
    expect(result.data.status).toBe("not_ready");
  });

  it("네트워크 실패를 NETWORK_ERROR로 처리한다", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const client = createApiClient({ baseUrl: "http://api.test", fetchImpl });

    await expect(client.get("/x")).rejects.toMatchObject({ code: "NETWORK_ERROR", status: null });
  });

  it("타임아웃을 REQUEST_TIMEOUT으로 처리한다", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const client = createApiClient({ baseUrl: "http://api.test", fetchImpl: fetchImpl as unknown as typeof fetch });

    await expect(client.get("/slow", { timeoutMs: 20 })).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
  });

  it("JSON이 아닌 응답을 INVALID_RESPONSE로 처리한다", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("<html>oops</html>", { status: 502 }));
    const client = createApiClient({ baseUrl: "http://api.test", fetchImpl });

    const error = await client.get("/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("INVALID_RESPONSE");
  });

  it("base URL 설정 누락을 CONFIG_ERROR로 처리한다", async () => {
    const client = createApiClient({
      baseUrl: () => {
        throw new Error("NEXT_PUBLIC_API_BASE_URL이 설정되지 않았습니다.");
      },
      fetchImpl: vi.fn(),
    });
    await expect(client.get("/x")).rejects.toMatchObject({ code: "CONFIG_ERROR" });
  });
});
