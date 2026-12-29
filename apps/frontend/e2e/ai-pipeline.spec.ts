import { expect, test } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_WEB_PORT } from "./env";

/**
 * STEP 07 AI 작업 상태 화면 E2E (실제 NestJS + PostgreSQL).
 * - 기본: Worker·Redis 없이 작업 접수(PENDING) → 상태 표시 → 취소(CANCELLED) → 폴링 종료를 검증한다.
 * - E2E_PIPELINE_FULL=1 이고 Worker·Redis·FastAPI가 실행 중이면 완료(90°) 결과 표시까지 검증한다.
 */
async function login(page: import("@playwright/test").Page, email: string) {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(E2E_DEMO_PASSWORD);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

test.describe("STEP 07 AI 작업 상태 (실제 API)", () => {
  test("치료사: 파이프라인 점검 요청 → 접수 상태 → 취소 → 취소 완료, 미구현 엔진은 비활성 표시", async ({ page }) => {
    await login(page, "therapist.demo@example.test");
    await page.goto("/therapist/ai-jobs");
    await expect(page.getByRole("heading", { name: "AI 작업 상태", level: 1 })).toBeVisible();
    await expect(page.getByText("개발·테스트 전용 연결 점검")).toBeVisible();

    await page.getByRole("button", { name: "작업 요청" }).click();
    const tracker = page.getByLabel("작업 진행 단계");
    await expect(tracker).toBeVisible();
    // Worker가 없는 환경에서는 PENDING(접수)에 머무른다
    if (process.env.E2E_PIPELINE_FULL !== "1") {
      const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "작업 상태", level: 2 }) });
      await expect(panel).toContainText("접수");
      await page.getByRole("button", { name: "작업 취소" }).click();
      // 취소 후: 취소 버튼이 사라지고(종료 상태) 상태 배지가 '취소'로 바뀐다
      await expect(page.getByRole("button", { name: "작업 취소" })).toHaveCount(0);
      await expect(panel).toContainText("취소");
      await expect(panel).not.toContainText("접수");
      // 임의 진행률(%)을 표시하지 않는다
      await expect(panel).not.toContainText("%");
      // 최근 작업 목록에도 반영
      await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "내가 요청한 최근 작업" }) })).toContainText("취소");
    } else {
      await expect(page.getByText("완료", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("cell", { name: "ANGLE_BETWEEN_VECTORS" })).toBeVisible();
      await expect(page.getByRole("cell", { name: "90" })).toBeVisible();
      await expect(page.getByText("합성 테스트 결과")).toBeVisible();
    }
  });

  test("환자 역할은 파이프라인 점검을 요청할 수 없다(403)", async ({ page, context }) => {
    await login(page, "patient01.demo@example.test");
    const csrf = (await context.cookies()).find((c) => c.name === "remove_csrf")?.value ?? "";
    const res = await page.request.post(`http://localhost:${E2E_API_PORT}/api/v1/dev/ai/pipeline-check`, {
      headers: { "x-csrf-token": decodeURIComponent(csrf), origin: `http://localhost:${E2E_WEB_PORT}`, "content-type": "application/json" },
      data: { points: [[1, 0], [0, 0], [0, 1]] },
    });
    expect(res.status()).toBe(403);
  });
});
