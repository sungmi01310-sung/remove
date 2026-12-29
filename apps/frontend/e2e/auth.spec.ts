import { expect, test, type Page } from "@playwright/test";
import { E2E_DEMO_PASSWORD } from "./env";

/**
 * 실제 인증 E2E: Next.js(3100) ↔ NestJS(4100) ↔ PostgreSQL(remove_test, Seed 데모 계정).
 * 데모 세션을 설정하지 않으므로 모든 보호 화면이 실제 로그인을 요구한다.
 */
async function login(page: Page, email: string, path = "/login") {
  await page.goto(path);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(E2E_DEMO_PASSWORD);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  // 로그인 완료(역할 화면으로 이동)까지 기다린다
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

test.describe("실제 인증 (DB 연동)", () => {
  test("환자: 로그인 → /patient, 새로고침 후 상태 복원, 치료사·관리자 화면 차단, 로그아웃", async ({ page }) => {
    await login(page, "patient01.demo@example.test");
    await expect(page).toHaveURL(/\/patient$/);
    await expect(page.getByText("실제 계정으로 로그인됨")).toBeVisible();
    await expect(page.getByTestId("topbar-user-name")).toHaveText("가상 환자 01");

    // 토큰은 JS에서 읽을 수 없다(HttpOnly), CSRF 값만 읽힌다
    const visible = await page.evaluate(() => document.cookie);
    expect(visible).not.toContain("remove_at=");
    expect(visible).not.toContain("remove_rt=");
    expect(visible).toContain("remove_csrf=");
    const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    expect(storage).not.toMatch(/eyJ|remove_rt/);

    await page.reload();
    await expect(page.getByTestId("topbar-user-name")).toHaveText("가상 환자 01");

    await page.goto("/patient/profile");
    await expect(page.getByText("DEMO-P-001")).toBeVisible(); // GET /patients/me (실제 DB)

    await page.goto("/therapist");
    await expect(page.getByRole("heading", { name: "접근 권한이 없습니다" })).toBeVisible();
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "접근 권한이 없습니다" })).toBeVisible();

    await page.goto("/patient");
    await page.getByRole("button", { name: "사용자 메뉴" }).click();
    await page.getByRole("menuitem", { name: "로그아웃" }).click();
    await expect(page).toHaveURL(/\/login\?loggedOut=1/);
    await expect(page.getByText("로그아웃되었습니다")).toBeVisible();
    await page.goto("/patient");
    await expect(page.getByRole("heading", { name: "로그인이 필요합니다" })).toBeVisible();
  });

  test("잘못된 비밀번호 → 공통 오류 메시지, 이동 없음", async ({ page }) => {
    await page.goto("/login");
    await page.locator("#email").fill("patient01.demo@example.test");
    await page.locator("#password").fill("definitely wrong password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await expect(page.getByText("이메일 또는 비밀번호를 확인해주세요.")).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("치료사: 로그인 → /therapist, 실제 담당 환자 목록, 세션 목록, 관리자 화면 차단", async ({ page }) => {
    await login(page, "therapist.demo@example.test");
    await expect(page).toHaveURL(/\/therapist$/);
    await page.goto("/therapist/patients");
    const assigned = page.getByTestId("assigned-patients");
    await expect(assigned).toContainText("가상 환자 01");
    await expect(assigned).toContainText("가상 환자 03");
    await expect(assigned).not.toContainText("가상 환자 04"); // 비담당
    await page.goto("/therapist/settings");
    await expect(page.getByText("현재 기기")).toBeVisible();
    await page.goto("/admin/users");
    await expect(page.getByRole("heading", { name: "접근 권한이 없습니다" })).toBeVisible();
  });

  test("비로그인 상태로 관리자 화면 → 로그인 안내 → next 경로로 복귀", async ({ page }) => {
    await page.goto("/admin/users");
    await expect(page.getByRole("heading", { name: "로그인이 필요합니다" })).toBeVisible();
    await page.getByRole("link", { name: "로그인", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fusers/);
    await page.locator("#email").fill("admin.demo@example.test");
    await page.locator("#password").fill(E2E_DEMO_PASSWORD);
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/users$/);
    await expect(page.getByRole("heading", { name: "기관 구성원" })).toBeVisible();
  });

  test("관리자 초대 → 신규 치료사 계정 생성 → 로그인하면 /therapist", async ({ page, browser }) => {
    const email = `e2e-invited-${Date.now()}@example.test`;
    await login(page, "admin.demo@example.test");
    await page.goto("/admin/users");
    await page.getByLabel("초대할 이메일").fill(email);
    await page.getByRole("button", { name: "초대 만들기" }).click();
    const link = (await page.locator("p.font-mono").filter({ hasText: "/invite#token=" }).textContent())!.trim();
    expect(link).toContain("/invite#token=");

    const ctx = await browser.newContext();
    const invitee = await ctx.newPage();
    await invitee.goto(link);
    await expect(invitee.getByText(email)).toBeVisible();
    await invitee.locator("#inv-name").fill("E2E 신규 치료사");
    await invitee.locator("#inv-pw").fill("invited therapist passphrase");
    await invitee.locator("#inv-pw2").fill("invited therapist passphrase");
    await invitee.getByRole("button", { name: "계정 만들고 초대 수락" }).click();
    await expect(invitee.getByText(/치료사로 등록되었습니다/)).toBeVisible();

    await invitee.goto("/login");
    await invitee.locator("#email").fill(email);
    await invitee.locator("#password").fill("invited therapist passphrase");
    await invitee.getByRole("button", { name: "로그인", exact: true }).click();
    await expect(invitee).toHaveURL(/\/therapist$/);
    await ctx.close();
  });

  test("다른 기기에서 모든 세션 종료 → 기존 화면에서 세션 만료 안내", async ({ page, browser }) => {
    await login(page, "patient02.demo@example.test");
    await expect(page).toHaveURL(/\/patient$/);

    const other = await browser.newContext();
    const p2 = await other.newPage();
    await login(p2, "patient02.demo@example.test");
    await p2.goto("/patient/settings");
    await p2.getByRole("button", { name: "모든 기기에서 로그아웃" }).click();
    await p2.getByRole("dialog").getByRole("button", { name: "모두 로그아웃" }).click();
    await expect(p2).toHaveURL(/\/login\?loggedOut=1/);
    await other.close();

    // 첫 기기: 클라이언트 이동 후 API 호출 → 401(세션 폐기) → 만료 안내
    await page.getByRole("link", { name: "설정" }).first().click();
    await expect(page.getByRole("heading", { name: "세션이 만료되었습니다" })).toBeVisible();
  });
});
