import { expect, test, type Page, type WebSocket } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_WEB_PORT } from "./env";
import { poseFixtureAvailable } from "./pose-camera-fixture";

/**
 * STEP 13 실시간 운동 분석 — 브라우저 E2E.
 * 구분(문서 101):
 *  A) 실제 브라우저 MediaPipe(공식 테스트 이미지 가짜 카메라) + 동의(E) 없으면 좌표 미전송 — 13a
 *  B) Socket 합성 동작(반복 인식) — 백엔드 실제 Socket.IO 통합 테스트(test/live)에서 검증(여기서는 하지 않음)
 *  C) 실제 인프라: 실제 모델 좌표 → WebSocket → 서버 잠정 처리 → 치료사 모니터 → 기록 종료 → STEP 10 확정 분석(FastAPI) — 13b
 *  D) 실제 사람 동작 정확도 — 수행하지 않음(가짜 카메라는 정지 이미지라 반복 수는 0이어야 한다)
 */
test.skip(!poseFixtureAvailable(), "가짜 카메라 입력 없음 — yarn setup:pose-models 후 E2E 실행");

const API = `http://localhost:${E2E_API_PORT}/api/v1`;
const ORIGIN = `http://localhost:${E2E_WEB_PORT}`;
const PATIENT = "patient05.demo@example.test";
const THERAPIST = "therapist02.demo@example.test";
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

async function apiCall(page: Page, method: "GET" | "POST", path: string, data?: unknown) {
  const csrf = (await page.context().cookies()).find((c) => c.name === "remove_csrf")?.value ?? "";
  const headers = { "x-csrf-token": decodeURIComponent(csrf), origin: ORIGIN, "content-type": "application/json" };
  return method === "GET" ? page.request.get(`${API}${path}`, { headers }) : page.request.post(`${API}${path}`, { headers, data: data ?? {} });
}

async function setConsents(page: Page, granted: string[]) {
  for (const t of ["CAMERA", "AI_PROCESSING", "LANDMARK_DATA_STORAGE", "LIVE_REMOTE_ANALYSIS", "LIVE_THERAPIST_MONITORING"]) {
    const r = granted.includes(t) ? await apiCall(page, "POST", "/patients/me/consents", { consentType: t, policyVersion: "step13-live-2026-12" }) : await apiCall(page, "POST", `/patients/me/consents/${t}/revoke`);
    expect([200, 201]).toContain(r.status());
  }
}

/** Socket.IO WebSocket 프레임 기록(live 네임스페이스) */
function recordSockets(page: Page) {
  const sent: string[] = [];
  const received: string[] = [];
  const urls: string[] = [];
  page.on("websocket", (ws: WebSocket) => {
    urls.push(ws.url());
    ws.on("framesent", (f) => sent.push(String(f.payload)));
    ws.on("framereceived", (f) => received.push(String(f.payload)));
  });
  return { sent, received, urls };
}

async function selectLateral(page: Page) {
  const catalog = (await (await apiCall(page, "GET", "/exercise-analysis/catalog")).json()).data as Array<{ exerciseTemplateId: string; exerciseType: string }>;
  const lateral = catalog.find((c) => c.exerciseType === "LATERAL_ARM_RAISE")!;
  await page.getByTestId("exercise-select").selectOption(lateral.exerciseTemplateId);
  await page.getByTestId("exercise-side").selectOption("LEFT");
  await expect(page.getByTestId("exercise-view")).toHaveValue("FRONT");
}

async function startCameraAndTrack(page: Page) {
  await page.getByRole("button", { name: "카메라 시작" }).click();
  await expect(page.getByTestId("pose-tracking")).toHaveAttribute("data-state", "TRACKING", { timeout: 120_000 });
}

