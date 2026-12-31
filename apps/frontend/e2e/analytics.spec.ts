import { execFileSync } from "node:child_process";
import path from "node:path";
import type { MeasurementAnalytics, PatientAnalyticsOverview } from "@remove/shared-types";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_FIXED_NOW, e2eDatabaseUrl } from "./env";

/**
 * STEP 18 기록 통계 브라우저 E2E(실제 API와 PostgreSQL. AI 서버·Worker는 필요 없다).
 * 환자 기록은 지어낸 값이다(prisma/synthetic-records.ts standard): 자세 5.2 → 3.4, 보행 96 → 104, 상담 2회, 운동 2회.
 */
const API = `http://localhost:${E2E_API_PORT}/api/v1`;
const PATIENT = "0de30000-0000-7000-8004-00000000000b";
const BASE = `/patients/${PATIENT}/analytics`;
const shotDir = process.env.E2E_SCREENSHOT_DIR;
test.describe.configure({ mode: "serial" });

async function login(browser: Browser, email: string) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(E2E_DEMO_PASSWORD);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  return page;
}
const json = async <T,>(page: Page, p: string) => (await (await page.request.get(`${API}${p}`)).json()).data as T;
const shot = async (page: Page, name: string) => {
  if (!shotDir) return;
  await expect(page.getByText("그래프 불러오는 중")).toHaveCount(0);
  await page.screenshot({ path: `${shotDir}/step18-${name}.png`, fullPage: true });
};
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true }).click();
const stat = (page: Page, label: string) => page.locator("dt", { hasText: new RegExp(`^${label}$`) }).first().locator("xpath=following-sibling::dd[1]");

let staff: Page;
let patient: Page;
let admin: Page;
test.beforeAll(async ({ browser }) => {
  const backend = path.resolve(__dirname, "..", "..", "backend");
  execFileSync(process.execPath, [path.resolve(backend, "..", "..", "node_modules", "tsx", "dist", "cli.mjs"), "prisma/seed-copilot.ts"], { cwd: backend, env: { ...process.env, NODE_ENV: "test", APP_FIXED_NOW: E2E_FIXED_NOW, DATABASE_URL: e2eDatabaseUrl() }, stdio: "inherit" });
  [staff, patient, admin] = await Promise.all([login(browser, "therapist.demo@example.test"), login(browser, "patient01.demo@example.test"), login(browser, "admin.demo@example.test")]);
});
test.afterAll(async () => {
  for (const p of [staff, patient, admin]) await p?.context().close();
});

test("18a 치료사 통계에서 환자 통계로 들어간다", async () => {
  await staff.goto("/therapist/analytics");
  await expect(staff.getByTestId("therapist-analytics")).toBeVisible();
  await expect(staff.getByRole("heading", { name: "측정 현황" })).toBeVisible();
  await shot(staff, "01-therapist");
  await staff.getByRole("link", { name: "기록 통계" }).last().click();
  await expect(staff.getByTestId("patient-analytics")).toBeVisible();
});

