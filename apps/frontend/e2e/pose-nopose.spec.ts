import { expect, test } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_WEB_PORT } from "./env";
import { poseFixtureAvailable } from "./pose-camera-fixture";

/**
 * STEP 08 미검출 시나리오 — 실제 모델 + 사람이 없는 가짜 카메라 화면.
 * 사람이 없으면 NO_POSE로 표시하고 이전 좌표·합성 좌표를 그리지 않는다.
 */
test.skip(!poseFixtureAvailable(), "가짜 카메라 입력 없음 — yarn setup:pose-models 후 E2E 실행");

test("사람이 없는 화면 → 'NO_POSE', 관절을 그리지 않고 안내 문구 표시", async ({ page }) => {
  await page.goto("/login");
  await page.locator("#email").fill("patient02.demo@example.test");
  await page.locator("#password").fill(E2E_DEMO_PASSWORD);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  const csrf = decodeURIComponent((await page.context().cookies()).find((c) => c.name === "remove_csrf")?.value ?? "");
  for (const consentType of ["CAMERA", "AI_PROCESSING"]) {
    const r = await page.request.post(`http://localhost:${E2E_API_PORT}/api/v1/patients/me/consents`, {
      headers: { "x-csrf-token": csrf, origin: `http://localhost:${E2E_WEB_PORT}`, "content-type": "application/json" },
      data: { consentType, policyVersion: "step08-pose-2026-12" },
    });
    expect(r.status()).toBe(201);
  }
  await page.goto("/patient/analysis/pose");
  await page.getByRole("switch", { name: /Landmark Inspector/ }).click();
  await page.getByRole("button", { name: "카메라 시작" }).click();
  await expect(page.getByTestId("pose-tracking")).toHaveAttribute("data-state", "NO_POSE", { timeout: 120_000 });
  await expect(page.getByTestId("pose-guidance")).toBeVisible();
  await expect(page.getByText("이 프레임에서 사람이 감지되지 않았습니다.")).toBeVisible();
  const painted = await page.getByTestId("pose-canvas").evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) n++;
    return n;
  });
  expect(painted).toBe(0);
  if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/06-no-pose.png`, fullPage: true });
});
