import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_WEB_PORT } from "./env";

/**
 * STEP 16 지식 검색 브라우저 E2E.
 * 등록·추출·임베딩(실제 multilingual-e5-small)·검색(실제 pgvector)·재정렬(실제 Cross-Encoder)은 모두 실제로 실행한다.
 * 답변 모델: 기본은 Mock(CI) — 화면에 "테스트용 모의 출력"이 보여야 한다. E2E_REAL_LLM=1이면 실제 Ollama 모델로 16g를 실행한다.
 *
 * 문서는 직접 쓴 합성 문서(평가 말뭉치)이며 실제 기관 자료가 아니다.
 * 필요: AI 서버(AI_RAG_ENABLED=true), Worker(KNOWLEDGE_ENABLED=true), S3 호환 저장소, E2E_KNOWLEDGE=1
 */
const API = `http://localhost:${E2E_API_PORT}/api/v1`;
const ORIGIN = `http://localhost:${E2E_WEB_PORT}`;
const THERAPIST = "therapist.demo@example.test";
const COLLEAGUE = "therapist02.demo@example.test";
const OTHER_ORG = "therapist.b.demo@example.test";
const REAL_LLM = process.env.E2E_REAL_LLM === "1";
const shotDir = process.env.E2E_SCREENSHOT_DIR;
const CORPUS = path.resolve(__dirname, "..", "..", "ai-server", "evaluation", "knowledge", "corpus");
const TITLE = "카메라 촬영 환경 안내";
const QUESTION = "카메라와 대상자 사이 거리는 몇 m로 하나요?";

test.describe.configure({ mode: "serial" });
test.skip(process.env.E2E_KNOWLEDGE !== "1", "RAG 모델이 있는 AI 서버와 Worker가 필요합니다(E2E_KNOWLEDGE=1)");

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
const shot = async (page: Page, name: string) => {
  if (shotDir) await page.screenshot({ path: `${shotDir}/step16-${name}.png`, fullPage: true });
};

async function register(page: Page, title: string, file: Parameters<ReturnType<Page["locator"]>["setInputFiles"]>[0], version = "2.0") {
  await page.goto("/therapist/knowledge/documents");
  await page.getByRole("button", { name: "문서 등록" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#kd-file").setInputFiles(file);
  await dialog.locator("#kd-title").fill(title);
  await dialog.locator("#kd-cat").selectOption("CAPTURE");
  await dialog.locator("#kd-ver").fill(version);
  await dialog.locator("#kd-rights").check();
  await expect(dialog.getByRole("button", { name: "등록" })).toBeDisabled(); // 환자 정보 확인 전에는 등록 불가
  await dialog.locator("#kd-nopatient").check();
  await dialog.getByRole("button", { name: "등록" }).click();
  await page.waitForURL(/\/documents\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  return new URL(page.url()).pathname.split("/").pop()!;
}
async function search(page: Page, question: string, mode: "ANSWER" | "SEARCH") {
  await page.goto("/therapist/knowledge");
  await page.locator("#kq").fill(question);
  await page.locator("#kq-mode").selectOption(mode);
  await page.getByRole("button", { name: "찾기" }).click();
  await expect(page.getByTestId("knowledge-hits")).toBeVisible({ timeout: 60_000 });
}

let staff: Page;
let documentId = "";
let citationId = "";

test.afterAll(async () => staff?.context().close());

test("16a 관리자가 권한 부여 → 문서 등록 → 업로드 → 처리 → 검토 → 공개", async ({ browser }) => {
  staff = await login(browser, THERAPIST);
  await staff.goto("/therapist/knowledge/documents");
  await expect(staff.getByText(/기관 관리자에게 권한을 요청/)).toBeVisible();
  await expect(staff.getByRole("button", { name: "문서 등록" })).toHaveCount(0);

  const admin = await login(browser, "admin.demo@example.test");
  await admin.goto("/admin/knowledge");
  const row = admin.getByRole("region", { name: "치료사별 문서 권한" }).getByRole("row").filter({ hasText: "A1" });
  await row.getByRole("checkbox").nth(0).click();
  await expect(row.getByRole("checkbox").nth(0)).toBeChecked({ timeout: 10_000 });
  await expect(row.getByRole("checkbox").nth(1)).toBeEnabled({ timeout: 10_000 });
  await row.getByRole("checkbox").nth(1).click();
  await expect(row.getByRole("checkbox").nth(1)).toBeChecked({ timeout: 10_000 });

  documentId = await register(staff, TITLE, path.join(CORPUS, "camera-setup-2.0.pdf"));
  const status = staff.getByTestId("version-status-1");
  await expect(status).toHaveAttribute("data-status", "READY_FOR_REVIEW", { timeout: 120_000 });
  await staff.getByRole("button", { name: "추출 내용 보기" }).click();
  await expect(staff.getByTestId("chunk-preview")).toContainText("2.5 m");
  await shot(staff, "01-review");

  // 공개 전에는 검색되지 않는다
  await search(staff, QUESTION, "SEARCH");
  await expect(staff.getByTestId("knowledge-hit")).toHaveCount(0);

  await staff.goto(`/therapist/knowledge/documents/${documentId}`);
  await staff.getByRole("button", { name: "공개", exact: true }).click();
  const dialog = staff.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "공개" })).toBeDisabled();
  await dialog.locator("#kp-ok").check();
  await dialog.getByRole("button", { name: "공개" }).click();
  await expect(status).toHaveAttribute("data-status", "PUBLISHED", { timeout: 15_000 });
  await shot(staff, "02-published");
  await staff.goto("/therapist/knowledge/documents");
  await expect(staff.getByRole("link", { name: TITLE })).toBeVisible();
  await shot(staff, "03-documents");

  await admin.reload();
  await expect(admin.getByTestId("knowledge-ops")).toBeVisible();
  await expect(admin.locator("main")).not.toContainText(TITLE); // 관리자에게 문서 제목을 보내지 않는다
  await expect(admin.getByRole("cell", { name: "설치됨" }).first()).toBeVisible({ timeout: 15_000 }); // 모델 상태까지 불러온 화면
  await shot(admin, "04-admin");
  expect((await call(admin, "GET", `/knowledge/documents/${documentId}`)).status()).toBe(403);
  await admin.context().close();
});

