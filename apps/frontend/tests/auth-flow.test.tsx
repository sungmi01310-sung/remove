import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthSessionResponse } from "@remove/shared-types";
import { ApiError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { useDemoSession } from "@/stores/demo-session-store";

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/therapist",
  useSearchParams: () => new URLSearchParams(),
}));

const authApiMock = {
  me: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  switchOrganization: vi.fn(),
};
vi.mock("@/features/auth/api/auth.api", () => ({ authApi: authApiMock, authKeys: {} }));

const { LoginForm } = await import("@/features/auth/login-form");
const { AuthGate } = await import("@/features/auth/auth-gate");
const { ShellFrame } = await import("@/components/layout/shell-frame");
const { safeNext, useLogout, useSwitchOrganization } = await import("@/features/auth/hooks");

function session(role: "PATIENT" | "THERAPIST" | "ADMIN", orgName = "기관 A"): AuthSessionResponse {
  const m = { id: `m-${role}`, organizationId: "org-a", organizationName: orgName, role, status: "ACTIVE" as const, patientId: null, therapistId: null };
  return { user: { id: "u1", email: "u@example.test", name: "사용자", status: "ACTIVE" }, activeMembership: m, memberships: [m], session: { id: "s1", expiresAt: "2027-01-01T00:00:00Z" } };
}

let qc: QueryClient;
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  useAuthStore.setState({ status: "idle", user: null, activeMembership: null, memberships: [] });
  useDemoSession.setState({ role: null, enteredAt: null });
  vi.clearAllMocks();
});
afterEach(() => sessionStorage.clear());

