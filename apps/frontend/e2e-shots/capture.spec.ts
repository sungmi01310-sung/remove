import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD } from "../e2e/env";

/** STEP 06 실제 API 연결 화면 캡처 → docs/assets/step06/*.png (합성 데이터, 비밀번호·토큰 미노출) */
const OUT = path.resolve(__dirname, "..", "..", "..", "docs", "assets", "step06");
const pid = (n: number) => `0de30000-0000-7000-8004-${n.toString(16).padStart(12, "0")}`;
const plan = (n: number) => `0de30000-0000-7000-8009-${n.toString(16).padStart(12, "0")}`;
/** 전체 페이지는 창 높이를 문서 높이에 맞춘 뒤 촬영(고정 헤더·사이드바가 중간에 겹쳐 찍히지 않도록) */
async function shot(page: Page, name: string, fullPage = false) {
  const vp = page.viewportSize()!;
  if (fullPage) {
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: vp.width, height: Math.min(Math.max(h, vp.height), 3200) });
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  if (fullPage) await page.setViewportSize(vp);
}

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(E2E_DEMO_PASSWORD);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}
const settle = (page: Page) => page.waitForLoadState("networkidle");

test.setTimeout(240_000);

test("STEP 06 화면 캡처", async ({ browser }) => {
  fs.mkdirSync(OUT, { recursive: true });
  const therapist = await (await browser.newContext({ baseURL: "http://localhost:3100", viewport: { width: 1440, height: 900 } })).newPage();
  await login(therapist, "therapist.demo@example.test");
  await therapist.goto("/therapist");
  await expect(therapist.getByTestId("therapist-dashboard")).toBeVisible();
  await settle(therapist);
  await shot(therapist, "01-therapist-dashboard", true);
  await therapist.goto("/therapist/patients");
  await expect(therapist.getByTestId("patient-table")).toBeVisible();
  await shot(therapist, "02-patient-list");
  await therapist.goto(`/therapist/patients/${pid(11)}`);
  await expect(therapist.getByTestId("patient-name")).toBeVisible();
  await settle(therapist);
  await shot(therapist, "03-patient-detail");
  await therapist.getByRole("tab", { name: "초기 평가" }).click();
  await therapist.getByRole("button", { name: "평가 작성" }).click();
  await therapist.locator("#as-complaint").fill("[DEMO] 오래 걸으면 무릎 안쪽이 뻐근하다고 말함(가상)");
  await therapist.locator("#as-observed").fill("[DEMO] 계단 내려갈 때 난간 사용(치료사 관찰, 가상)");
  await shot(therapist, "04-initial-assessment", true);
  await therapist.getByRole("tab", { name: "활동 타임라인" }).click();
  await expect(therapist.getByTestId("timeline")).toBeVisible();
  await shot(therapist, "12-patient-timeline", true);
  await therapist.getByRole("tab", { name: "피드백" }).click();
  await expect(therapist.getByTestId("feedback-list")).toBeVisible();
  await shot(therapist, "13-therapist-feedback", true);
  await therapist.goto(`/therapist/patients/${pid(13)}/plans/new`);
  await therapist.locator("#pb-title").fill("[DEMO] 하지 근력 프로그램");
  await therapist.locator("#pb-start").fill("2027-01-13");
  await therapist.locator("#pb-end").fill("2027-02-09");
  await therapist.getByTestId("builder-next").click();
  await therapist.getByRole("button", { name: /\[DEMO\] 의자에서 일어서기 추가/ }).click();
  await therapist.getByRole("button", { name: /\[DEMO\] 발뒤꿈치 들기 추가/ }).click();
  await therapist.getByTestId("builder-next").click();
  await shot(therapist, "05-rehab-plan-builder", true);
  await therapist.goto("/therapist/exercises");
  await expect(therapist.getByTestId("exercise-table")).toBeVisible();
  await shot(therapist, "06-exercise-library", true);
  await therapist.goto(`/therapist/plans/${plan(1)}`);
  await expect(therapist.getByTestId("plan-versions")).toBeVisible();
  await settle(therapist);
  await shot(therapist, "07-rehab-plan-detail", true);

  const patient = await (await browser.newContext({ baseURL: "http://localhost:3100", viewport: { width: 1280, height: 900 } })).newPage();
  await login(patient, "patient01.demo@example.test");
  await patient.goto("/patient");
  await expect(patient.getByTestId("patient-home")).toBeVisible();
  await settle(patient);
  await shot(patient, "08-patient-dashboard", true);
  await patient.goto("/patient/exercises");
  await expect(patient.getByTestId("today-schedules")).toBeVisible();
  await shot(patient, "09-today-exercise", true);
  await patient.getByTestId("start-session").click();
  await patient.waitForURL(/session/);
  await expect(patient.getByTestId("exercise-session")).toBeVisible();
  await shot(patient, "10-exercise-session", true);
  await patient.goto("/patient/progress");
  await expect(patient.getByTestId("adherence")).toBeVisible();
  await settle(patient);
  await shot(patient, "11-rehabilitation-progress", true);

  const admin = await (await browser.newContext({ baseURL: "http://localhost:3100", viewport: { width: 1440, height: 900 } })).newPage();
  await login(admin, "admin.demo@example.test");
  await admin.goto("/admin/patients");
  const row = admin.getByTestId("admin-patient-table").getByRole("row", { name: /DEMO-P-003/ });
  await row.getByRole("button", { name: /관리/ }).click();
  await expect(admin.getByTestId("admin-patient-drawer")).toBeVisible();
  await settle(admin);
  await shot(admin, "14-admin-care-assignment");

  await admin.goto(`http://localhost:${E2E_API_PORT}/api/docs`);
  await admin.getByText("Rehabilitation Plans").first().waitFor();
  await admin.getByText("Rehabilitation Plans").first().scrollIntoViewIfNeeded();
  await shot(admin, "15-swagger-api");

  // 16: 실제 실행한 통합 테스트 출력 파일을 그대로 렌더링(출력 내용 가공 없음)
  const log = process.env.TEST_LOG_FILE && fs.existsSync(process.env.TEST_LOG_FILE) ? fs.readFileSync(process.env.TEST_LOG_FILE, "utf8") : "TEST_LOG_FILE 미지정";
  const esc = log.replace(/\u001b\[[0-9;]*m/g, "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  await admin.setContent(`<html><body style="margin:0;background:#12243B;color:#EAF2FF;font:13px/1.5 Consolas,monospace"><h1 style="font:600 16px system-ui;padding:16px 20px 0;color:#fff">yarn test:rehab — STEP 06 통합 테스트(실제 PostgreSQL 테스트 DB)</h1><pre style="padding:12px 20px;white-space:pre-wrap">${esc}</pre></body></html>`);
  await shot(admin, "16-integration-test-result", true);
});