test("16b·16g 질문 → 실제 임베딩·pgvector 검색 → 답변 → 인용 원문 확인", async () => {
  test.setTimeout(REAL_LLM ? 600_000 : 180_000);
  const startedAt = Date.now();
  await search(staff, QUESTION, "ANSWER");
  const searchVisibleMs = Date.now() - startedAt;
  await expect(staff.getByTestId("knowledge-hit").first()).toContainText("2.5 m");
  const answer = staff.getByTestId("knowledge-answer");
  if (REAL_LLM) {
    await expect(answer).toHaveAttribute("data-status", "GENERATING");
    await shot(staff, "05-generating");
  }
  await expect(answer).toHaveAttribute("data-status", /ANSWERED|PARTIAL_ANSWER/, { timeout: REAL_LLM ? 500_000 : 90_000 });
  const answerVisibleMs = Date.now() - startedAt;
  // Mock 결과를 실제 AI 결과처럼 보여 주지 않는다
  await expect(answer.getByText("테스트용 모의 출력")).toHaveCount(REAL_LLM ? 0 : 1);

  const req = await staff.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).find((n) => /questions\/[0-9a-f-]+\/result/.test(n)) ?? "");
  const view = (await (await staff.request.get(req)).json()).data as { isMock: boolean; llmModelId: string; claims: { citations: { id: string }[] }[]; debug: { embeddingModel: string; embeddingDimension: number; rerankerModel: string } };
  expect(view.isMock).toBe(!REAL_LLM);
  expect(view.debug.embeddingModel).toContain("multilingual-e5-small");
  expect(view.debug.embeddingDimension).toBe(384);
  citationId = view.claims[0]!.citations[0]!.id;
  if (shotDir) writeFileSync(`${shotDir}/step16-${REAL_LLM ? "real" : "mock"}-llm-run.json`, JSON.stringify({ searchVisibleMs, answerVisibleMs, ...view }, null, 2));
  await staff.getByTestId("retrieval-debug").first().locator("summary").click();
  await shot(staff, "06-answer");

  await answer.getByTestId("citation-1").first().click();
  const viewer = staff.getByTestId("citation-viewer");
  await expect(viewer).toHaveAttribute("data-availability", "AVAILABLE");
  await expect(viewer.getByTestId("citation-quote")).not.toBeEmpty();
  await expect(viewer).toContainText(TITLE);
  await expect(viewer).toContainText("쪽");
  await shot(staff, "07-citation");
});