test("18b 개요의 숫자가 API와 같고, 타임라인에서 원본으로 간다", async () => {
  await staff.goto(`/therapist/patients/${PATIENT}/analytics`);
  const o = await json<PatientAnalyticsOverview>(staff, `${BASE}/overview?period=LAST_30_DAYS`);
  await expect(stat(staff, "자세 확정")).toHaveText(`${o.counts.POSTURE.confirmed}회`);
  await expect(stat(staff, "상담")).toHaveText(`${o.consultations}회`);
  expect(o.counts.POSTURE.confirmed).toBeGreaterThanOrEqual(2);
  await expect(staff.getByTestId("analytics-timeline").getByRole("link", { name: "상담" }).first()).toHaveAttribute("href", /\/therapist\/consultations\//);
  await shot(staff, "02-overview");
});

test("18c 자세: 값 5.2 → 3.4, 차이 −1.8°를 좋고 나쁨 없이 보여 준다", async () => {
  await tab(staff, "자세");
  await staff.locator("#an-metric").selectOption("SHOULDER_TILT_DEG");
  const v = await json<MeasurementAnalytics>(staff, `${BASE}/posture?period=LAST_30_DAYS`);
  const s = v.series.find((x) => x.metricId === "SHOULDER_TILT_DEG")!;
  expect(s.points.map((p) => p.value)).toEqual([5.2, 3.4]);
  await expect(stat(staff, "최근 값")).toHaveText("3.4°");
  await expect(stat(staff, "중앙값")).toHaveText("4.3°");
  await expect(staff.locator("tr", { hasText: "-1.8°" })).toBeVisible();
  await expect(staff.locator("figure svg .recharts-line-dots circle")).toHaveCount(2);
  await expect(staff.getByText("카메라 기울기는 확인하지 않은 값입니다")).toBeVisible();
  await expect(staff.getByTestId("patient-analytics")).not.toContainText(/개선|악화|호전/);
  await shot(staff, "03-posture");
});

test("18d 기간을 바꾸면 서버가 다시 집계하고, 비교할 수 없으면 이유를 보여 준다", async () => {
  const [res] = await Promise.all([staff.waitForResponse((r) => r.url().includes("/analytics/posture?period=LAST_7_DAYS")), staff.locator("#an-period").selectOption("LAST_7_DAYS")]);
  expect(res.status()).toBe(200);
  await expect(stat(staff, "최근 값")).toHaveText("3.4°");
  await expect(staff.getByText("비교할 앞 기록이 없습니다").first()).toBeVisible();
  await staff.locator("#an-period").selectOption("CUSTOM");
  await staff.locator("#an-from").fill("2026-06-01");
  await staff.locator("#an-to").fill("2026-06-30");
  await staff.getByRole("button", { name: "적용" }).click();
  await expect(staff.getByText("이 기간에 표시할 확정 측정값이 없습니다")).toBeVisible();
  await staff.locator("#an-period").selectOption("LAST_30_DAYS");
});

test("18e 운동·관절 움직임·보행·상담·Copilot·품질 탭", async () => {
  await tab(staff, "관절 움직임");
  await expect(staff.getByText("통계에 넣지 않는 결과")).toBeVisible();
  await tab(staff, "운동");
  await expect(stat(staff, "이행률")).toHaveText(/%$/);
  await shot(staff, "04-exercise");
  await tab(staff, "보행");
  await staff.locator("#an-metric").selectOption("CADENCE_STEPS_PER_MIN");
  await expect(stat(staff, "최근 값")).toHaveText("104.0 걸음/분");
  await expect(staff.locator("tr", { hasText: "+8.3%" })).toBeVisible();
  await shot(staff, "05-gait");
  await tab(staff, "상담");
  await expect(stat(staff, "확정한 일지")).toHaveText(/[1-9]/);
  await expect(staff.getByTestId("patient-analytics")).not.toContainText("뻐근");
  await tab(staff, "AI Copilot");
  await expect(stat(staff, "승인")).toBeVisible();
  await tab(staff, "데이터 품질");
  await expect(staff.getByText("품질 상태별 촬영 세션")).toBeVisible();
  await expect(staff.getByTestId("patient-analytics")).not.toContainText(/\d+점/);
  await shot(staff, "06-quality");
});

test("18f 환자는 공개된 본인 결과만 본다", async () => {
  await patient.goto("/patient/analytics");
  await expect(patient.getByTestId("my-analytics")).toBeVisible();
  await expect(stat(patient, "운동 이행률")).toBeVisible();
  await tab(patient, "자세");
  await expect(patient.getByText("이 기간에 공개된 결과가 없습니다")).toBeVisible();
  await shot(patient, "07-patient");
  expect((await patient.request.get(`${API}${BASE}/overview`)).status()).toBe(403);
});

test("18g 관리자는 운영 수치만 본다", async () => {
  const bodies: string[] = [];
  admin.on("response", (r) => {
    if (r.url().includes("/admin/analytics/")) void r.text().then((t) => bodies.push(t));
  });
  await admin.goto("/admin/analytics");
  await expect(stat(admin, "실패율")).toBeVisible();
  await expect(admin.getByRole("table", { name: /엔진/ }).or(admin.getByText("posture-geometry")).first()).toBeVisible();
  await shot(admin, "08-admin");
  expect(bodies.length).toBeGreaterThanOrEqual(3);
  for (const b of bodies) for (const s of [PATIENT, "SHOULDER_TILT", "뻐근"]) expect(b).not.toContain(s);
  expect((await admin.request.get(`${API}${BASE}/overview`)).status()).toBe(403);
});

test("18h 담당이 아닌 환자는 접근할 수 없고, 브라우저 저장소에 기록을 남기지 않는다", async () => {
  await staff.goto("/therapist/patients/0de30000-0000-7000-8004-0000000000ff/analytics");
  await expect(staff.getByText("접근할 수 없는 정보입니다")).toBeVisible();
  const stored = await staff.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toMatch(/SHOULDER|measuredAt|completionRate/);
});
