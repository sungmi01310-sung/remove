import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_WEB_PORT } from "./env";

/**
 * STEP 06 실제 업무 흐름 E2E: Next.js(3100) ↔ NestJS(4100, 고정 시각 2027-01-13 12:00 KST) ↔ PostgreSQL(remove_test).
 * global-setup이 매 실행마다 테스트 DB를 비우고 Seed하므로 각 시나리오는 Seed의 서로 다른 환자를 사용해 독립적으로 동작한다.
 * Seed 고정 ID(합성 데이터): 환자 01=…8004-00000000000b, 03=…d, 02=…c, 04=…e / 기관 B 계획 5
 */
const WEB = `http://localhost:${E2E_WEB_PORT}`;
const API = `http://localhost:${E2E_API_PORT}/api/v1`;
const pid = (n: number) => `0de30000-0000-7000-8004-${n.toString(16).padStart(12, "0")}`;
const planId = (n: number) => `0de30000-0000-7000-8009-${n.toString(16).padStart(12, "0")}`;

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(E2E_DEMO_PASSWORD);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

async function asUser(browser: Browser, email: string, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ baseURL: WEB, viewport, locale: "ko-KR", timezoneId: "Asia/Seoul" });
  const page = await ctx.newPage();
  await login(page, email);
  return { ctx, page };
}

