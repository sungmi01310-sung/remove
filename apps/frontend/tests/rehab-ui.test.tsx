import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";

const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/patient", useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }));

const api = {
  today: vi.fn(),
  startSession: vi.fn(),
  skipSchedule: vi.fn(),
  therapistPatients: vi.fn(),
};
vi.mock("@/features/rehab/api", async (orig) => ({ ...(await orig<typeof import("@/features/rehab/api")>()), rehabApi: api }));

const { QueryState, MutationError } = await import("@/features/rehab/common");
const { TodayReal } = await import("@/features/rehab/patient/today-real");
const { PatientListReal } = await import("@/features/rehab/therapist/patient-list-real");
const { rk } = await import("@/features/rehab/api");
const { targetText, weekdayLabel } = await import("@/features/rehab/labels");

let qc: QueryClient;
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const m = { id: "m1", organizationId: "org-a", organizationName: "기관 A", role: "PATIENT" as const, status: "ACTIVE" as const, patientId: "p1", therapistId: null };
  useAuthStore.setState({ status: "authenticated", user: { id: "u1", email: "u@example.test", name: "환자", status: "ACTIVE" }, activeMembership: m, memberships: [m] });
  vi.clearAllMocks();
});

const schedule = (status = "SCHEDULED") => ({
  id: "s1", rehabPlanId: "plan1", rehabPlanVersionId: "v1", planTitle: "테스트 프로그램", planVersion: 1, scheduledDate: "2027-01-13", timezone: "Asia/Seoul", status, overdue: false,
  exercises: [{ itemId: "i1", orderIndex: 0, exerciseVersionId: "e1", title: "의자에서 일어서기", targetType: "REPETITION", targetSets: 2, targetRepetitions: 10, targetDurationSeconds: null, restDurationSeconds: 30, scheduleDays: [1, 2, 3, 4, 5, 6, 7], therapistInstruction: null }],
  activeSessionId: null, startedAt: null, completedAt: null, skippedAt: null,
});

describe("조회 상태 구분(QueryState) — 실패 시 Mock으로 대체하지 않음", () => {
  function Probe({ fn, empty = false }: { fn: () => Promise<string[]>; empty?: boolean }) {
    const q = useQuery({ queryKey: ["probe", String(empty)], queryFn: fn });
    return <QueryState query={q} isEmpty={(d) => d.length === 0} empty={{ title: "데이터 없음" }}>{(d) => <p>{d.join(",")}</p>}</QueryState>;
  }
  it("404는 접근 불가 안내, 네트워크 오류는 재시도 버튼, 빈 목록은 빈 상태", async () => {
    const { unmount } = wrap(<Probe fn={() => Promise.reject(new ApiError({ message: "x", code: "RESOURCE_NOT_FOUND", status: 404, requestId: null }))} />);
    expect(await screen.findByText("접근할 수 없는 정보입니다")).toBeInTheDocument();
    unmount();
    const r2 = wrap(<Probe fn={() => Promise.reject(new ApiError({ message: "연결 실패", code: "NETWORK_ERROR", status: null, requestId: null }))} />);
    expect(await screen.findByText("서버에 연결할 수 없습니다")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeInTheDocument();
    r2.unmount();
    wrap(<Probe fn={() => Promise.resolve([])} empty />);
    expect(await screen.findByText("데이터 없음")).toBeInTheDocument();
  });

  it("409 동시 수정은 최신 내용 불러오기 안내, 활성화 조건 상세는 문장으로 표시", async () => {
    const reload = vi.fn();
    const { unmount } = render(<MutationError error={new ApiError({ message: "x", code: "REHAB_PLAN_VERSION_CONFLICT", status: 409, requestId: null })} onReload={reload} />);
    await userEvent.click(screen.getByRole("button", { name: "최신 내용 불러오기" }));
    expect(reload).toHaveBeenCalled();
    unmount();
    render(<MutationError error={new ApiError({ message: "조건 미충족", code: "REHAB_PLAN_NOT_READY", status: 422, requestId: null, details: [{ field: "exercises", reason: "empty" }] })} />);
    expect(screen.getByText("운동 항목을 하나 이상 추가해주세요.")).toBeInTheDocument();
  });
});

describe("오늘의 운동", () => {
  it("프로그램이 없으면 대기 상태, 오늘 일정이 없으면 일정 없음 상태", async () => {
    api.today.mockResolvedValueOnce({ date: "2027-01-13", timezone: "Asia/Seoul", schedules: [], state: "WAITING_FOR_PLAN" });
    const { unmount } = wrap(<TodayReal />);
    expect(await screen.findByText("담당 치료사가 프로그램을 준비 중입니다")).toBeInTheDocument();
    unmount();
    qc.clear();
    api.today.mockResolvedValueOnce({ date: "2027-01-13", timezone: "Asia/Seoul", schedules: [], state: "NO_SCHEDULE_TODAY" });
    wrap(<TodayReal />);
    expect(await screen.findByText(/예정된 운동이 없습니다/)).toBeInTheDocument();
  });

  it("운동 시작: 같은 멱등성 키로 요청하고 서버 응답 후 세션 화면으로 이동(중복 클릭 방지)", async () => {
    api.today.mockResolvedValue({ date: "2027-01-13", timezone: "Asia/Seoul", schedules: [schedule()], state: "HAS_SCHEDULE" });
    let resolve!: (v: unknown) => void;
    api.startSession.mockImplementation(() => new Promise((r) => (resolve = r)));
    wrap(<TodayReal />);
    const btn = await screen.findByTestId("start-session");
    await userEvent.click(btn);
    expect(btn).toBeDisabled();
    expect(api.startSession).toHaveBeenCalledTimes(1);
    const key = api.startSession.mock.calls[0]![1] as string;
    expect(key.length).toBeGreaterThanOrEqual(16);
    resolve({ id: "sess-1" });
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/patient/exercises/session/sess-1"));
  });
});

describe("담당 환자 목록", () => {
  it("서버 페이지네이션·검색 조건을 API에 전달하고, 결과가 없으면 빈 상태", async () => {
    api.therapistPatients.mockResolvedValue({ items: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } });
    wrap(<PatientListReal />);
    expect(await screen.findByText("담당 중인 환자가 없습니다")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("searchbox", { name: /검색/ }), "DEMO-P{Enter}");
    await waitFor(() => expect(api.therapistPatients).toHaveBeenLastCalledWith(expect.objectContaining({ search: "DEMO-P", page: 1, limit: 20 })));
    expect(await screen.findByText("조건에 맞는 담당 환자가 없습니다")).toBeInTheDocument();
  });
});

describe("표시 규칙", () => {
  it("Query Key에 기관 ID가 포함된다(기관 전환 시 캐시 혼입 방지)", () => {
    expect(rk.patients("org-a", { page: 1 })).toEqual(["patients", "org-a", { page: 1 }]);
    expect(rk.plan("org-b", "x")[1]).toBe("org-b");
  });
  it("목표·요일 표기", () => {
    expect(targetText({ targetType: "REPETITION", targetSets: 2, targetRepetitions: 10, targetDurationSeconds: null })).toBe("2세트 × 10회");
    expect(targetText({ targetType: "DURATION", targetSets: null, targetRepetitions: null, targetDurationSeconds: 30 })).toBe("30초");
    expect(weekdayLabel([1, 3, 5])).toBe("월·수·금");
    expect(weekdayLabel([1, 2, 3, 4, 5, 6, 7])).toBe("매일");
  });
});
