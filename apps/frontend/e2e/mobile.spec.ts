import { expect, test } from "@playwright/test";
import { useDemoMode } from "./demo";

// 시연 모드 시나리오: 보호 화면을 직접 여는 테스트는 데모 세션이 필요하다(실제 인증은 auth.spec.ts)
test.beforeEach(async ({ page }) => useDemoMode(page, "PATIENT"));

test.describe("모바일 (390px)", () => {
  test("공개 헤더 메뉴 버튼과 Drawer 접근성", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "메뉴 열기" }).click();
    const drawer = page.getByRole("dialog", { name: "RE:MOVE 메뉴" });
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });

  test("환자 하단 내비게이션 + 더보기 Drawer", async ({ page }) => {
    await page.goto("/patient");
    const nav = page.getByRole("navigation", { name: "주요 메뉴" });
    await expect(nav).toBeVisible();
    await nav.getByRole("link", { name: "기록" }).click();
    await expect(page).toHaveURL(/\/patient\/history/);
    await expect(nav.getByRole("link", { name: "기록" })).toHaveAttribute("aria-current", "page");
    await nav.getByRole("button", { name: "더보기" }).click();
    const drawer = page.getByRole("dialog", { name: "환자 메뉴" });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("link", { name: "분석 리포트" }).click();
    await expect(page).toHaveURL(/\/patient\/reports/);
    await expect(drawer).toBeHidden();
  });

  test("치료사 환자 목록은 모바일 목록으로 전환되고 가로 스크롤이 없다", async ({ page }) => {
    await page.goto("/therapist/patients");
    await expect(page.getByRole("list", { name: "담당 환자 목록" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("상담 기록은 좁은 화면에서 탭 레이아웃으로 전환된다", async ({ page }) => {
    await page.goto("/therapist/consultations/0de30000-0000-7000-800b-000000000001");
    await expect(page.getByRole("tablist", { name: "상담 기록 영역" })).toBeVisible();
    await page.getByRole("tab", { name: /치료 일지/ }).click();
    await expect(page.getByRole("heading", { name: "AI 치료 일지 (SOAP)" })).toBeVisible();
  });
});