describe("로그인", () => {
  it("성공 시 서버가 돌려준 활성 Membership 역할 화면으로 이동", async () => {
    authApiMock.login.mockResolvedValue(session("THERAPIST"));
    wrap(<LoginForm />);
    await userEvent.type(screen.getByLabelText(/이메일/), "t@example.test");
    await userEvent.type(screen.getByLabelText(/^비밀번호/, { selector: "input" }), "some password value");
    await userEvent.click(screen.getByRole("button", { name: "로그인" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/therapist"));
    expect(useAuthStore.getState().status).toBe("authenticated");
  });

  it("실패 시 공통 메시지를 보여 주고 이동하지 않는다", async () => {
    authApiMock.login.mockRejectedValue(new ApiError({ message: "x", code: "AUTH_INVALID_CREDENTIALS", status: 401, requestId: null }));
    wrap(<LoginForm />);
    await userEvent.type(screen.getByLabelText(/이메일/), "t@example.test");
    await userEvent.type(screen.getByLabelText(/^비밀번호/, { selector: "input" }), "wrong password here");
    await userEvent.click(screen.getByRole("button", { name: "로그인" }));
    expect(await screen.findByText("이메일 또는 비밀번호를 확인해주세요.")).toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("로그인 중 버튼 비활성화", async () => {
    let resolve!: (v: AuthSessionResponse) => void;
    authApiMock.login.mockReturnValue(new Promise((r) => (resolve = r)));
    wrap(<LoginForm />);
    await userEvent.type(screen.getByLabelText(/이메일/), "t@example.test");
    await userEvent.type(screen.getByLabelText(/^비밀번호/, { selector: "input" }), "some password value");
    await userEvent.click(screen.getByRole("button", { name: "로그인" }));
    expect(await screen.findByRole("button", { name: /로그인 중/ })).toBeDisabled();
    await act(async () => resolve(session("PATIENT")));
  });

  it("safeNext: 같은 역할 영역 내부 경로만 허용(오픈 리다이렉트·다른 역할 영역 차단)", () => {
    expect(safeNext("/patient/history", "PATIENT")).toBe("/patient/history");
    expect(safeNext("/admin", "PATIENT")).toBe("/patient");
    expect(safeNext("//evil.example", "THERAPIST")).toBe("/therapist");
    expect(safeNext("https://evil.example", "ADMIN")).toBe("/admin");
    expect(safeNext("/patients-fake", "PATIENT")).toBe("/patient");
  });
});

describe("AuthGate (화면 접근 UX)", () => {
  it("새로고침 후 /auth/me로 로그인 상태를 복원하고, 확인 전에는 보호 화면을 렌더링하지 않는다", async () => {
    let resolve!: (v: AuthSessionResponse) => void;
    authApiMock.me.mockReturnValue(new Promise((r) => (resolve = r)));
    wrap(<AuthGate role="THERAPIST"><p>보호 화면</p></AuthGate>);
    expect(screen.getByText("인증 확인 중")).toBeInTheDocument();
    expect(screen.queryByText("보호 화면")).not.toBeInTheDocument();
    await act(async () => resolve(session("THERAPIST")));
    expect(await screen.findByText("보호 화면")).toBeInTheDocument();
  });

  it("비로그인 → 로그인 필요 화면", async () => {
    authApiMock.me.mockRejectedValue(new ApiError({ message: "", code: "AUTH_UNAUTHORIZED", status: 401, requestId: null }));
    wrap(<AuthGate role="PATIENT"><p>보호 화면</p></AuthGate>);
    expect(await screen.findByRole("heading", { name: "로그인이 필요합니다" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "로그인" })).toHaveAttribute("href", "/login?next=%2Ftherapist");
  });

  it("역할 불일치(환자가 치료사 화면) → 권한 없음", async () => {
    authApiMock.me.mockResolvedValue(session("PATIENT"));
    wrap(<AuthGate role="THERAPIST"><p>보호 화면</p></AuthGate>);
    expect(await screen.findByRole("heading", { name: "접근 권한이 없습니다" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "내 화면으로 이동" })).toHaveAttribute("href", "/patient");
    expect(screen.queryByText("보호 화면")).not.toBeInTheDocument();
  });

  it("치료사가 관리자 화면 → 권한 없음", async () => {
    authApiMock.me.mockResolvedValue(session("THERAPIST"));
    wrap(<AuthGate role="ADMIN"><p>관리</p></AuthGate>);
    expect(await screen.findByRole("heading", { name: "접근 권한이 없습니다" })).toBeInTheDocument();
  });

  it("세션 만료 상태 → 세션 만료 안내", () => {
    useAuthStore.setState({ status: "expired" });
    wrap(<AuthGate role="PATIENT"><p>보호 화면</p></AuthGate>);
    expect(screen.getByRole("heading", { name: "세션이 만료되었습니다" })).toBeInTheDocument();
  });

  it("서버 연결 실패 → 다시 시도", async () => {
    authApiMock.me.mockRejectedValueOnce(new ApiError({ message: "", code: "NETWORK_ERROR", status: null, requestId: null }));
    wrap(<AuthGate role="PATIENT"><p>보호 화면</p></AuthGate>);
    expect(await screen.findByRole("heading", { name: "서버에 연결할 수 없습니다" })).toBeInTheDocument();
    authApiMock.me.mockResolvedValueOnce(session("PATIENT"));
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("보호 화면")).toBeInTheDocument();
  });
});

describe("시연 모드와 실제 인증 모드 분리", () => {
  it("데모 진입 상태에서는 인증 API를 호출하지 않고 시연 셸을 렌더링", async () => {
    useDemoSession.setState({ role: "THERAPIST", enteredAt: "2026-12-28T00:00:00Z" });
    wrap(<ShellFrame role="therapist" demoEnabled><p>내용</p></ShellFrame>);
    expect(await screen.findByText("내용")).toBeInTheDocument();
    expect(document.querySelector("[data-shell-mode='demo']")).not.toBeNull();
    expect(authApiMock.me).not.toHaveBeenCalled();
  });

  it("데모가 비활성화된 배포에서는 데모 상태가 있어도 실제 인증을 요구", async () => {
    useDemoSession.setState({ role: "THERAPIST", enteredAt: "2026-12-28T00:00:00Z" });
    authApiMock.me.mockRejectedValue(new ApiError({ message: "", code: "AUTH_UNAUTHORIZED", status: 401, requestId: null }));
    wrap(<ShellFrame role="therapist" demoEnabled={false}><p>내용</p></ShellFrame>);
    expect(await screen.findByRole("heading", { name: "로그인이 필요합니다" })).toBeInTheDocument();
  });

  it("로그인 성공 시 시연 세션을 종료한다", async () => {
    useDemoSession.setState({ role: "PATIENT", enteredAt: "x" });
    authApiMock.login.mockResolvedValue(session("PATIENT"));
    wrap(<LoginForm />);
    await userEvent.type(screen.getByLabelText(/이메일/), "p@example.test");
    await userEvent.type(screen.getByLabelText(/^비밀번호/, { selector: "input" }), "some password value");
    await userEvent.click(screen.getByRole("button", { name: "로그인" }));
    await waitFor(() => expect(useDemoSession.getState().role).toBeNull());
  });
});

function LogoutButton() {
  const m = useLogout();
  return <button onClick={() => m.mutate()}>로그아웃</button>;
}
function SwitchButton() {
  const m = useSwitchOrganization();
  return <button onClick={() => m.mutate("m-b")}>전환</button>;
}

describe("로그아웃 · 기관 전환 캐시 정리", () => {
  it("로그아웃 성공 → 사용자 상태·Query 캐시 초기화 후 로그인 화면", async () => {
    useAuthStore.getState().setSession(session("PATIENT"));
    qc.setQueryData(["care", "my-patient"], { secret: "환자 데이터" });
    authApiMock.logout.mockResolvedValue({ revoked: true });
    wrap(<LogoutButton />);
    await userEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?loggedOut=1"));
    expect(useAuthStore.getState().status).toBe("unauthenticated");
    expect(qc.getQueryData(["care", "my-patient"])).toBeUndefined();
  });

  it("로그아웃 API 실패 → 상태를 지우지 않는다(서버 세션이 남아 있으므로)", async () => {
    useAuthStore.getState().setSession(session("PATIENT"));
    authApiMock.logout.mockRejectedValue(new ApiError({ message: "", code: "NETWORK_ERROR", status: null, requestId: null }));
    wrap(<LogoutButton />);
    await userEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    await waitFor(() => expect(authApiMock.logout).toHaveBeenCalled());
    expect(useAuthStore.getState().status).toBe("authenticated");
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("기관 전환 → 이전 기관 캐시 제거, 새 기관 역할 홈으로 이동", async () => {
    useAuthStore.getState().setSession(session("THERAPIST", "기관 A"));
    qc.setQueryData(["org", "org-a", "members"], [{ name: "A 기관 사용자" }]);
    authApiMock.switchOrganization.mockResolvedValue(session("ADMIN", "기관 B"));
    wrap(<SwitchButton />);
    await userEvent.click(screen.getByRole("button", { name: "전환" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/admin"));
    expect(qc.getQueryData(["org", "org-a", "members"])).toBeUndefined();
    expect(useAuthStore.getState().activeMembership?.organizationName).toBe("기관 B");
  });
});