test.describe("STEP 13 실시간 분석 (실제 모델 · 가짜 카메라)", () => {
  test("13a 원격 분석 동의(E)가 없으면 브라우저 미리보기만 — WebSocket 연결·좌표 전송 없음", async ({ page }) => {
    const ws = recordSockets(page);
    await login(page, PATIENT);
    await setConsents(page, ["CAMERA", "AI_PROCESSING"]);
    await page.goto("/patient/analysis/exercise");
    await expect(page.getByTestId("consent-LIVE_REMOTE_ANALYSIS")).toHaveAttribute("data-granted", "false");
    await selectLateral(page);
    await startCameraAndTrack(page);
    await expect(page.getByTestId("exercise-live-angle")).toHaveAttribute("data-reason", "OK", { timeout: 10_000 });
    await expect(page.getByTestId("live-panel")).toContainText("브라우저 미리보기만");
    await expect(page.getByTestId("live-toggle")).toHaveCount(0);
    await page.waitForTimeout(2000);
    expect(ws.urls.filter((u) => u.includes("socket.io"))).toHaveLength(0);
    expect(ws.sent.join("")).not.toContain("live:frame-batch");
    await shot(page, "step13-01-preview-only-no-consent");
  });

  test("13b 실제 모델 좌표 → WebSocket → 서버 잠정 분석 → 치료사 모니터(원본 좌표 없음) → 기록 종료 → STEP 10 확정 분석", async ({ page, browser }) => {
    test.skip(process.env.E2E_POSTURE_PIPELINE !== "1", "BLOCKED(로컬): Redis·FastAPI·Worker·S3 저장소 필요 — CI pose-e2e 잡에서 실행");
    test.setTimeout(300_000);
    const pws = recordSockets(page);
    await login(page, PATIENT);
    await setConsents(page, ["CAMERA", "AI_PROCESSING", "LANDMARK_DATA_STORAGE", "LIVE_REMOTE_ANALYSIS", "LIVE_THERAPIST_MONITORING"]);
    const patientId = ((await (await apiCall(page, "GET", "/patients/me")).json()).data as { id: string }).id;
    await page.goto("/patient/analysis/exercise");
    await selectLateral(page);
    await startCameraAndTrack(page);
    await page.getByTestId("live-toggle").click();
    await page.getByTestId("rec-start").click();
    await expect(page.getByTestId("pose-recording")).toHaveAttribute("data-state", "RECORDING");
    await expect(page.getByTestId("live-connection")).toHaveText("연결됨", { timeout: 20_000 });

    // 치료사(다른 브라우저 컨텍스트): 실시간 확인 화면
    const tc = await browser.newContext();
    const tp = await tc.newPage();
    const tws = recordSockets(tp);
    await login(tp, THERAPIST);
    await tp.goto(`/therapist/patients/${patientId}/live`);
    await expect(tp.getByTestId("live-connection")).toHaveText("연결됨", { timeout: 20_000 });

    // 서버가 실제 좌표 Batch를 처리(수락 수 증가) — 정지 이미지이므로 반복 수는 0
    await expect.poll(async () => Number(/수락 (\d+)/.exec((await page.getByTestId("live-counters").textContent()) ?? "")?.[1] ?? 0), { timeout: 30_000 }).toBeGreaterThanOrEqual(5);
    await expect(page.getByTestId("live-count")).toHaveText("0");
    await expect(page.getByTestId("live-charts")).toBeVisible();
    await expect.poll(async () => tws.received.filter((r) => r.includes("live:metrics")).length, { timeout: 20_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(3000);
    await shot(page, "step13-02-patient-live-panel");
    await shot(tp, "step13-03-therapist-live-monitor");

    // 전송 내용: 좌표 숫자만(이미지·영상 없음), Ticket은 URL에 없음
    const batches = pws.sent.filter((s) => s.includes("live:frame-batch"));
    expect(batches.length).toBeGreaterThan(0);
    expect(pws.sent.join("")).not.toMatch(/data:image|base64,|video\//);
    expect(pws.urls.every((u) => !/ticket=/.test(u))).toBe(true);
    // 치료사가 받은 프레임에는 원본 Landmark가 없다
    expect(tws.received.join("")).not.toContain("landmarks");

    // 기록 종료 → 실시간 세션 종료 → 잠정 요약
    await page.getByTestId("rec-finish").click();
    await expect(page.getByTestId("rec-completed")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("live-result-summary")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("live-provisional-count")).toContainText("잠정 반복 0회");

    // 치료사: 확정 분석 요청(기존 STEP 10 MOTION_ANALYSIS → BullMQ → FastAPI)
    await expect(tp.getByTestId("therapist-live-ended")).toBeVisible({ timeout: 20_000 });
    const before = ((await (await apiCall(tp, "GET", `/patients/${patientId}/exercise-analysis-results`)).json()).data as unknown[]).length;
    await tp.getByTestId("live-final-analysis").click();
    await expect
      .poll(async () => ((await (await apiCall(tp, "GET", `/patients/${patientId}/exercise-analysis-results`)).json()).data as unknown[]).length, { timeout: 120_000, intervals: [2000] })
      .toBeGreaterThan(before);
    await expect(tp.getByTestId("live-result-summary")).toContainText("확정 분석 완료", { timeout: 30_000 });
    await shot(tp, "step13-04-therapist-final-analysis-linked");
    // 화면에 진단·처방·응급 감시 표현이 없다(고지 문구의 부정 표현 제외)
    const text = (await tp.locator("main").innerText()).replace(/응급 (상황 감시나|감시 기능)[^.]*\./g, "").replace(/진단·처방·강도 조절 판단에 사용하지 않으며/g, "");
    expect(text).not.toMatch(/진단|처방|부상 위험|낙상 위험|정확도 \d/);
    await tc.close();
  });
});
