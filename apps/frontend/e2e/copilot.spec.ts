import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentDraftView, AgentRunDetail, AgentTraceView } from "@remove/shared-types";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_FIXED_NOW, E2E_WEB_PORT, e2eDatabaseUrl } from "./env";

/**
 * STEP 17 AI Copilot 브라우저 E2E.
 * 브라우저 → NestJS → Outbox·BullMQ → Worker → FastAPI(LangGraph) → NestJS Tool Gateway → PostgreSQL 전체를 실제로 실행한다.
 * 문장 모델은 기본이 Mock(CI)이고 화면에 "테스트용 모의 출력"이 보여야 한다. E2E_REAL_LLM=1이면 실제 Ollama로 17h까지 실행한다.
 * 환자 기록은 지어낸 값이다(prisma/synthetic-records.ts).
 *
 * 필요: AI 서버(AI_AGENT_ENABLED=true, Checkpoint 스키마), Worker(AGENT_ENABLED=true), E2E_COPILOT=1
 */
const API = `http://localhost:${E2E_API_PORT}/api/v1`;
const ORIGIN = `http://localhost:${E2E_WEB_PORT}`;
const PATIENT = "0de30000-0000-7000-8004-00000000000b";
const REAL_LLM = process.env.E2E_REAL_LLM === "1";
const LLM_WAIT = REAL_LLM ? 600_000 : 60_000;
const shotDir = process.env.E2E_SCREENSHOT_DIR;
const PREPARE = "최근 기록을 바탕으로 다음 상담에 필요한 내용을 정리해 줘.";

test.describe.configure({ mode: "serial" });
test.skip(process.env.E2E_COPILOT !== "1", "Agent가 켜진 AI 서버와 Worker가 필요합니다(E2E_COPILOT=1)");

function seedRecords(...args: string[]) {
  const backend = path.resolve(__dirname, "..", "..", "backend");
  const tsx = path.resolve(backend, "..", "..", "node_modules", "tsx", "dist", "cli.mjs");
  execFileSync(process.execPath, [tsx, "prisma/seed-copilot.ts", ...args], { cwd: backend, env: { ...process.env, NODE_ENV: "test", APP_FIXED_NOW: E2E_FIXED_NOW, DATABASE_URL: e2eDatabaseUrl() }, stdio: "inherit" });
}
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
async function call(page: Page, method: "GET" | "POST", p: string, data?: unknown) {
  const csrf = (await page.context().cookies()).find((c) => c.name === "remove_csrf")?.value ?? "";
  const headers = { "x-csrf-token": decodeURIComponent(csrf), origin: ORIGIN, "content-type": "application/json" };
  return page.request.fetch(`${API}${p}`, { method, headers, ...(method === "GET" ? {} : { data: data ?? {} }) });
}
const json = async <T,>(page: Page, p: string) => (await (await call(page, "GET", p)).json()).data as T;
const shot = async (page: Page, name: string) => {
  if (shotDir) await page.screenshot({ path: `${shotDir}/step17-${name}${REAL_LLM ? "-real" : ""}.png`, fullPage: true });
};
/** 요청을 보내고 실행 화면에서 끝나거나 검토 대기가 될 때까지 기다린다 */
async function ask(page: Page, text: string, expected: RegExp, wait = 60_000) {
  await page.locator("#cp-text").fill(text);
  await page.getByRole("button", { name: "요청", exact: true }).click();
  await page.waitForURL(/\/copilot\/runs\/[0-9a-f-]{36}$/);
  const id = new URL(page.url()).pathname.split("/").pop()!;
  await settled(page, id, expected, wait);
  return id;
}
async function settled(page: Page, id: string, expected: RegExp, wait = 60_000) {
  await expect(page.getByTestId("copilot-run")).toHaveAttribute("data-status", expected, { timeout: wait });
  return json<AgentRunDetail>(page, `/agent/runs/${id}`);
}
const openPatient = (page: Page) => page.goto(`/therapist/patients/${PATIENT}/copilot`);

