import { expect, test } from "@playwright/test";
import { useDemoMode } from "./demo";

// 시연 모드 시나리오: 보호 화면을 직접 여는 테스트는 데모 세션이 필요하다(실제 인증은 auth.spec.ts)
test.beforeEach(async ({ page }) => useDemoMode(page, "PATIENT"));

test.describe("환자 데모 시나리오", () => {
  test("홈페이지 → 환자 데모 → 운동 계획 → AI 운동 분석 데모 → 수행 기록", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("재활은 이어집니다");
    await page.getByRole("link", { name: "서비스 체험하기" }).click();
    await expect(page).toHaveURL(/\/login#demo/);
    await page.getByRole("button", { name: /환자 데모/ }).click();

    await expect(page).toHaveURL(/\/patient$/);
    await expect(page.getByText("시연 모드").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "오늘 등록된 운동" })).toBeVisible();

    await page.getByRole("link", { name: "나의 재활 운동" }).first().click();
    await expect(page.getByRole("heading", { name: "나의 재활 운동", level: 1 })).toBeVisible();
    await page.getByRole("link", { name: "AI 운동 분석" }).first().click();

    await expect(page.getByRole("heading", { name: "AI 운동 분석", level: 1 })).toBeVisible();
    await expect(page.getByText("시연용 스켈레톤 · 카메라 미사용")).toBeVisible();
    const status = page.getByRole("status").filter({ hasText: /CREATED|IN_PROGRESS|PAUSED|COMPLETED/ }).first();
    await expect(status).toContainText("CREATED");

    await page.getByRole("button", { name: "세션 시작" }).click();
    await expect(status).toContainText("IN_PROGRESS");
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "일시 정지" }).click();
    await expect(status).toContainText("PAUSED (UI)");
    await page.getByRole("button", { name: "재개" }).click();
    await page.getByRole("button", { name: "세션 종료" }).click();
    await expect(status).toContainText("COMPLETED");
    await expect(page.getByRole("button", { name: /다시 하기/ })).toBeVisible();

    await page.getByRole("link", { name: "수행 기록" }).first().click();
    await expect(page.getByRole("heading", { name: "세션 목록" })).toBeVisible();
    await page.getByRole("combobox", { name: "상태", exact: true }).selectOption("FAILED");
    await expect(page.getByText("횟수 미확정").first()).toBeVisible();
  });

  test("AI 자세 분석: 권한 안내 → 측정 → 결과 (데모 상태 전이)", async ({ page }) => {
    await page.goto("/patient/assessments/new");
    await page.getByRole("button", { name: "카메라 시작" }).click();
    await expect(page.getByText("CAMERA_PERMISSION_REQUIRED")).toBeVisible();
    await page.getByRole("button", { name: "권한 안내 확인" }).click();
    const dialog = page.getByRole("dialog", { name: "카메라 사용 안내" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /시연 계속/ }).click();
    await expect(page.getByText("READY", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "측정 시작" }).click();
    await expect(page.getByText("CAPTURING", { exact: true })).toBeVisible();
    await expect(page.getByText("COMPLETED", { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { name: /관절 지표 상세/ })).toBeVisible();

    // 후면은 신뢰도 낮은 시연 결과 → LOW_CONFIDENCE
    await page.getByRole("tab", { name: "후면" }).click();
    await page.getByRole("button", { name: "측정 시작" }).click();
    await expect(page.getByText("LOW_CONFIDENCE", { exact: true })).toBeVisible({ timeout: 10_000 });
  });

  test("AI 정보 검색: 진단 요청은 제한되고 근거 응답은 출처를 보여 준다", async ({ page }) => {
    await page.goto("/patient/assistant");
    await page.getByRole("button", { name: "새 질문" }).click();
    await page.getByLabel("질문 입력").fill("제 어깨가 무슨 병인가요?");
    await page.getByRole("button", { name: "보내기" }).click();
    await expect(page.getByText("답변 제한")).toBeVisible();
    await page.getByLabel("질문 입력").fill("카메라를 어디에 두고 촬영해야 하나요?");
    await page.getByRole("button", { name: "보내기" }).click();
    await expect(page.getByText("승인 자료 근거").last()).toBeVisible();
    await expect(page.getByRole("heading", { name: /\[시연 자료\] 가정 운동 촬영 환경 안내/ }).first()).toBeVisible();
  });
});
