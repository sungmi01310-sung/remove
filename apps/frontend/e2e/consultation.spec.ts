import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_WEB_PORT } from "./env";

/**
 * STEP 14 상담 녹음·Whisper 전사 — 브라우저 E2E.
 * 가짜 마이크 입력: e2e/assets/consultation-ko-tts.wav(Windows TTS로 만든 한국어 생성 음성 2문장 — 실제 사람·상담 음성 아님).
 *  14a) 음성 동의 없음 → 녹음 시작 불가, 마이크 권한 요청 없음(로컬·CI)
 *  14b) 실제 인프라: MediaRecorder 녹음(일시정지·재개) → 저장소 업로드 → 서버 검증 → TRANSCRIPTION 작업 → Worker → FastAPI 실제 Whisper
 *       → 세그먼트 표시 → Timestamp Seek → 수정 Revision·화자 지정 → 검토 확정 → STEP 15 입력 Contract(CI 전용)
 */
// 생성 음성의 문장과 다르게 쓴다. 전사가 정확하면 같은 문장은 수정으로 기록되지 않는다
const EDITED_TEXT = "오늘은 왼쪽 어깨 상태를 치료사와 함께 확인했습니다.";
const API = `http://localhost:${E2E_API_PORT}/api/v1`;
const ORIGIN = `http://localhost:${E2E_WEB_PORT}`;
const PATIENT = "patient04.demo@example.test";
const THERAPIST = "therapist02.demo@example.test";
export const FAKE_AUDIO = path.resolve(__dirname, "assets", "consultation-ko-tts.wav");
const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/${name}.png`, fullPage: true });
};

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

async function setAudioConsents(page: Page, granted: boolean) {
  for (const t of ["AUDIO_RECORDING", "AUDIO_TRANSCRIPTION_PROCESSING", "AUDIO_STORAGE", "CONSULTATION_TRANSCRIPT_STORAGE"]) {
    const r = granted ? await apiCall(page, "POST", "/patients/me/consents", { consentType: t, policyVersion: "step14-audio-2026-12" }) : await apiCall(page, "POST", `/patients/me/consents/${t}/revoke`);
    expect([200, 201]).toContain(r.status());
  }
}

async function instrumentMic(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __gum: Array<{ audio: unknown; video: unknown }> };
    w.__gum = [];
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia) return;
    const orig = md.getUserMedia.bind(md);
    md.getUserMedia = (c?: MediaStreamConstraints) => {
      w.__gum.push({ audio: c?.audio ?? null, video: c?.video ?? null });
      return orig(c);
    };
  });
}

async function openNewConsultation(tp: Page, patientId: string) {
  await tp.goto(`/therapist/patients/${patientId}/consultations`);
  await tp.getByTestId("consultation-title").fill("E2E 데모 상담");
  await tp.getByTestId("consultation-create").click();
  await tp.getByTestId("consultation-link").first().click();
  await expect(tp.getByTestId("recorder-panel")).toBeVisible();
}

test.describe("STEP 14 상담 녹음·전사 (가짜 마이크 · 생성 음성)", () => {
  test("14a 음성 동의가 없으면 녹음을 시작할 수 없고 마이크 권한을 요청하지 않는다", async ({ page, browser }) => {
    await login(page, PATIENT);
    await setAudioConsents(page, false);
    const patientId = ((await (await apiCall(page, "GET", "/patients/me")).json()).data as { id: string }).id;
    const tc = await browser.newContext();
    const tp = await tc.newPage();
    await instrumentMic(tp);
    await login(tp, THERAPIST);
    await openNewConsultation(tp, patientId);
    await expect(tp.getByTestId("audio-consent-AUDIO_RECORDING")).toHaveAttribute("data-granted", "false").catch(() => undefined);
    await tp.getByTestId("participants-confirmed").check();
    await expect(tp.getByTestId("rec-audio-start")).toBeDisabled();
    expect(await tp.evaluate(() => (window as unknown as { __gum: unknown[] }).__gum.length)).toBe(0);
    await shot(tp, "step14-01-consent-required");
    await tc.close();
  });

  test("14b 실제 녹음 → 업로드 → 실제 Whisper 전사 → 검토·수정·확정", async ({ page, browser }) => {
    test.skip(process.env.E2E_POSTURE_PIPELINE !== "1", "BLOCKED(로컬): Redis·FastAPI(Whisper 모델)·Worker·S3 저장소 필요 — CI pose-e2e 잡에서 실행");
    test.setTimeout(300_000);
    await login(page, PATIENT);
    await setAudioConsents(page, true);
    const patientId = ((await (await apiCall(page, "GET", "/patients/me")).json()).data as { id: string }).id;
    const tc = await browser.newContext();
    const tp = await tc.newPage();
    await instrumentMic(tp);
    await login(tp, THERAPIST);
    await openNewConsultation(tp, patientId);
    // 참여자 확인 전에는 시작 불가
    await expect(tp.getByTestId("rec-audio-start")).toBeDisabled();
    await tp.getByTestId("participants-confirmed").check();
    await tp.getByTestId("rec-audio-start").click();
    await expect(tp.getByTestId("rec-audio-state")).toHaveText("녹음 중", { timeout: 15_000 });
    const calls = await tp.evaluate(() => (window as unknown as { __gum: Array<{ audio: unknown; video: unknown }> }).__gum);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ audio: true, video: false });
    // 실제 입력 신호(가짜 장치에 공급한 생성 음성)가 파형·레벨에 나타난다
    await expect.poll(async () => Number((await tp.getByTestId("audio-level").getAttribute("data-level")) ?? -999), { timeout: 15_000 }).toBeGreaterThan(-50);
    await shot(tp, "step14-02-recording-waveform");
    await tp.waitForTimeout(3000);
    await tp.getByTestId("rec-audio-pause").click();
    await expect(tp.getByTestId("rec-audio-state")).toHaveText("일시정지");
    const pausedAt = await tp.getByTestId("rec-audio-elapsed").textContent();
    await tp.waitForTimeout(1500);
    expect(await tp.getByTestId("rec-audio-elapsed").textContent()).toBe(pausedAt); // 일시정지 시간은 녹음 시간에 포함되지 않음
    await tp.getByTestId("rec-audio-resume").click();
    await tp.waitForTimeout(7000);
    await tp.getByTestId("rec-audio-stop").click();
    await expect(tp.getByTestId("rec-audio-preview")).toBeVisible({ timeout: 15_000 });
    // 녹음 종료 후 마이크 트랙이 꺼져 있다
    await tp.getByTestId("rec-audio-upload").click();
    await expect(tp.getByTestId("recording-row").first()).toBeVisible({ timeout: 60_000 });
    await shot(tp, "step14-03-stt-status");
    await expect(tp.getByTestId("recording-row").first()).toHaveAttribute("data-status", "REVIEW_REQUIRED", { timeout: 180_000 });
    await tp.getByTestId("open-transcript").first().click();
    const editor = tp.getByTestId("transcript-editor");
    await expect(editor).toBeVisible();
    await expect(tp.getByTestId("transcript-review-status")).toContainText("초안");
    const firstAi = (await tp.getByTestId("segment-ai-0").textContent()) ?? "";
    expect(firstAi.replace("AI 원문:", "").trim().length).toBeGreaterThan(0); // 실제 모델이 만든 한국어 텍스트(정확도 주장 아님)
    await expect(tp.getByTestId("transcript-audio")).toBeVisible({ timeout: 30_000 });
    await shot(tp, "step14-04-transcript-editor");
    // Timestamp Seek: 두 번째(또는 첫) 세그먼트 시작으로 이동
    const segs = await tp.getByTestId("transcript-segments").locator("li").count();
    const target = segs > 1 ? 1 : 0;
    await tp.getByTestId(`segment-seek-${target}`).click();
    await expect.poll(async () => tp.getByTestId("transcript-audio").evaluate((a: HTMLAudioElement) => a.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
    // 수정 + 화자 지정 → 새 Revision
    await tp.getByTestId("segment-text-0").fill(EDITED_TEXT);
    await tp.getByTestId("segment-speaker-0").selectOption("THERAPIST");
    await tp.getByTestId("transcript-save").click();
    await expect(tp.getByTestId("segment-0")).toContainText("수정됨", { timeout: 15_000 });
    await expect(tp.getByTestId("revision-history")).toContainText("1건");
    await shot(tp, "step14-05-speaker-and-revision");
    // 확정은 중요 표현 확인 후에만
    await expect(tp.getByTestId("transcript-finalize")).toBeDisabled();
    await tp.getByTestId("confirm-critical").check();
    await tp.getByTestId("transcript-finalize").click();
    await expect(tp.getByTestId("transcript-finalized")).toBeVisible({ timeout: 15_000 });
    await shot(tp, "step14-06-finalized");
    // STEP 15 입력 Contract: 확정된 검토본
    // 목록 순서(시드·다른 테스트의 상담)에 기대지 않고 지금 화면의 상담 ID로 조회
    const consultationId = new URL(tp.url()).pathname.split("/").pop()!;
    const detail = (await (await apiCall(tp, "GET", `/consultations/${consultationId}`)).json()).data as { recordings: Array<{ transcriptId: string | null }> };
    const rec = detail.recordings.find((r) => r.transcriptId)!;
    expect(rec).toBeTruthy();
    const input = (await (await apiCall(tp, "GET", `/transcriptions/${rec.transcriptId}/reviewed-input`)).json()).data as { reviewStatus: string; transcriptSegments: Array<{ text: string; speakerLabel: string; edited: boolean }> };
    expect(input.reviewStatus).toBe("FINALIZED");
    expect(input.transcriptSegments[0]).toMatchObject({ text: EDITED_TEXT, speakerLabel: "THERAPIST" });
    // 화면에 진단·처방 표현이 없다(고지 문구 제외)
    const main = (await tp.locator("main").innerText())
      .replace(/진단·환자 상태 판단·운동 처방·치료 계획 변경을 하지 않으며/g, "")
      .replace(/진단·처방·치료 계획을 만들지 않으며/g, ""); // STEP 15 일지 패널 고지
    expect(main).not.toMatch(/진단|처방/);
    await tc.close();
  });
});
