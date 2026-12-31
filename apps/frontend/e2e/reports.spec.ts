import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { MeasurementAnalytics, ReportDetail, ReportVersionDetail } from "@remove/shared-types";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_FIXED_NOW, e2eDatabaseUrl } from "./env";

/**
 * STEP 19 리포트 브라우저 E2E: 실제 API·PostgreSQL·Redis(BullMQ)·Worker(Chromium)·S3 호환 저장소.
 * 환자 기록은 지어낸 값이다(prisma/synthetic-records.ts standard).
 */
const API = `http://localhost:${E2E_API_PORT}/api/v1`;
const PATIENT = "0de30000-0000-7000-8004-00000000000b";
const shotDir = process.env.E2E_SCREENSHOT_DIR;
const backend = path.resolve(__dirname, "..", "..", "backend");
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
const shot = async (page: Page, name: string) => void (shotDir && (await page.screenshot({ path: `${shotDir}/step19-${name}.png`, fullPage: true })));
const status = (page: Page, s: string) => expect(page.getByTestId("report-actions")).toHaveAttribute("data-status", s, { timeout: 60_000 });
async function downloadPdf(page: Page) {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "PDF 받기" }).first().click()]);
  const pdf = readFileSync(await d.path());
  return { name: d.suggestedFilename(), pdf, sha256: createHash("sha256").update(pdf).digest("hex") };
}
/** PDF를 다시 열어 글자를 읽는다 */
function pdfText(pdf: Buffer): { pages: number; text: string } {
  const code = `import{getDocument}from"pdfjs-dist/legacy/build/pdf.mjs";const c=[];for await(const x of process.stdin)c.push(x);const d=await getDocument({data:new Uint8Array(Buffer.concat(c)),verbosity:0}).promise;let t="";for(let i=1;i<=d.numPages;i++)t+=(await(await d.getPage(i)).getTextContent()).items.map(x=>x.str??"").join("");process.stdout.write(JSON.stringify({pages:d.numPages,text:t.replace(/\\s+/g,"")}))`;
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", code], { cwd: backend, input: pdf, maxBuffer: 50_000_000 }).toString()) as { pages: number; text: string };
}

let staff: Page;
let patient: Page;
let admin: Page;
let id: string;
test.beforeAll(async ({ browser }) => {
  execFileSync(process.execPath, [path.resolve(backend, "..", "..", "node_modules", "tsx", "dist", "cli.mjs"), "prisma/seed-copilot.ts"], { cwd: backend, env: { ...process.env, NODE_ENV: "test", APP_FIXED_NOW: E2E_FIXED_NOW, DATABASE_URL: e2eDatabaseUrl() }, stdio: "inherit" });
  [staff, patient, admin] = await Promise.all([login(browser, "therapist.demo@example.test"), login(browser, "patient01.demo@example.test"), login(browser, "admin.demo@example.test")]);
});
test.afterAll(async () => {
  for (const p of [staff, patient, admin]) await p?.context().close();
});

test("19a 환자 화면에서 리포트 초안을 만든다", async () => {
  await staff.goto(`/therapist/patients/${PATIENT}/reports`);
  await staff.getByRole("link", { name: "리포트 만들기" }).click();
  await expect(staff.locator("#rp-patient")).toHaveValue(PATIENT);
  await staff.locator("#rp-comment").fill("다음 방문 때 같은 조건으로 다시 촬영합니다. <b>굵게</b>");
  await shot(staff, "01-create");
  await staff.getByRole("button", { name: "초안 만들기" }).dblclick();
  await staff.waitForURL(/\/therapist\/reports\/[0-9a-f-]{36}$/);
  id = staff.url().split("/").at(-1)!;
  await status(staff, "DRAFT");
  expect((await json<ReportDetail>(staff, `/reports/${id}`)).publication).toBe("NOT_PUBLISHED");
});

test("19b 미리보기의 값이 기록 통계와 같고, 의견의 HTML은 글자로 보인다", async () => {
  const doc = staff.getByTestId("report-document");
  const a = await json<MeasurementAnalytics>(staff, `/patients/${PATIENT}/analytics/posture?period=LAST_30_DAYS`);
  const s = a.series.find((x) => x.metricId === "SHOULDER_TILT_DEG")!;
  const row = doc.getByRole("table", { name: "자세 측정값 요약" }).or(doc.getByRole("region", { name: "자세 측정값 요약" })).first().locator("tr", { hasText: "어깨선 기울기" });
  await expect(row).toContainText(`${s.aggregate.latest!.toFixed(1)}°`);
  await expect(row).toContainText(`${s.aggregate.median!.toFixed(1)}°`);
  await expect(doc).toContainText("<b>굵게</b>");
  await expect(doc.locator("figure svg").first()).toBeVisible();
  await expect(doc).not.toContainText(/개선|악화|호전|회복률/);
  await shot(staff, "02-draft");
});