let staff: Page;
let patient: Page;
let waiting = "";

test.beforeAll(async ({ browser }) => {
  seedRecords("--no-consent");
  staff = await login(browser, "therapist.demo@example.test");
  patient = await login(browser, "patient01.demo@example.test");
});
test.afterAll(async () => {
  await staff?.context().close();
  await patient?.context().close();
});

test("동의가 없으면 요청할 수 없고, 환자가 직접 동의하면 사용할 수 있다", async () => {
  await openPatient(staff);
  await staff.locator("#cp-text").fill(PREPARE);
  await staff.getByRole("button", { name: "요청", exact: true }).click();
  await expect(staff.getByText("환자 동의가 필요합니다.")).toBeVisible();
  await shot(staff, "01-consent-required");

  await patient.goto("/patient/settings");
  const item = patient.getByTestId("audio-consent-AI_COPILOT_RECORD_SYNTHESIS");
  await item.getByRole("button", { name: "동의" }).click();
  await expect(item).toHaveAttribute("data-granted", "true");
  for (const t of ["AI_PROCESSING", "LANDMARK_DATA_STORAGE", "CONSULTATION_TRANSCRIPT_STORAGE"]) await call(patient, "POST", "/patients/me/consents", { consentType: t, policyVersion: "e2e" });
});

