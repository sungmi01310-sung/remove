import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "@/lib/api-client";
import { DevStatusPanel } from "@/features/dev-status/dev-status-panel";

function renderWithClient(ui: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const healthyRoutes: Record<string, () => Response> = {
  "/health/live": () => json({ status: "ok", service: "remove-backend", version: "0.1.0", timestamp: "2026-12-28T00:00:00Z" }),
  "/health/ready": () =>
    json({
      status: "ready",
      service: "remove-backend",
      timestamp: "2026-12-28T00:00:00Z",
      checks: [
        { name: "postgres", status: "up", required: true, latencyMs: 3 },
        { name: "redis", status: "up", required: true, latencyMs: 1 },
        { name: "aiServer", status: "up", required: false, latencyMs: 5 },
      ],
      notChecked: ["qdrant", "object-storage"],
    }),
  "/health/ai": () => json({ status: "connected", service: "remove-ai-server", aiServerStatus: "ok", latencyMs: 5 }),
};

function routeFetch(routes: Record<string, () => Response | Promise<Response>>) {
  return vi.fn(async (url: string) => {
    const path = new URL(url).pathname.replace("/api/v1", "");
    const handler = routes[path];
    if (!handler) throw new TypeError("Failed to fetch");
    return handler();
  });
}

describe("DevStatusPanel", () => {
  it("모든 서비스가 정상이면 정상 상태를 표시한다", async () => {
    const client = createApiClient({ baseUrl: "http://api.test/api/v1", fetchImpl: routeFetch(healthyRoutes) as unknown as typeof fetch });
    renderWithClient(<DevStatusPanel client={client} />);

    expect(screen.getByRole("heading", { name: "서비스 연결 상태" })).toBeInTheDocument();
    expect(await within(screen.getByTestId("status-Backend API")).findByText("정상")).toBeInTheDocument();
    expect(await within(screen.getByTestId("status-FastAPI AI Server")).findByText("연결됨")).toBeInTheDocument();
    expect(await within(screen.getByTestId("status-Backend Readiness")).findByText("준비됨")).toBeInTheDocument();
    expect(screen.getByText(/미검사\(선택 인프라\): qdrant, object-storage/)).toBeInTheDocument();
    expect(screen.getByTestId("last-checked")).not.toHaveTextContent("—");
  });

  it("백엔드에 연결할 수 없으면 오류 상태와 메시지를 표시한다", async () => {
    const client = createApiClient({ baseUrl: "http://api.test/api/v1", fetchImpl: routeFetch({}) as unknown as typeof fetch });
    renderWithClient(<DevStatusPanel client={client} />);

    expect(await within(screen.getByTestId("status-Backend API")).findByText("연결 실패")).toBeInTheDocument();
    expect(await screen.findAllByText(/서버에 연결할 수 없습니다/)).not.toHaveLength(0);
    expect(within(screen.getByTestId("status-FastAPI AI Server")).getByText("확인 불가")).toBeInTheDocument();
  });

  it("AI 서버가 사용 불가하고 필수 의존성이 down이면 그 상태를 그대로 표시한다", async () => {
    const client = createApiClient({
      baseUrl: "http://api.test/api/v1",
      fetchImpl: routeFetch({
        ...healthyRoutes,
        "/health/ai": () => json({ status: "unavailable", service: "remove-ai-server" }, 503),
        "/health/ready": () =>
          json(
            {
              status: "not_ready",
              service: "remove-backend",
              timestamp: "2026-12-28T00:00:00Z",
              checks: [
                { name: "postgres", status: "down", required: true, latencyMs: 1500, reason: "TIMEOUT" },
                { name: "redis", status: "up", required: true, latencyMs: 1 },
                { name: "aiServer", status: "down", required: false, latencyMs: 2, reason: "CONNECTION_FAILED" },
              ],
              notChecked: [],
            },
            503,
          ),
      }) as unknown as typeof fetch,
    });
    renderWithClient(<DevStatusPanel client={client} />);

    expect(await within(screen.getByTestId("status-FastAPI AI Server")).findByText("사용 불가")).toBeInTheDocument();
    expect(await within(screen.getByTestId("status-Backend Readiness")).findByText("준비 안 됨")).toBeInTheDocument();
    expect(screen.getByText("down · TIMEOUT")).toBeInTheDocument();
  });

  it("새로고침 버튼은 상태를 다시 요청한다", async () => {
    const fetchImpl = routeFetch(healthyRoutes);
    const client = createApiClient({ baseUrl: "http://api.test/api/v1", fetchImpl: fetchImpl as unknown as typeof fetch });
    renderWithClient(<DevStatusPanel client={client} />);
    await within(screen.getByTestId("status-Backend API")).findByText("정상");
    const before = fetchImpl.mock.calls.length;

    await userEvent.click(screen.getByRole("button", { name: "연결 상태 새로고침" }));
    await screen.findByRole("button", { name: "연결 상태 새로고침" });

    expect(fetchImpl.mock.calls.length).toBeGreaterThanOrEqual(before + 3);
  });
});