test("19c 확인 표시 없이는 승인할 수 없고, 승인하면 Worker가 PDF를 만든다", async () => {
  await staff.getByRole("button", { name: "검토 요청" }).click();
  await status(staff, "WAITING_FOR_REVIEW");
  const approve = staff.getByRole("button", { name: "승인하고 PDF 만들기" });
  await expect(approve).toBeDisabled();
  await staff.getByLabel("아래 내용을 모두 확인했습니다").check();
  await shot(staff, "03-review");
  await approve.click();
  await status(staff, "READY");
  await shot(staff, "04-ready");
});

test("19d 받은 PDF가 승인한 내용이고 서버 기록과 해시가 같다", async () => {
  const v = await json<ReportVersionDetail>(staff, `/reports/${id}/versions/1`);
  const f = await downloadPdf(staff);
  expect(f.name).toBe(`remove-report-${v.reportNumber}-v1.pdf`);
  expect(f.pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(f.sha256).toBe(v.artifact!.sha256);
  const t = pdfText(f.pdf);
  expect(t.pages).toBe(v.artifact!.pageCount);
  for (const s of [v.reportNumber, "어깨선기울기", "3.4°", "4.3°(3.4~5.2)", "-1.8°", "<b>굵게</b>", "가상기록", "진단서나공식의무기록이아닙니다"]) expect(t.text).toContain(s);
});

test("19e 공개하기 전에는 환자에게 보이지 않고, 공개하면 같은 파일을 받는다", async () => {
  await patient.goto("/patient/reports");
  await expect(patient.getByText("공개된 리포트가 없습니다")).toBeVisible();
  expect((await patient.request.get(`${API}/patients/me/reports/${id}/download`)).status()).toBe(404);
  await staff.getByRole("button", { name: "환자에게 공개" }).click();
  await expect(staff.getByRole("button", { name: "공개 거두기" })).toBeVisible();
  await patient.reload();
  await expect(patient.getByTestId("my-reports").getByText("종합 리포트")).toBeVisible();
  await shot(patient, "05-patient");
  const f = await downloadPdf(patient);
  expect(f.sha256).toBe((await json<ReportVersionDetail>(staff, `/reports/${id}/versions/1`)).artifact!.sha256);
  expect(await patient.evaluate(() => Object.keys(localStorage).filter((k) => /report/i.test(k)))).toEqual([]);
});

test("19f 새 버전을 만들어도 앞 버전은 그대로이고, 공개를 거두면 바로 막힌다", async () => {
  await staff.getByRole("button", { name: "최신 기록으로 새 버전" }).click();
  await expect(staff.getByRole("button", { name: "버전 2" })).toHaveAttribute("aria-pressed", "true");
  await status(staff, "DRAFT");
  await staff.getByRole("button", { name: "버전 1" }).click();
  await status(staff, "READY");
  await staff.getByRole("button", { name: "공개 거두기" }).click();
  await expect(staff.getByRole("button", { name: "환자에게 공개" })).toBeVisible();
  expect((await patient.request.get(`${API}/patients/me/reports/${id}/download`)).status()).toBe(404);
  await staff.goto("/therapist/reports");
  await expect(staff.getByTestId("report-list").getByText("공개 거둠")).toBeVisible();
  await shot(staff, "06-list");
});

test("19g 관리자는 운영 수치만 보고 리포트를 열 수 없다", async () => {
  await admin.goto("/admin/reports");
  const box = admin.getByTestId("admin-reports");
  await expect(box.getByRole("heading", { name: "PDF 작업" })).toBeVisible();
  const { reportNumber } = await json<ReportDetail>(staff, `/reports/${id}`);
  await expect(box).not.toContainText(reportNumber);
  await shot(admin, "07-admin");
  for (const p of [`/reports/${id}`, `/reports/${id}/versions/1/download`, `/patients/me/reports`]) expect((await admin.request.get(`${API}${p}`)).status()).toBe(403);
});

test("19h 삭제하면 목록에서 빠지고 내려받을 수 없다", async () => {
  await staff.goto(`/therapist/reports/${id}`);
  await staff.getByRole("button", { name: "삭제", exact: true }).click();
  await staff.getByRole("dialog").getByRole("button", { name: "삭제", exact: true }).click();
  await staff.waitForURL(/\/therapist\/reports$/);
  expect((await staff.request.get(`${API}/reports/${id}/versions/1/download`)).status()).toBe(404);
});