test.describe("STEP 06 환자 관리 · 재활 (실제 DB)", () => {
  test("01 환자 등록(초대) → 수락 → 담당 치료사 배정 → 치료사 담당 목록에 표시", async ({ browser }) => {
    const code = `E2E-${Date.now().toString(36).toUpperCase()}`;
    const email = `e2e.patient.${Date.now()}@example.test`;
    const admin = await asUser(browser, "admin.demo@example.test");
    await admin.page.goto("/admin/patients");
    await admin.page.locator("#rp-email").fill(email);
    await admin.page.locator("#rp-name").fill("E2E 환자");
    await admin.page.locator("#rp-code").fill(code);
    await admin.page.getByRole("button", { name: "등록 초대" }).click();
    const link = (await admin.page.getByTestId("patient-invite-link").textContent())!.trim();
    expect(link).toContain("/invite#token=");
    await expect(admin.page.getByText(code).first()).toBeVisible(); // 등록 대기 목록

    // 새 환자가 초대 링크로 계정 생성
    const guest = await browser.newContext({ baseURL: WEB, locale: "ko-KR", timezoneId: "Asia/Seoul" });
    const gp = await guest.newPage();
    await gp.goto(link.replace(/^https?:\/\/[^/]+/, ""));
    await expect(gp.getByText("환자", { exact: true })).toBeVisible();
    await gp.locator("#inv-name").fill("E2E 환자");
    await gp.locator("#inv-pw").fill("e2e patient password value");
    await gp.locator("#inv-pw2").fill("e2e patient password value");
    await gp.getByRole("button", { name: "계정 만들고 초대 수락" }).click();
    await expect(gp.getByText(/환자로 등록되었습니다/)).toBeVisible();
    await guest.close();

    // 관리자: 운영 목록에서 찾아 담당 치료사 배정
    await admin.page.reload();
    await admin.page.getByRole("searchbox", { name: /검색/ }).fill(code);
    await admin.page.keyboard.press("Enter");
    const row = admin.page.getByTestId("admin-patient-table").getByRole("row", { name: new RegExp(code) });
    await expect(row.getByText("미배정")).toBeVisible();
    await row.getByRole("button", { name: /관리/ }).click();
    const drawer = admin.page.getByTestId("admin-patient-drawer");
    const value = await drawer.locator("#as-therapist option", { hasText: "데모 치료사 A1" }).getAttribute("value");
    await drawer.locator("#as-therapist").selectOption(value!);
    await drawer.getByTestId("assign-therapist").click();
    await expect(admin.page.getByText("담당 치료사를 배정했습니다")).toBeVisible();
    await expect(drawer.getByText("현재")).toBeVisible();
    await admin.ctx.close();

    const therapist = await asUser(browser, "therapist.demo@example.test");
    await therapist.page.goto("/therapist/patients");
    await expect(therapist.page.getByTestId("patient-table").getByText(code)).toBeVisible();
    await therapist.ctx.close();
  });

  test("02 치료사: 초기 평가 → 재활 목표 → 프로그램 작성(운동 선택·일정) → 활성화 → 실제 일정 조회", async ({ browser }) => {
    const { ctx, page } = await asUser(browser, "therapist.demo@example.test");
    await page.goto(`/therapist/patients/${pid(13)}`);
    await expect(page.getByTestId("patient-name")).toHaveText("가상 환자 03");

    await page.getByRole("tab", { name: "초기 평가" }).click();
    await page.getByRole("button", { name: "평가 작성" }).click();
    await page.locator("#as-date").fill("2027-01-13");
    await page.locator("#as-complaint").fill("E2E 환자 진술: 계단에서 불편(가상)");
    await page.locator("#as-observed").fill("E2E 치료사 관찰: 일어설 때 손 지지(가상)");
    await page.getByTestId("assessment-finalize").click();
    await expect(page.getByText("평가를 완료했습니다")).toBeVisible();
    await expect(page.getByText("E2E 치료사 관찰: 일어설 때 손 지지(가상)")).toBeVisible();

    await page.getByRole("tab", { name: "재활 목표" }).click();
    await page.locator("#goal-title").fill("E2E 목표: 손 지지 없이 일어서기");
    await page.getByRole("button", { name: "등록", exact: true }).click();
    await expect(page.getByRole("cell", { name: "E2E 목표: 손 지지 없이 일어서기" })).toBeVisible();

    await page.getByTestId("create-plan-link").click();
    await expect(page.getByTestId("plan-builder")).toBeVisible();
    await page.locator("#pb-title").fill("E2E 재활 프로그램");
    await page.locator("#pb-start").fill("2027-01-13");
    await page.locator("#pb-end").fill("2027-01-31");
    await page.getByRole("checkbox", { name: "E2E 목표: 손 지지 없이 일어서기" }).check();
    await page.getByTestId("builder-next").click();
    await page.getByRole("button", { name: /\[DEMO\] 브리지 추가/ }).click();
    await page.getByRole("button", { name: /\[DEMO\] 발뒤꿈치 들기 추가/ }).click();
    await page.getByTestId("builder-next").click();
    await expect(page.getByTestId("plan-item")).toHaveCount(2);
    await page.getByTestId("builder-next").click();
    await expect(page.getByTestId("schedule-preview")).toBeVisible();
    await page.getByTestId("builder-activate").click();

    await page.waitForURL(/\/therapist\/plans\//);
    const detail = page.getByTestId("plan-detail");
    await expect(detail.getByText("진행 중").first()).toBeVisible();
    await expect(detail.getByText("v1").first()).toBeVisible();
    await expect(page.getByTestId("plan-versions")).toContainText("최초 활성화");
    // 실제 DB 일정: 2027-01-13 ~ 01-31 매일 = 19건
    const id = page.url().split("/").pop()!;
    const res = await page.request.get(`${API}/rehab-plans/${id}`);
    expect((await res.json()).data.scheduleSummary.total).toBe(19);
    await ctx.close();
  });

  test.describe("모바일 환자 화면", () => {
    test("03 환자: 내 프로그램 → 오늘의 운동 → 세션 시작 → 수동 기록 → 완료 → 상태 기록 → 이행률 변경", async ({ browser }) => {
      const { ctx, page } = await asUser(browser, "patient01.demo@example.test", { width: 390, height: 844 });
      await page.goto("/patient/progress");
      const before = (await page.getByTestId("completion-rate").textContent())!.trim();

      await page.goto("/patient/rehab-plans");
      await expect(page.getByTestId("my-plans")).toContainText("[DEMO] 시연용 재활 계획");

      await page.goto("/patient/exercises");
      await expect(page.getByTestId("today-schedules")).toBeVisible();
      await page.getByTestId("start-session").click();
      await page.waitForURL(/\/patient\/exercises\/session\//);
      await expect(page.getByTestId("exercise-session")).toBeVisible();
      await page.getByTestId("save-performance").click();
      await expect(page.getByText("기록을 저장했습니다").first()).toBeVisible();
      await page.getByRole("button", { name: /다음 운동/ }).click();
      await page.getByTestId("save-performance").click();
      await expect(page.getByText("기록을 저장했습니다").first()).toBeVisible();
      await page.getByTestId("complete-session").click();

      await page.waitForURL(/\/patient\/progress\?checkin=1/);
      await page.locator("#ci-discomfort").fill("2");
      await page.locator("#ci-difficulty").fill("3");
      await page.getByTestId("save-check-in").click();
      await expect(page.getByText("상태를 기록했습니다")).toBeVisible();
      await expect(page.getByTestId("completion-rate")).not.toHaveText(before);
      // 새로고침 후에도 서버 데이터 유지
      await page.reload();
      await expect(page.getByTestId("completion-rate")).not.toHaveText(before);
      await page.goto("/patient/exercises");
      await expect(page.getByText("오늘 일정이 기록되었습니다")).toBeVisible();
      await ctx.close();
    });
  });

  test("04 치료사 피드백: 수행 기록·자기보고 확인 → 초안 → 공개 → 환자 화면에 표시", async ({ browser }) => {
    const text = `E2E 공개 피드백 ${Date.now()}`;
    const t = await asUser(browser, "therapist.demo@example.test");
    await t.page.goto(`/therapist/patients/${pid(11)}`);
    await t.page.getByRole("tab", { name: "운동 수행 기록" }).click();
    await expect(t.page.getByTestId("session-records")).toBeVisible();
    await expect(t.page.getByTestId("check-in-records")).toContainText("자기보고");
    await t.page.getByRole("tab", { name: "피드백" }).click();
    await t.page.locator("#fb-content").fill(text);
    await t.page.getByRole("button", { name: "초안 저장" }).click();
    const item = t.page.getByTestId("feedback-list").getByRole("listitem").filter({ hasText: text });
    await expect(item.getByText("공개 전 초안")).toBeVisible();

    // 공개 전에는 환자에게 보이지 않는다
    const p = await asUser(browser, "patient01.demo@example.test");
    const hidden = await p.page.request.get(`${API}/patients/me/feedback`);
    expect(JSON.stringify(await hidden.json())).not.toContain(text);

    await item.getByRole("button", { name: "환자에게 공개" }).click();
    await expect(item.getByText("환자 공개")).toBeVisible();
    await p.page.goto("/patient/progress");
    await expect(p.page.getByTestId("patient-feedback")).toContainText(text);
    await t.ctx.close();
    await p.ctx.close();
  });

  test("05 접근 권한: 다른 환자·비담당·다른 기관·관리자 임상 접근 차단(화면 + API)", async ({ browser }) => {
    const p = await asUser(browser, "patient01.demo@example.test");
    await p.page.goto(`/therapist/patients/${pid(12)}`);
    await expect(p.page.getByRole("heading", { name: "접근 권한이 없습니다" })).toBeVisible();
    expect((await p.page.request.get(`${API}/patients/${pid(12)}`)).status()).toBe(404);
    expect((await p.page.request.get(`${API}/patients/${pid(12)}/goals`)).status()).toBe(404);
    await p.ctx.close();

    const t = await asUser(browser, "therapist.demo@example.test");
    await t.page.goto(`/therapist/patients/${pid(14)}`); // 같은 기관 비담당(A2 담당)
    await expect(t.page.getByText("접근할 수 없는 정보입니다")).toBeVisible();
    await t.page.goto(`/therapist/plans/${planId(5)}`); // 기관 B 계획
    await expect(t.page.getByText("접근할 수 없는 정보입니다")).toBeVisible();
    expect((await t.page.request.get(`${API}/rehab-plans/${planId(5)}`)).status()).toBe(404);
    await t.ctx.close();

    const a = await asUser(browser, "admin.demo@example.test");
    await a.page.goto(`/therapist/patients/${pid(11)}`);
    await expect(a.page.getByRole("heading", { name: "접근 권한이 없습니다" })).toBeVisible();
    expect((await a.page.request.get(`${API}/patients/${pid(11)}`)).status()).toBe(404);
    expect((await a.page.request.get(`${API}/patients/${pid(11)}/clinical-assessments`)).status()).toBe(403);
    expect((await a.page.request.get(`${API}/patients/${pid(11)}/operational`)).status()).toBe(200);
    await a.ctx.close();
  });

  test("06 프로그램 변경 이력: 목표 수정 → v2, 과거 기록 목표 유지, 미래 일정만 새 버전 / 기관 전환 후 이전 데이터 미노출", async ({ browser }) => {
    const { ctx, page } = await asUser(browser, "therapist02.demo@example.test");
    await page.goto(`/therapist/plans/${planId(4)}`);
    await expect(page.getByTestId("plan-detail")).toContainText("3세트 × 12회");
    await page.getByTestId("plan-edit").click();
    await page.locator('[id^="ed-reps-"]').first().fill("15");
    await page.locator("#ed-reason").fill("E2E 목표 횟수 조정");
    await page.getByRole("button", { name: "저장" }).click();
    await expect(page.getByText("변경했습니다 (v2)")).toBeVisible();
    await expect(page.getByTestId("plan-detail")).toContainText("3세트 × 15회");
    await expect(page.getByTestId("plan-versions")).toContainText("E2E 목표 횟수 조정");

    // 과거 수행 기록의 목표는 당시 값(12회) 그대로
    await page.goto(`/therapist/patients/${pid(14)}`);
    await page.getByRole("tab", { name: "운동 수행 기록" }).click();
    await expect(page.getByTestId("session-records")).toContainText("목표 3세트 × 12회");
    await expect(page.getByTestId("session-records")).not.toContainText("목표 3세트 × 15회");
    // 미래 미수행 일정만 v2, 과거 일정은 v1 유지
    const future = (await (await page.request.get(`${API}/patients/${pid(14)}/schedules?from=2027-01-14&to=2027-01-20`)).json()).data;
    expect(future.length).toBeGreaterThan(0);
    expect(future.every((s: { planVersion: number }) => s.planVersion === 2)).toBe(true);
    const past = (await (await page.request.get(`${API}/patients/${pid(14)}/schedules?from=2027-01-06&to=2027-01-12`)).json()).data;
    expect(past.length).toBeGreaterThan(0);
    expect(past.every((s: { planVersion: number }) => s.planVersion === 1)).toBe(true);

    // 기관 전환: 기관 B 컨텍스트에서는 기관 A 환자가 보이지 않는다(캐시 초기화)
    await page.goto("/therapist/patients");
    await expect(page.getByTestId("patient-table")).toContainText("DEMO-P-004");
    await page.getByRole("button", { name: "사용자 메뉴" }).click();
    await page.getByRole("menuitem", { name: /Center B · 치료사\(으\)로 전환/ }).click();
    await expect(page.getByText("담당 중인 환자가 없습니다").first()).toBeVisible();
    // 화면에 보이는 요소 기준(이전 경로는 Next가 숨김 상태로 유지할 수 있음) + 서버 응답 기준 모두 확인
    await expect(page.getByText("DEMO-P-004").filter({ visible: true })).toHaveCount(0);
    const list = (await (await page.request.get(`${API}/patients`)).json()).data;
    expect(JSON.stringify(list)).not.toContain("DEMO-P-004");
    await ctx.close();
  });

  test("07 실제 모드: 미구현 AI 화면은 개발 예정 안내만, 시연 데이터·가짜 분석 결과 미표시 / 구현된 기록 화면은 실제 데이터", async ({ browser }) => {
    const p = await asUser(browser, "patient01.demo@example.test");
    for (const path of ["/patient/assessments/new", "/patient/assistant"]) {
      await p.page.goto(path);
      await expect(p.page.getByText(/실제 연동 미완료/)).toBeVisible();
      await expect(p.page.locator("main").getByText(/시연용|가상 데이터|시연 기준일/).filter({ visible: true })).toHaveCount(0);
    }
    // STEP 12에서 구현된 화면: 개발 예정 안내도 시연 데이터도 없어야 한다
    await p.page.goto("/patient/gait");
    await expect(p.page.getByRole("heading", { name: "AI 보행 분석" })).toBeVisible();
    await expect(p.page.getByText(/실제 연동 미완료/)).toHaveCount(0);
    await expect(p.page.locator("main").getByText(/시연용|가상 데이터|시연 기준일/).filter({ visible: true })).toHaveCount(0);
    // STEP 19에서 구현된 화면: 공개된 리포트만 보인다
    await p.page.goto("/patient/reports");
    await expect(p.page.locator("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(p.page.getByText(/실제 연동 미완료/)).toHaveCount(0);
    await expect(p.page.locator("main").getByText(/시연용|가상 데이터|시연 기준일/).filter({ visible: true })).toHaveCount(0);
    await p.page.goto("/patient/history");
    await expect(p.page.getByText("운동 수행 기록").first()).toBeVisible();
    await expect(p.page.getByText(/기록 완료/).first()).toBeVisible(); // Seed 실제 세션
    await p.ctx.close();
    const t = await asUser(browser, "therapist.demo@example.test");
    for (const path of ["/therapist/notes", "/therapist/consultations"]) {
      await t.page.goto(path);
      // STEP 14·15에서 구현된 화면: 실제 담당 환자를 골라 들어간다
      await expect(t.page.getByTestId("consultation-patient-picker").getByRole("link", { name: "상담 기록" }).first()).toBeVisible();
      await expect(t.page.getByText(/실제 연동 미완료|아직 연결되지 않았습니다/)).toHaveCount(0);
      await expect(t.page.locator("main").getByText(/시연용|가상 데이터|시연 기준일/).filter({ visible: true })).toHaveCount(0);
    }
    await t.ctx.close();
    const a = await asUser(browser, "admin.demo@example.test");
    await a.page.goto("/admin");
    await expect(a.page.getByTestId("operational-summary")).toBeVisible();
    await expect(a.page.getByText("최근 AI 작업")).toHaveCount(0); // 시연 패널 미표시
    await a.ctx.close();
  });
});