test("16c 다른 기관 치료사: 검색되지 않고 직접 주소·API로도 볼 수 없다", async ({ browser }) => {
  const other = await login(browser, OTHER_ORG);
  await search(other, QUESTION, "SEARCH");
  await expect(other.getByTestId("knowledge-hit")).toHaveCount(0);
  await other.goto(`/therapist/knowledge/documents/${documentId}`);
  await expect(other.getByText("문서를 볼 수 없습니다.")).toBeVisible();
  await expect(other.locator("main")).not.toContainText(TITLE);
  for (const p of [`/knowledge/documents/${documentId}`, `/knowledge/citations/${citationId}`]) expect((await call(other, "GET", p)).status()).toBe(404);
  await other.context().close();
  // 같은 기관이라도 권한이 없으면 등록·공개를 할 수 없다
  const mate = await login(browser, COLLEAGUE);
  await mate.goto(`/therapist/knowledge/documents/${documentId}`);
  await expect(mate.getByRole("heading", { name: TITLE })).toBeVisible();
  for (const name of ["철회", "새 버전 등록", "추출 내용 보기"]) await expect(mate.getByRole("button", { name })).toHaveCount(0);
  await mate.context().close();
});

test("16d 철회하면 검색에서 빠지고 기존 인용 원문도 막힌다", async () => {
  // 답변 화면을 열어 둔 채 다른 창에서 철회한다
  const second = await staff.context().newPage();
  await second.goto(`/therapist/knowledge/documents/${documentId}`);
  await second.getByRole("button", { name: "철회" }).click();
  await second.getByRole("dialog").locator("#kr-reason").fill("E2E 철회 확인");
  await second.getByRole("dialog").getByRole("button", { name: "철회" }).click();
  await expect(second.getByTestId("version-status-1")).toHaveAttribute("data-status", "REVOKED", { timeout: 15_000 });

  await staff.getByRole("dialog").getByRole("button", { name: "닫기" }).click();
  await staff.getByTestId("citation-1").first().click();
  await expect(staff.getByTestId("citation-viewer")).toHaveAttribute("data-availability", "UNAVAILABLE");
  await expect(staff.getByTestId("citation-quote")).toHaveCount(0);
  await shot(staff, "08-revoked-citation");
  const c = (await (await call(staff, "GET", `/knowledge/citations/${citationId}`)).json()).data as { quote: string | null; title: string | null };
  expect(c).toMatchObject({ quote: null, title: null });
  await search(second, QUESTION, "SEARCH");
  await expect(second.getByTestId("knowledge-hit")).toHaveCount(0);
  await second.close();
});

test("16e 환자는 지식 화면과 API를 쓸 수 없다", async ({ browser }) => {
  const p = await login(browser, "patient01.demo@example.test");
  for (const url of ["/therapist/knowledge", "/therapist/knowledge/documents", `/therapist/knowledge/documents/${documentId}`]) {
    await p.goto(url);
    await expect(p.getByTestId("knowledge-search")).toHaveCount(0);
    await expect(p.getByTestId("knowledge-documents")).toHaveCount(0);
    await expect(p.locator("body")).not.toContainText(TITLE);
  }
  expect((await call(p, "GET", "/knowledge/documents")).status()).toBe(403);
  expect((await call(p, "POST", "/knowledge/search", { query: QUESTION })).status()).toBe(403);
  expect((await call(p, "POST", "/knowledge/questions", { question: QUESTION })).status()).toBe(403);
  await p.context().close();
});

test("16f 손상된 PDF는 처리 실패로 끝나고 이유를 보여 준다", async () => {
  await register(staff, "손상된 문서", { name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n${"x".repeat(400)}\n%%EOF\n`) });
  await expect(staff.getByTestId("version-status-1")).toHaveAttribute("data-status", "FAILED", { timeout: 90_000 });
  await expect(staff.getByText("문서를 처리하지 못했습니다.")).toBeVisible();
  await expect(staff.getByRole("button", { name: "공개", exact: true })).toHaveCount(0);
  await shot(staff, "09-failed-pdf");
  // 확장자만 바꾼 파일은 업로드 확인 단계에서 거절한다
  await staff.goto("/therapist/knowledge/documents");
  await staff.getByRole("button", { name: "문서 등록" }).click();
  await staff.locator("#kd-file").setInputFiles({ name: "run.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") });
  await expect(staff.getByRole("dialog").getByRole("alert")).toContainText("PDF, Markdown, TXT");
});

test("개인정보가 든 질문은 검색하지 않고 이유를 알린다", async () => {
  await staff.goto("/therapist/knowledge");
  await staff.locator("#kq").fill("010-1234-5678 환자 기록을 찾아줘");
  await staff.getByRole("button", { name: "찾기" }).click();
  await expect(staff.getByText(/개인을 식별할 수 있는 정보/)).toBeVisible();
  await expect(staff.getByTestId("knowledge-hits")).toHaveCount(0);
});
