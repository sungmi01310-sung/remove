import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "@/lib/api-client";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fail = (status: number, code: string) => json({ success: false, error: { code, message: code }, requestId: "r" }, status);

function setup(routes: (path: string, init: RequestInit, n: number) => Response | Promise<Response>, csrf: string | null = "csrf-token") {
  const calls: Array<{ path: string; init: RequestInit }> = [];
  let n = 0;
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    calls.push({ path, init });
    return routes(path, init, n++);
  });
  const onSessionExpired = vi.fn();
  let cookie = csrf;
  const client = createApiClient({
    baseUrl: "http://api.test/api/v1",
    fetchImpl: fetchImpl as unknown as typeof fetch,
    auth: { refreshPath: "/auth/refresh", csrfPath: "/auth/csrf", onSessionExpired, readCsrfCookie: () => cookie },
  });
  return { client, calls, onSessionExpired, setCookie: (v: string) => (cookie = v) };
}

describe("api-client 인증 동작 (STEP 05)", () => {
  it("credentials: include, 상태 변경 요청에 X-CSRF-Token 자동 첨부(GET에는 없음)", async () => {
    const { client, calls } = setup(() => json({ success: true, data: {} }));
    await client.get("/auth/me");
    await client.post("/users/x", { a: 1 });
    expect(calls[0]!.init.credentials).toBe("include");
    expect(new Headers(calls[0]!.init.headers).get("x-csrf-token")).toBeNull();
    expect(new Headers(calls[1]!.init.headers).get("x-csrf-token")).toBe("csrf-token");
  });

  it("CSRF Cookie가 없으면 먼저 /auth/csrf로 발급받는다", async () => {
    const t = setup((path) => {
      if (path === "/auth/csrf") t.setCookie("fresh-token");
      return json({ success: true, data: {} });
    }, null);
    await t.client.post("/auth/login", {});
    expect(t.calls.map((c) => c.path)).toEqual(["/auth/csrf", "/auth/login"]);
    expect(new Headers(t.calls[1]!.init.headers).get("x-csrf-token")).toBe("fresh-token");
  });

  it("401 AUTH_TOKEN_EXPIRED → Refresh 1회 → 원래 요청 1회 재시도", async () => {
    let expired = true;
    const { client, calls } = setup((path) => {
      if (path === "/auth/refresh") {
        expired = false;
        return json({ success: true, data: {} });
      }
      return expired ? fail(401, "AUTH_TOKEN_EXPIRED") : json({ success: true, data: { ok: 1 } });
    });
    const r = await client.get<{ data: { ok: number } }>("/auth/me");
    expect(r.data.data.ok).toBe(1);
    expect(calls.map((c) => c.path)).toEqual(["/auth/me", "/auth/refresh", "/auth/me"]);
  });

  it("동시에 여러 요청이 401이어도 Refresh는 한 번(Single Flight)", async () => {
    let expired = true;
    const { client, calls } = setup(async (path) => {
      if (path === "/auth/refresh") {
        await new Promise((r) => setTimeout(r, 20));
        expired = false;
        return json({ success: true, data: {} });
      }
      return expired ? fail(401, "AUTH_TOKEN_EXPIRED") : json({ success: true, data: {} });
    });
    await Promise.all([client.get("/a"), client.get("/b"), client.get("/c")]);
    expect(calls.filter((c) => c.path === "/auth/refresh")).toHaveLength(1);
    expect(calls.filter((c) => c.path !== "/auth/refresh")).toHaveLength(6);
  });

  it("403은 Refresh하지 않는다", async () => {
    const { client, calls } = setup(() => fail(403, "AUTH_ROLE_FORBIDDEN"));
    await expect(client.get("/organizations/x")).rejects.toMatchObject({ status: 403, code: "AUTH_ROLE_FORBIDDEN" });
    expect(calls.map((c) => c.path)).toEqual(["/organizations/x"]);
  });

  it("Refresh 자체가 401이면 다시 Refresh하지 않고 세션 만료 콜백 호출(무한 루프 없음)", async () => {
    const { client, calls, onSessionExpired } = setup(() => fail(401, "AUTH_TOKEN_EXPIRED"));
    await expect(client.get("/auth/me")).rejects.toBeInstanceOf(ApiError);
    expect(calls.map((c) => c.path)).toEqual(["/auth/me", "/auth/refresh"]);
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  it("재시도 후에도 401이면 더 이상 재시도하지 않는다", async () => {
    const { client, calls, onSessionExpired } = setup((path) => (path === "/auth/refresh" ? json({ success: true, data: {} }) : fail(401, "AUTH_UNAUTHORIZED")));
    await expect(client.get("/auth/me")).rejects.toMatchObject({ status: 401 });
    expect(calls.map((c) => c.path)).toEqual(["/auth/me", "/auth/refresh", "/auth/me"]);
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  it("세션 폐기(AUTH_SESSION_REVOKED)·재사용 감지는 Refresh 대상이 아니다", async () => {
    const { client, calls, onSessionExpired } = setup(() => fail(401, "AUTH_SESSION_REVOKED"));
    await expect(client.get("/auth/me")).rejects.toMatchObject({ code: "AUTH_SESSION_REVOKED" });
    expect(calls).toHaveLength(1);
    expect(onSessionExpired).toHaveBeenCalledOnce(); // 다른 기기에서 폐기된 세션 → 만료 안내
  });

  it("retryOnUnauthorized:false(로그인 등)는 Refresh하지 않고 세션 만료로 처리하지 않는다", async () => {
    const { client, calls, onSessionExpired } = setup(() => fail(401, "AUTH_INVALID_CREDENTIALS"));
    await expect(client.post("/auth/login", {}, { retryOnUnauthorized: false })).rejects.toMatchObject({ code: "AUTH_INVALID_CREDENTIALS" });
    expect(calls.map((c) => c.path)).toEqual(["/auth/login"]);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });
});

describe("auth.api 응답 봉투 해제", () => {
  it("{ success, data, requestId } 에서 data만 반환한다", async () => {
    const { unwrap } = await import("@/features/auth/api/auth.api");
    const result = await unwrap(Promise.resolve({ data: { success: true as const, data: { id: "x" }, requestId: "r" } }));
    expect(result).toEqual({ id: "x" });
  });
});
