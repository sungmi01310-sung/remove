import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_WEB_PORT } from "./env";

/**
 * STEP 15 AI 치료 일지 초안 — 실제 로컬 LLM(Ollama) 브라우저 E2E.
 * 녹음(가짜 마이크 · 생성 음성) → 실제 Whisper 전사 → 치료사 수정·확정 → 일지 생성 → Worker → FastAPI → **실제 LLM 추론**
 * → SOAP·근거 화면 → 편집(Revision) → 근거 확인 → 확정.
 *
 * - 상담 문장은 직접 쓴 합성 문장이며 실제 환자 발화가 아니다. 평가 데이터셋(dataset_v1)의 문장도 아니다.
 * - 모델 출력 문장 자체는 단언하지 않는다(품질 평가는 docs/122). 출처·근거 연결·안전 규칙·검토 흐름만 확인한다.
 * - CI에는 LLM 모델이 없어 실행하지 않는다: E2E_REAL_LLM=1 일 때만 실행(실행 방법: docs/124).
 */
const API = `http://localhost:${E2E_API_PORT}/api/v1`;
const ORIGIN = `http://localhost:${E2E_WEB_PORT}`;
const PATIENT = "patient04.demo@example.test";
const THERAPIST = "therapist02.demo@example.test";
const CONSENTS = ["AUDIO_RECORDING", "AUDIO_TRANSCRIPTION_PROCESSING", "AUDIO_STORAGE", "CONSULTATION_TRANSCRIPT_STORAGE", "AI_THERAPY_NOTE_GENERATION"];
const LINES = [
  { speaker: "PATIENT", text: "왼쪽 무릎이 계단 내려갈 때 아파요. 10점 만점에 6점 정도요." },
  { speaker: "THERAPIST", text: "오늘은 스쿼트를 열 번씩 세 세트 했고, 다음 주에 다시 확인하겠습니다." },
];
const shotDir = process.env.E2E_SCREENSHOT_DIR;

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(E2E_DEMO_PASSWORD);
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

async function apiCall(page: Page, method: "GET" | "POST", p: string, data?: unknown) {
  const csrf = (await page.context().cookies()).find((c) => c.name === "remove_csrf")?.value ?? "";
  const headers = { "x-csrf-token": decodeURIComponent(csrf), origin: ORIGIN, "content-type": "application/json" };
  return method === "GET" ? page.request.get(`${API}${p}`, { headers }) : page.request.post(`${API}${p}`, { headers, data: data ?? {} });
}