test("17a 자세 비교: 담당 환자 선택 → 실제 Tool 호출 → 계산값과 근거", async () => {
  await staff.goto("/therapist/copilot");
  await staff.locator("#cp-patient").selectOption(PATIENT);
  await staff.getByRole("button", { name: "최근 두 번의 자세 측정값을 비교해 줘." }).click();
  await shot(staff, "02-home");
  await staff.getByRole("button", { name: "요청", exact: true }).click();
  await staff.waitForURL(/\/copilot\/runs\//);
  const id = new URL(staff.url()).pathname.split("/").pop()!;
  const run = await settled(staff, id, /COMPLETED/);
  expect([run.intent, run.route, run.usage?.llmCalls]).toEqual(["POSTURE_COMPARISON", "FAST_PATH", 0]);
  const draft = staff.getByTestId("copilot-draft");
  await expect(draft).toContainText("5.2°");
  await expect(draft).toContainText("3.4°");
  await expect(draft).toContainText("-1.8°");
  const t = await json<AgentTraceView>(staff, `/agent/runs/${id}/trace`);
  expect(t.nodes.flatMap((n) => n.tools.map((x) => [x.toolName, x.status]))).toEqual([["compare_posture_results", "SUCCEEDED"]]);
  await expect(staff.getByTestId("trace-motion_analysis_agent")).toHaveAttribute("data-state", "COMPLETED");
  await expect(staff.getByTestId("copilot-trace-skipped")).toContainText("상담 기록 담당");
  await draft.locator('[data-testid^="evidence-E"]').first().click();
  await expect(staff.getByTestId("evidence-detail")).toContainText("자세 측정");
  await shot(staff, "03-posture-comparison");
});

test("17b 상담 준비: 여러 담당 Agent 실행 → 초안", async () => {
  test.setTimeout(LLM_WAIT + 60_000);
  await openPatient(staff);
  waiting = await ask(staff, PREPARE, /WAITING_FOR_REVIEW/, LLM_WAIT);
  await expect(staff.getByTestId("copilot-draft")).toBeVisible();
  for (const n of ["patient_record_agent", "motion_analysis_agent", "consultation_agent"]) await expect(staff.getByTestId(`trace-${n}`)).toHaveAttribute("data-state", "COMPLETED");
  await expect(staff.getByTestId("trace-human_review")).toHaveAttribute("data-state", "WAITING_FOR_REVIEW");
  await expect(staff.getByText("테스트용 모의 출력").first()).toBeVisible({ visible: !REAL_LLM });
  await shot(staff, "04-review");
});

test("17c 검토 대기는 새로고침 뒤에도 유지되고, 승인하면 이어서 확정된다", async () => {
  await staff.reload();
  await expect(staff.getByTestId("copilot-run")).toHaveAttribute("data-status", "WAITING_FOR_REVIEW");
  expect((await call(staff, "GET", `/agent/runs/${waiting}/result`)).status()).toBe(409); // 승인 전에는 결과가 아니다
  await staff.getByTestId("review-APPROVE").click();
  const run = await settled(staff, waiting, /COMPLETED|PARTIAL/);
  expect(run.reviews.map((r) => r.decision)).toEqual(["APPROVE"]);
  await expect(staff.getByTestId("copilot-draft")).toBeVisible();
  // 이어서 실행할 때 기록을 다시 조회하지 않는다
  const t = await json<AgentTraceView>(staff, `/agent/runs/${waiting}/trace`);
  const calls = t.nodes.flatMap((n) => n.tools.map((x) => x.toolName));
  expect(calls.length).toBe(run.usage!.toolCalls);
  expect(t.nodes.find((n) => n.name === "finalize")!.state).toBe("COMPLETED");
  await shot(staff, "05-approved");
});

test("17d 수정 요청 → 새 초안 → 다시 검토 대기, 이전 초안 해시로는 승인할 수 없다", async () => {
  test.setTimeout(LLM_WAIT * 2 + 60_000);
  await openPatient(staff);
  const id = await ask(staff, PREPARE, /WAITING_FOR_REVIEW/, LLM_WAIT);
  const v1 = (await json<{ draft: AgentDraftView }>(staff, `/agent/runs/${id}/review`)).draft;
  await staff.locator("#cp-comment").fill("보행 기록은 빼 주세요.");
  await staff.getByTestId("review-REQUEST_CHANGES").click();
  await expect(staff.getByTestId("copilot-draft")).toHaveAttribute("data-version", "2", { timeout: LLM_WAIT });
  await settled(staff, id, /WAITING_FOR_REVIEW/);
  const old = await call(staff, "POST", `/agent/runs/${id}/review/approve`, { draftVersion: v1.version, draftContentHash: v1.contentSha256, evidenceSnapshotHash: v1.evidenceSnapshotHash });
  expect([old.status(), (await old.json()).error.code]).toEqual([409, "AGENT_REVIEW_CONFLICT"]);
  const v2 = (await json<{ draft: AgentDraftView }>(staff, `/agent/runs/${id}/review`)).draft;
  expect(v2.version).toBe(2);
  expect(v2.evidence.some((e) => e.type === "GAIT_MEASUREMENT")).toBe(false);
  await expect(staff.getByTestId("copilot-reviews")).toContainText("보행 기록은 빼 주세요.");
  await shot(staff, "06-revised");

  // 17e 반려 → 종료
  await staff.getByTestId("review-REJECT").click();
  await settled(staff, id, /REJECTED/);
  await expect(staff.getByText("반려한 초안입니다.")).toBeVisible();
  expect((await call(staff, "POST", `/agent/runs/${id}/review/approve`, { draftVersion: 2, draftContentHash: v2.contentSha256, evidenceSnapshotHash: v2.evidenceSnapshotHash })).status()).toBe(409);
});

test("17f 다른 기관·다른 치료사·환자·관리자는 볼 수 없다", async ({ browser }) => {
  for (const [email, code] of [["therapist.b.demo@example.test", 404], ["therapist02.demo@example.test", 404], ["patient01.demo@example.test", 403], ["admin.demo@example.test", 403]] as const) {
    const p = await login(browser, email);
    for (const x of ["", "/result", "/trace", "/review"]) expect((await call(p, "GET", `/agent/runs/${waiting}${x}`)).status(), `${email}${x}`).toBe(code);
    if (code === 404) {
      await p.goto(`/therapist/copilot/runs/${waiting}`);
      await expect(p.getByText("접근할 수 없는 정보입니다")).toBeVisible();
      if (email.startsWith("therapist.b")) await shot(p, "07-other-organization");
    }
    if (email.startsWith("admin")) {
      await p.goto("/admin/copilot");
      await expect(p.getByTestId("copilot-ops")).toContainText("사용 가능", { timeout: 20_000 });
      await expect(p.locator("main")).not.toContainText("가상 환자");
      await expect(p.locator("main")).not.toContainText(PREPARE);
      await shot(p, "08-admin");
    }
    await p.context().close();
  }
});

test("17g 승인 대기 중 동의를 철회하면 승인할 수 없고 작업이 닫힌다", async () => {
  test.setTimeout(LLM_WAIT + 60_000);
  await openPatient(staff);
  const id = await ask(staff, PREPARE, /WAITING_FOR_REVIEW/, LLM_WAIT);
  await expect(staff.getByTestId("review-APPROVE")).toBeEnabled();
  await patient.goto("/patient/settings");
  const item = patient.getByTestId("audio-consent-AI_COPILOT_RECORD_SYNTHESIS");
  await item.getByRole("button", { name: "철회" }).click();
  await expect(item).toHaveAttribute("data-granted", "false");
  await staff.getByTestId("review-APPROVE").click();
  await expect(staff.getByTestId("copilot-run")).toHaveAttribute("data-status", "CANCELLED", { timeout: 15_000 });
  await expect(staff.getByText("환자 동의가 없어 중단했습니다.")).toBeVisible();
  await expect(staff.getByTestId("copilot-draft")).toHaveCount(0);
  expect((await call(staff, "GET", `/agent/runs/${id}/review`)).status()).toBe(403);
  await shot(staff, "09-consent-revoked");
  await item.getByRole("button", { name: "동의" }).click();
  await expect(item).toHaveAttribute("data-granted", "true");
});

test("진단·처방·기록 변경 요청은 조회 없이 거절한다", async () => {
  for (const text of ["이 환자의 병명을 진단해 줘.", "운동 횟수를 20회로 바꿔 줘."]) {
    await openPatient(staff);
    const id = await ask(staff, text, /COMPLETED/);
    const run = await json<AgentRunDetail>(staff, `/agent/runs/${id}`);
    expect([run.outcome, run.usage?.toolCalls, run.usage?.llmCalls]).toEqual(["UNSUPPORTED", 0, 0]);
  }
  await shot(staff, "10-unsupported");
});

test("기관 문서 검색: 문서 등록·공개 → 실제 임베딩·pgvector 검색 → 인용", async ({ browser }) => {
  test.skip(process.env.E2E_KNOWLEDGE !== "1", "RAG 모델이 있는 AI 서버가 필요합니다(E2E_KNOWLEDGE=1)");
  const admin = await login(browser, "admin.demo@example.test");
  await admin.goto("/admin/knowledge");
  const row = admin.getByRole("region", { name: "치료사별 문서 권한" }).getByRole("row").filter({ hasText: "A1" });
  for (const n of [0, 1]) {
    const box = row.getByRole("checkbox").nth(n);
    await expect(box).toBeEnabled({ timeout: 10_000 });
    if (!(await box.isChecked())) await box.click();
    await expect(box).toBeChecked({ timeout: 10_000 });
  }
  await admin.context().close();

  await staff.goto("/therapist/knowledge/documents");
  await staff.getByRole("button", { name: "문서 등록" }).click();
  const dialog = staff.getByRole("dialog");
  await dialog.locator("#kd-file").setInputFiles(path.resolve(__dirname, "..", "..", "ai-server", "evaluation", "knowledge", "corpus", "posture-guide-1.2.pdf"));
  await dialog.locator("#kd-title").fill("자세 촬영 안내(Copilot 확인용)");
  await dialog.locator("#kd-cat").selectOption("CAPTURE");
  await dialog.locator("#kd-ver").fill("1.2");
  await dialog.locator("#kd-rights").check();
  await dialog.locator("#kd-nopatient").check();
  await dialog.getByRole("button", { name: "등록" }).click();
  await staff.waitForURL(/\/documents\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  const status = staff.getByTestId("version-status-1");
  await expect(status).toHaveAttribute("data-status", "READY_FOR_REVIEW", { timeout: 120_000 });
  await staff.getByRole("button", { name: "공개", exact: true }).click();
  await staff.getByRole("dialog").locator("#kp-ok").check();
  await staff.getByRole("dialog").getByRole("button", { name: "공개" }).click();
  await expect(status).toHaveAttribute("data-status", "PUBLISHED", { timeout: 15_000 });

  // 환자를 고르지 않은 대화: 문서만 조회한다
  await staff.goto("/therapist/copilot");
  const id = await ask(staff, "정면 자세 촬영 방법을 문서에서 찾아 줘.", /COMPLETED/, 90_000);
  const t = await json<AgentTraceView>(staff, `/agent/runs/${id}/trace`);
  expect(t.nodes.flatMap((n) => n.tools.map((x) => [x.toolName, x.status]))).toEqual([["search_knowledge", "SUCCEEDED"]]);
  const section = staff.getByTestId("section-KNOWLEDGE");
  await expect(section).toContainText("자세 촬영 안내(Copilot 확인용)");
  await section.locator('[data-testid^="evidence-E"]').first().click();
  await expect(staff.getByTestId("evidence-detail")).toContainText("지식 문서");
  await shot(staff, "12-knowledge");
});

test("문장을 쓰는 중에 취소하면 늦게 온 결과가 저장되지 않는다", async () => {
  test.skip(!REAL_LLM, "Mock은 너무 빨리 끝나 실행 중 취소를 확인할 수 없습니다(E2E_REAL_LLM=1, 같은 경쟁 조건은 backend test:agent가 확인)");
  test.setTimeout(LLM_WAIT);
  await openPatient(staff);
  await staff.locator("#cp-text").fill(PREPARE);
  await staff.getByRole("button", { name: "요청", exact: true }).click();
  await staff.waitForURL(/\/copilot\/runs\//);
  const id = new URL(staff.url()).pathname.split("/").pop()!;
  await settled(staff, id, /GENERATING/, 60_000);
  const tools = async () => (await json<AgentTraceView>(staff, `/agent/runs/${id}/trace`)).nodes.flatMap((n) => n.tools).length;
  const before = await tools();
  await staff.getByTestId("copilot-cancel").click();
  await settled(staff, id, /CANCELLED/, 30_000);
  await staff.waitForTimeout(75_000); // 이미 시작한 모델 호출이 끝날 시간
  expect((await settled(staff, id, /CANCELLED/)).currentDraftVersion).toBe(0);
  expect(await tools()).toBe(before);
  expect((await call(staff, "GET", `/agent/runs/${id}/result`)).status()).not.toBe(200);
  await expect(staff.getByTestId("copilot-draft")).toHaveCount(0);
  await shot(staff, "13-cancelled");
});

test("17h 실제 Ollama 전체 실행 기록", async () => {
  test.skip(!REAL_LLM, "실제 LLM이 필요합니다(E2E_REAL_LLM=1)");
  test.setTimeout(LLM_WAIT + 60_000);
  await openPatient(staff);
  const started = Date.now();
  const id = await ask(staff, PREPARE, /WAITING_FOR_REVIEW/, LLM_WAIT);
  const visibleMs = Date.now() - started;
  const run = await json<AgentRunDetail>(staff, `/agent/runs/${id}`);
  const { draft } = await json<{ draft: AgentDraftView }>(staff, `/agent/runs/${id}/review`);
  const trace = await json<AgentTraceView>(staff, `/agent/runs/${id}/trace`);
  expect([run.isMock, draft.isMock]).toEqual([false, false]);
  expect(run.llmModelId).toContain("qwen3");
  expect(run.usage!.llmCalls).toBeGreaterThan(0);
  expect(run.usage!.completionTokens).toBeGreaterThan(0);
  if (shotDir) writeFileSync(`${shotDir}/step17-real-llm-run.json`, JSON.stringify({ visibleMs, run, draft, trace }, null, 2));
  await shot(staff, "11-full-run");
  await staff.getByTestId("review-APPROVE").click();
  await settled(staff, id, /COMPLETED|PARTIAL/);
});
