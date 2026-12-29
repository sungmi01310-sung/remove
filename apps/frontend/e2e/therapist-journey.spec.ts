import { expect, test } from "@playwright/test";
import { useDemoMode } from "./demo";

// 시연 모드 시나리오: 보호 화면을 직접 여는 테스트는 데모 세션이 필요하다(실제 인증은 auth.spec.ts)
test.beforeEach(async ({ page }) => useDemoMode(page, "THERAPIST"));

test.describe("치료사 데모 시나리오", () => {
  test("홈페이지 → 치료사 데모 → 환자 검색 → 환자 상세 → AI 치료 일지 검토·승인", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "체험하기" }).first().click();
    await page.getByRole("button", { name: /치료사 데모/ }).click();
    await expect(page).toHaveURL(/\/therapist$/);
    await expect(page.getByText("시연용 가상 수치").first()).toBeVisible();

    await page.getByRole("link", { name: "환자 관리" }).first().click();
    await page.getByRole("searchbox", { name: /환자 코드·가명·프로그램 검색/ }).fill("DEMO-P-001");
    const table = page.getByRole("region", { name: "담당 환자 표" });
    await expect(table.getByRole("row")).toHaveCount(2);
    await table.getByRole("link", { name: /상세보기/ }).click();

    await expect(page.getByRole("heading", { name: "가상 환자 01", level: 1 })).toBeVisible();
    await page.getByRole("tab", { name: "자세 측정" }).click();
    await expect(page.getByRole("heading", { name: /정면 측정/ })).toBeVisible();
    await page.getByRole("tab", { name: "상담 및 치료 일지" }).click();
    await page.getByRole("link", { name: /CS-DEMO-0001/ }).click();

    await expect(page.getByRole("heading", { name: "AI 상담 기록", level: 1 })).toBeVisible();
    await expect(page.getByText(/AI 초안 · 치료사 검토 전/).first()).toBeVisible();
    // 근거 칩 → 원문 강조
    await page.getByRole("button", { name: /원문 근거 2번 구간/ }).first().click();
    await expect(page.getByText("근거 구간").first()).toBeVisible();

    await page.getByRole("button", { name: "승인", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "치료 일지를 승인할까요?" });
    await dialog.getByRole("button", { name: "승인" }).click();
    await expect(page.getByText("✓ 치료사 승인 기록")).toBeVisible();
    await expect(page.getByText("치료사 확인 후 승인")).toBeVisible();
  });

  test("재활 계획 등록: 필수값·날짜 검증과 운동 순서 변경", async ({ page }) => {
    await page.goto("/therapist/plans/new");
    await page.locator("#endDate").fill("2027-01-01");
    await page.getByRole("button", { name: "임시 저장" }).click();
    await expect(page.getByText("입력 내용을 확인하세요")).toBeVisible();
    await expect(page.locator("#patientId-error")).toContainText("환자를 선택하세요");
    await expect(page.getByText(/종료일은 시작일과 같거나 이후여야 합니다/)).toBeVisible();

    await page.locator("#patientId").selectOption({ label: "DEMO-P-002 · 가상 환자 02" });
    await page.locator("#title").fill("E2E 시연 계획");
    await page.locator("#endDate").fill("2027-02-01");
    await page.locator("#items-0-tpl").selectOption({ label: "팔꿈치 굽힘 동작 (반복 횟수)" });
    await page.getByRole("button", { name: "운동 추가" }).click();
    await page.locator("#items-1-tpl").selectOption({ label: "한 발 서기 (유지 시간)" });
    await page.getByRole("button", { name: "2번 운동 위로 이동" }).click();
    await expect(page.locator("section[aria-labelledby=plan-items] ol > li").first()).toContainText("한 발 서기");

    await page.getByRole("button", { name: "활성화" }).click();
    await page.getByRole("dialog", { name: "계획을 활성화할까요?" }).getByRole("button", { name: "활성화" }).click();
    await expect(page).toHaveURL(/\/therapist\/plans$/);
    await expect(page.getByText("E2E 시연 계획")).toBeVisible();
    await expect(page.getByText("이번 시연에서 저장")).toBeVisible();
  });

  test("관리자: 실패한 AI 작업 필터와 상세", async ({ page }) => {
    await page.goto("/admin/ai-jobs");
    await page.getByRole("combobox", { name: "상태", exact: true }).selectOption("FAILED");
    await expect(page.getByText("2건")).toBeVisible();
    await page.getByRole("button", { name: /상세보기/ }).first().click();
    await expect(page.getByRole("dialog", { name: "AI 작업 상세" })).toContainText("AUDIO_DECODE_FAILED");
  });
});