test("15a 실제 LLM 일지 초안 → 근거 확인 → 편집 → 치료사 확정", async ({ page, browser }) => {
  test.skip(process.env.E2E_REAL_LLM !== "1", "실제 Ollama 모델이 있는 환경에서만 실행(E2E_REAL_LLM=1)");
  test.setTimeout(900_000);
  await login(page, PATIENT);
  for (const consentType of CONSENTS) {
    expect((await apiCall(page, "POST", "/patients/me/consents", { consentType, policyVersion: "e2e-2026-12" })).ok()).toBe(true);
  }
  const patientId = ((await (await apiCall(page, "GET", "/patients/me")).json()).data as { id: string }).id;

  const tc = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const tp = await tc.newPage();
  await login(tp, THERAPIST);
  await tp.goto(`/therapist/patients/${patientId}/consultations`);
  await tp.getByTestId("consultation-title").fill("E2E 일지 초안(합성 상담)");
  await tp.getByTestId("consultation-create").click();
  await tp.getByTestId("consultation-link").first().click();
  await tp.getByTestId("participants-confirmed").check();
  await tp.getByTestId("rec-audio-start").click();
  await tp.waitForTimeout(10_000);
  await tp.getByTestId("rec-audio-stop").click();
  await tp.getByTestId("rec-audio-upload").click();
  await expect(tp.getByTestId("recording-row").first()).toHaveAttribute("data-status", "REVIEW_REQUIRED", { timeout: 180_000 });
  await tp.getByTestId("open-transcript").first().click();
  await expect(tp.getByTestId("transcript-editor")).toBeVisible();

  // 전사본을 합성 상담 문장으로 교정한다. 남는 세그먼트는 임상 사실이 없는 인사말로 바꾼다.
  const count = await tp.getByTestId("transcript-segments").locator("li").count();
  expect(count).toBeGreaterThanOrEqual(LINES.length);
  for (let i = 0; i < count; i += 1) {
    const line = LINES[i] ?? { speaker: "THERAPIST", text: "네, 수고하셨습니다." };
    await tp.getByTestId(`segment-text-${i}`).fill(line.text);
    await tp.getByTestId(`segment-speaker-${i}`).selectOption(line.speaker);
  }
  await tp.getByTestId("transcript-save").click();
  await expect(tp.getByTestId("segment-0")).toContainText("수정됨", { timeout: 15_000 });
  await expect(tp.getByTestId("note-generate")).toBeDisabled(); // 확정 전에는 생성 불가
  await tp.getByTestId("confirm-critical").check();
  await tp.getByTestId("transcript-finalize").click();
  await expect(tp.getByTestId("transcript-finalized")).toBeVisible({ timeout: 15_000 });

  const requestedAt = Date.now();
  await tp.getByTestId("note-generate").click();
  const note = tp.getByTestId("therapy-note");
  await expect(note).toBeVisible({ timeout: 600_000 });
  const visibleAfterMs = Date.now() - requestedAt;
  await expect(note).toHaveAttribute("data-status", "PENDING_REVIEW");
  await expect(note).toHaveAttribute("data-mock", "false");

  const consultationId = new URL(tp.url()).pathname.split("/").pop()!;
  const list = (await (await apiCall(tp, "GET", `/consultations/${consultationId}/therapy-notes`)).json()).data as { notes: Array<{ id: string }> };
  const detail = (await (await apiCall(tp, "GET", `/therapy-notes/${list.notes[0]!.id}`)).json()).data as {
    generation: { providerType: string; modelId: string; modelDigest: string | null; tokenUsage: { promptTokens: number | null; completionTokens: number | null } };
    facts: Array<{ evidence: Array<{ segmentIndex: number; quote: string }> }>;
    sections: Record<string, { status: string; items: unknown[] }>;
  };
  expect(detail.generation.providerType).toBe("OLLAMA");
  expect(detail.generation.modelDigest).toMatch(/^[0-9a-f]{64}$/);
  expect(detail.generation.tokenUsage.completionTokens).toBeGreaterThan(0);
  expect(detail.facts.length).toBeGreaterThan(0);
  expect(detail.facts.every((f) => f.evidence.length > 0)).toBe(true); // 근거 없는 사실은 저장되지 않는다
  if (shotDir) {
    writeFileSync(`${shotDir}/step15-real-llm-run.json`, JSON.stringify({ visibleAfterMs, inputSegments: count, ...detail }, null, 2));
  }

  const panel = tp.getByTestId("therapy-note-panel");
  await tp.getByTestId("note-generation-info").locator("summary").click();
  if (shotDir) await panel.screenshot({ path: `${shotDir}/step15-01-soap-draft.png` });

  // 근거 칩 → 전사 검토 화면의 해당 세그먼트로 이동·강조
  const chip = tp.getByTestId("note-evidence-chip").first();
  const seg = await chip.getAttribute("data-segment");
  await chip.click();
  await expect(tp.getByTestId(`segment-${seg}`)).toBeInViewport({ timeout: 5_000 });
  if (shotDir) await tp.screenshot({ path: `${shotDir}/step15-02-evidence.png` });

  // 치료사 문장 추가 → 새 Revision, 근거 없는 문장은 "치료사 작성"으로 구분
  await tp.getByTestId("note-edit").click();
  await tp.getByTestId("note-add-objective").click();
  await tp.getByTestId("note-section-objective").locator("textarea").last().fill("보행 시 보조 도구를 사용하지 않음(치료사 추가 기록).");
  await tp.getByTestId("note-save").click();
  await expect(tp.locator('[data-testid="note-item"][data-origin="THERAPIST"]')).toHaveCount(1, { timeout: 15_000 });
  await expect(tp.getByTestId("note-approve")).toBeDisabled(); // 근거 확인 체크 전에는 확정 불가
  await tp.getByTestId("note-evidence-reviewed").check();
  if (shotDir) await panel.screenshot({ path: `${shotDir}/step15-03-review.png` });
  await tp.getByTestId("note-approve").click();
  await expect(tp.getByTestId("note-final")).toContainText("확정된 일지", { timeout: 15_000 });
  await expect(tp.getByTestId("note-edit")).toHaveCount(0);
  if (shotDir) await panel.screenshot({ path: `${shotDir}/step15-04-approved.png` });
  await tc.close();
});
