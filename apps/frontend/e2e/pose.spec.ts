import { expect, test, type Page } from "@playwright/test";
import { E2E_API_PORT, E2E_DEMO_PASSWORD, E2E_WEB_PORT } from "./env";
import { officialExpectedLandmarks, poseFixtureAvailable, toLetterboxed } from "./pose-camera-fixture";

/**
 * STEP 08 실시간 Pose E2E — 실제 MediaPipe 모델 파일(체크섬 검증) + 브라우저 가짜 카메라.
 * 카메라 입력: MediaPipe 공식 테스트 이미지 pose.jpg(Apache-2.0)를 1280×720 MJPEG로 만든 것(실제 환자 영상 아님).
 * Mock 모델을 쓰지 않는다. 좌표 정확도는 공식 기대값(pose_landmarks.pbtxt)과 비교한다.
 */
test.skip(!poseFixtureAvailable(), "가짜 카메라 입력 없음 — yarn setup:pose-models 후 E2E 실행(global setup이 MJPEG 생성)");

const API = `http://localhost:${E2E_API_PORT}/api/v1`;
const ORIGIN = `http://localhost:${E2E_WEB_PORT}`;
const STORAGE = Boolean(process.env.E2E_STORAGE_ENDPOINT);
/** E2E_SCREENSHOT_DIR가 있으면 문서용 화면을 저장(입력은 공식 테스트 이미지, Apache-2.0) */
const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/${name}.png`, fullPage: true });
};
const shotPath = (name: string) => (process.env.E2E_SCREENSHOT_DIR ? `${process.env.E2E_SCREENSHOT_DIR}/${name}.png` : undefined);
// CI(E2E_REQUIRE_STORAGE=1)에서는 저장소가 없으면 skip 대신 실패
if (process.env.E2E_REQUIRE_STORAGE === "1" && !STORAGE) throw new Error("E2E_REQUIRE_STORAGE=1인데 E2E_STORAGE_ENDPOINT가 없습니다.");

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
  for (const t of ["CAMERA", "AI_PROCESSING", "LANDMARK_DATA_STORAGE"]) {
    const r = granted.includes(t) ? await apiCall(page, "POST", "/patients/me/consents", { consentType: t, policyVersion: "step08-pose-2026-12" }) : await apiCall(page, "POST", `/patients/me/consents/${t}/revoke`);
    expect([200, 201]).toContain(r.status());
  }
}

/** getUserMedia 호출 횟수·요청 제약 기록(권한 요청 시점·마이크 미요청 확인용) */
async function instrumentCamera(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __gum: Array<{ audio: unknown }> };
    w.__gum = [];
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia) return;
    const orig = md.getUserMedia.bind(md);
    md.getUserMedia = (c?: MediaStreamConstraints) => {
      w.__gum.push({ audio: c?.audio ?? null });
      return orig(c);
    };
  });
}
const gumCalls = (page: Page) => page.evaluate(() => (window as unknown as { __gum: Array<{ audio: unknown }> }).__gum);

/** STEP 11: 확인 기반 MOTION_ANALYSIS 결과가 생길 때까지(최대 90초) — 결과 수 반환 */
async function motionCount(page: Page, patientId: string): Promise<number> {
  const r = await (await apiCall(page, "GET", `/patients/${patientId}/exercise-analysis-results`)).json();
  return Array.isArray(r.data) ? r.data.length : 0;
}

async function waitForMotion(page: Page, patientId: string, before: number): Promise<number> {
  for (let i = 0; i < 90; i++) {
    const n = await motionCount(page, patientId);
    if (n > before) return n;
    await page.waitForTimeout(1000);
  }
  return 0;
}

async function startCameraAndTrack(page: Page) {
  await page.getByRole("button", { name: "카메라 시작" }).click();
  await expect(page.getByTestId("pose-tracking")).toHaveAttribute("data-state", "TRACKING", { timeout: 120_000 });
}

test.describe("STEP 08 실시간 Pose (실제 모델 · 가짜 카메라)", () => {
  test("01 동의 전에는 카메라를 켤 수 없고, 버튼을 누르기 전에는 권한을 요청하지 않는다 · 마이크 미요청", async ({ page }) => {
    await instrumentCamera(page);
    await login(page, "patient01.demo@example.test");
    await setConsents(page, []);
    await page.goto("/patient/analysis/pose");
    await expect(page.getByTestId("consent-RAW_VIDEO")).toHaveAttribute("data-granted", "false");
    await expect(page.getByRole("button", { name: "카메라 시작" })).toBeDisabled();
    await shot(page, "01-consent-required");
    // 화면에서 A·B 동의
    await page.getByTestId("consent-CAMERA").getByRole("button", { name: "동의" }).click();
    await page.getByTestId("consent-AI_PROCESSING").getByRole("button", { name: "동의" }).click();
    await expect(page.getByRole("button", { name: "카메라 시작" })).toBeEnabled();
    expect(await gumCalls(page)).toHaveLength(0);
    // 좌표 저장(C) 없이: 미리보기만, 기록 버튼 비활성
    await startCameraAndTrack(page);
    const calls = await gumCalls(page);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(calls.every((c) => c.audio === false)).toBe(true);
    await expect(page.getByTestId("rec-start")).toBeDisabled();
  });

  test("02 실제 모델 추론: 33개 관절 · 공식 기대 좌표와 일치(허용 오차 0.03) · Worker 실행 · 스켈레톤 그리기", async ({ page }) => {
    await login(page, "patient01.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING"]);
    await page.goto("/patient/analysis/pose");
    await page.getByRole("switch", { name: /Landmark Inspector/ }).click();
    await startCameraAndTrack(page);
    await expect(page.getByTestId("pose-runtime")).toContainText("Web Worker");
    const rows = page.getByTestId("landmark-inspector").locator("tbody tr");
    await expect(rows).toHaveCount(33);
    const coords = await rows.evaluateAll((trs) => trs.map((tr) => [Number(tr.children[2]!.textContent), Number(tr.children[3]!.textContent)]));
    const expected = officialExpectedLandmarks().map((p) => toLetterboxed(p.x, p.y));
    const diffs = coords.map(([x, y], i) => Math.max(Math.abs(x! - expected[i]!.x), Math.abs(y! - expected[i]!.y)));
    expect(Math.max(...diffs), `max diff ${Math.max(...diffs).toFixed(4)}`).toBeLessThan(0.03);
    // 오버레이 Canvas에 실제로 그려졌는지(투명이 아닌 픽셀)
    const painted = await page.getByTestId("pose-canvas").evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) n++;
      return n;
    });
    expect(painted).toBeGreaterThan(500);
    await page.waitForTimeout(1500);
    await shot(page, "02-realtime-skeleton-inspector");
    // 계산하지 않은 지표를 표시하지 않는다
    await expect(page.locator("main")).not.toContainText(/정확도\s*\d|회복률|보행 위험|균형 점수|체형 점수/);
  });

  test("03 모델 파일 오류: 체크섬 불일치·파일 없음 → 오류 표시, 좌표를 만들어 보여 주지 않는다", async ({ page }) => {
    await login(page, "patient01.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING"]);
    await page.route("**/models/pose/*.task", (route) => route.fulfill({ status: 200, body: Buffer.from("corrupted model bytes"), contentType: "application/octet-stream" }));
    await page.goto("/patient/analysis/pose");
    await page.getByRole("button", { name: "카메라 시작" }).click();
    await expect(page.getByText("MODEL_CHECKSUM_MISMATCH")).toBeVisible({ timeout: 60_000 });
    await shot(page, "03-model-checksum-error");
    await expect(page.getByTestId("pose-tracking")).toHaveCount(0);
    await page.unroute("**/models/pose/*.task");
    await page.route("**/models/pose/*.task", (route) => route.fulfill({ status: 404, body: "" }));
    await page.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.getByText("MODEL_NOT_FOUND")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("pose-tracking")).toHaveCount(0);
  });

  test("04 동의 철회(AI 처리) → 카메라·추론 즉시 중지", async ({ page }) => {
    await login(page, "patient01.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING"]);
    await page.goto("/patient/analysis/pose");
    await startCameraAndTrack(page);
    await page.getByTestId("consent-AI_PROCESSING").getByRole("button", { name: "철회" }).click();
    await expect(page.getByText("카메라가 꺼져 있습니다.")).toBeVisible();
    await expect(page.getByRole("button", { name: "카메라 시작" })).toBeDisabled();
    const live = await page.locator("video").evaluate((v: HTMLVideoElement) => {
      const s = v.srcObject as MediaStream | null;
      return s ? s.getTracks().filter((t) => t.readyState === "live").length : 0;
    });
    expect(live).toBe(0);
  });

  test("05 좌표 기록: 배치 전송(프레임마다 요청 안 함) → 완료 → 서버 저장·출처 CLIENT_MODEL, 영상 미전송", async ({ page }) => {
    test.skip(!STORAGE, "BLOCKED: S3 호환 저장소 없음(E2E_STORAGE_ENDPOINT 미설정) — CI pose-e2e 잡(RustFS)에서 실행");
    const batchBodies: string[] = [];
    let otherUploads = 0;
    page.on("request", (req) => {
      if (req.method() !== "POST" || !req.url().startsWith(API)) return;
      const body = req.postData() ?? "";
      if (req.url().includes("/landmark-batches")) batchBodies.push(body);
      if (/data:image|base64|video\//i.test(body)) otherUploads++;
    });
    await login(page, "patient01.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING", "LANDMARK_DATA_STORAGE"]);
    await page.goto("/patient/analysis/pose");
    await startCameraAndTrack(page);
    await page.getByTestId("rec-start").click();
    await expect(page.getByTestId("pose-recording")).toHaveAttribute("data-state", "RECORDING");
    await expect.poll(async () => Number(await page.getByTestId("rec-sent").textContent()), { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
    await page.getByTestId("rec-finish").click();
    await expect(page.getByTestId("rec-completed")).toBeVisible({ timeout: 60_000 });
    await shot(page, "05-recording-completed");
    // 요청 수 = 배치 수(프레임 수보다 훨씬 적다), 본문은 좌표 JSON만
    const frames = batchBodies.reduce((n, b) => n + (JSON.parse(b) as { frameCount: number }).frameCount, 0);
    expect(batchBodies.length).toBeLessThan(frames);
    expect(otherUploads).toBe(0);
    for (const b of batchBodies) expect(Object.keys(JSON.parse(b)).sort()).toEqual(["batchId", "firstTimestampMs", "frameCount", "frames", "lastTimestampMs", "schemaVersion", "segmentIndex", "sequenceNumber"]);
    const list = await (await apiCall(page, "GET", "/patients/me/pose-sessions")).json();
    const s = list.data[0];
    expect(s).toMatchObject({ status: "COMPLETED", inferenceSource: "CLIENT_MODEL", clientStats: { provenance: "CLIENT_REPORTED" } });
    expect(s.storedFrameCount).toBe(frames);
    expect(s.model.checksum).toMatch(/^[0-9a-f]{64}$/);
    await expect(page.getByTestId("pose-session-list")).toContainText("완료");
  });

  test("06 좌표 저장 동의(C) 철회 → 진행 중 기록 즉시 중단", async ({ page }) => {
    test.skip(!STORAGE, "BLOCKED: S3 호환 저장소 없음(E2E_STORAGE_ENDPOINT 미설정) — CI pose-e2e 잡(RustFS)에서 실행");
    await login(page, "patient01.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING", "LANDMARK_DATA_STORAGE"]);
    await page.goto("/patient/analysis/pose");
    await startCameraAndTrack(page);
    await page.getByTestId("rec-start").click();
    await expect(page.getByTestId("pose-recording")).toHaveAttribute("data-state", "RECORDING");
    await page.getByTestId("consent-LANDMARK_DATA_STORAGE").getByRole("button", { name: "철회" }).click();
    await expect(page.getByTestId("pose-recording")).toHaveAttribute("data-state", "CANCELLED");
    const list = await (await apiCall(page, "GET", "/patients/me/pose-sessions")).json();
    expect(list.data[0]).toMatchObject({ status: "CANCELLED", failureReason: "CONSENT_REVOKED" });
  });

  test("08 자세 분석: 정면 선택 → 기록 → 치료사 분석 요청 → 실제 Python 결과 → 검토·공개 → 환자 조회", async ({ page, browser }) => {
    test.skip(process.env.E2E_POSTURE_PIPELINE !== "1", "BLOCKED(로컬): Redis·FastAPI·Worker·S3 저장소 필요 — CI pose-e2e 잡에서 실행");
    test.setTimeout(240_000);
    // 환자 동의(A·B·C)
    // patient03 = therapist.demo 담당 환자(Seed)
    await login(page, "patient03.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING", "LANDMARK_DATA_STORAGE"]);
    const me = await (await apiCall(page, "GET", "/patients/me")).json();
    const patientId = me.data.id as string;
    // 치료사: 정면 선택 → 기록(8초: 준비 2초 + 분석 5초) → 완료
    const tc = await browser.newContext();
    const tp = await tc.newPage();
    await login(tp, "therapist.demo@example.test");
    await tp.goto(`/therapist/patients/${patientId}/analysis/pose`);
    await tp.getByTestId("capture-view").selectOption("FRONT");
    await startCameraAndTrack(tp);
    await tp.getByTestId("rec-start").click();
    await expect(tp.getByTestId("pose-recording")).toHaveAttribute("data-state", "RECORDING");
    await tp.waitForTimeout(8500);
    await tp.getByTestId("rec-finish").click();
    await expect(tp.getByTestId("rec-completed")).toBeVisible({ timeout: 60_000 });
    await shot(tp, "step09-01-front-pose-capture");
    // 분석 요청 → 상태 폴링 → 완료
    await tp.getByTestId("request-posture-analysis").first().click();
    await expect(tp.getByTestId("posture-request").first()).toContainText("완료", { timeout: 90_000 });
    const detail = tp.getByTestId("posture-result-detail");
    await expect(detail).toBeVisible({ timeout: 30_000 });
    await expect(tp.getByTestId("metric-SHOULDER_TILT_DEG").getByTestId("metric-value")).toHaveText(/°$/);
    await expect(detail).toContainText("SERVER_GEOMETRY");
    // 계산하지 않은 점수·진단 문구 없음
    await expect(tp.getByTestId("posture-results")).not.toContainText(/자세 점수|정상 범위|거북목|척추측만|회복률/);
    await shot(tp, "step09-10-posture-analysis-result");
    // X-ray 스타일 요약: 표의 값과 카드의 값이 같고, 360° 버튼·카드 선택이 실제로 동작한다
    const xray = tp.getByTestId("posture-xray");
    const cell = await tp.getByTestId("metric-SHOULDER_TILT_DEG").getByTestId("metric-value").innerText();
    await expect(tp.getByTestId("xray-card-SHOULDER_TILT_DEG")).toContainText(cell);
    await expect(xray).toContainText("표준 골격 모형입니다");
    await expect(xray).not.toContainText(/체지방|점수|정상 범위/);
    await expect(tp.getByTestId("xray-canvas")).toHaveAttribute("data-yaw", "0");
    await expect(tp.getByTestId("xray-canvas")).toHaveAttribute("data-ready", "true", { timeout: 30_000 });
    await tp.setViewportSize({ width: 1280, height: 1200 }); // 고정 머리글이 모형을 가리지 않게
    await xray.screenshot({ path: shotPath("posture-xray-01-front") });
    await tp.getByLabel("모형 방향").fill("40");
    await tp.getByTestId("xray-card-HIP_LINE_TILT_DEG").click();
    await expect(tp.getByTestId("xray-card-HIP_LINE_TILT_DEG")).toHaveAttribute("aria-pressed", "true");
    await expect(tp.getByTestId("xray-canvas")).toHaveAttribute("data-yaw", "40");
    await xray.screenshot({ path: shotPath("posture-xray-02-rotated") });
    await tp.getByTestId("xray-spin").click();
    await expect.poll(async () => Number(await tp.getByTestId("xray-canvas").getAttribute("data-yaw"))).toBeGreaterThan(80);
    await tp.getByTestId("xray-spin").click();
    await tp.setViewportSize({ width: 390, height: 844 });
    await tp.getByLabel("모형 방향").fill("0");
    await expect.poll(() => tp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await tp.setViewportSize({ width: 390, height: 1600 });
    await xray.screenshot({ path: shotPath("posture-xray-03-mobile") });
    await tp.setViewportSize({ width: 1280, height: 900 });
    // 검토 → 공개
    await tp.getByTestId("review-approve").click();
    await expect(detail).toContainText("검토 완료");
    await tp.getByTestId("publish").click();
    await expect(tp.getByTestId("publish")).toHaveText("공개됨");
    await shot(tp, "step09-11-therapist-review");
    await tc.close();
    // 환자: 공개된 결과 조회
    await page.goto("/patient/analysis/pose");
    await expect(page.getByTestId("posture-result-detail")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("posture-review")).toHaveCount(0); // 환자는 검토 기능 없음
    await shot(page, "step09-12-patient-published-result");
  });

  test("09 운동 동작 분석: 운동·측면 선택 → 측정 관절 강조·임시 각도 → 기록 → 실제 Python 분석 → 그래프·반복 목록 → 검토·공개 → 환자 조회", async ({ page, browser }) => {
    test.skip(process.env.E2E_POSTURE_PIPELINE !== "1", "BLOCKED(로컬): Redis·FastAPI·Worker·S3 저장소 필요 — CI pose-e2e 잡에서 실행");
    test.setTimeout(240_000);
    // 가짜 카메라 입력은 '정지 이미지'(공식 테스트 이미지)다 → 실제 반복 동작이 없으므로 반복 수는 0회 또는 판정 불가여야 한다.
    // (정지 이미지를 움직임으로 꾸미지 않는다. 반복 인식 정확도는 합성 좌표 테스트·파이프라인 E2E 05에서 검증)
    await login(page, "patient03.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING", "LANDMARK_DATA_STORAGE"]);
    const me = await (await apiCall(page, "GET", "/patients/me")).json();
    const patientId = me.data.id as string;
    const tc = await browser.newContext();
    const tp = await tc.newPage();
    await login(tp, "therapist.demo@example.test");
    const catalog = (await (await apiCall(tp, "GET", "/exercise-analysis/catalog")).json()).data as Array<{ exerciseTemplateId: string; exerciseType: string }>;
    const lateral = catalog.find((c) => c.exerciseType === "LATERAL_ARM_RAISE");
    expect(lateral, "Seed의 데모 운동 분석 정의(옆으로 팔 들기)").toBeTruthy();
    await tp.goto(`/therapist/patients/${patientId}/analysis/exercise`);
    await tp.getByTestId("exercise-select").selectOption(lateral!.exerciseTemplateId);
    await tp.getByTestId("exercise-side").selectOption("LEFT");
    await expect(tp.getByTestId("exercise-view")).toHaveValue("FRONT"); // 정의가 허용한 유일한 촬영 방향
    await expect(tp.getByTestId("exercise-metric-info")).toContainText("23–11–13");
    await startCameraAndTrack(tp);
    // 임시 각도 미리보기: 값 또는 측정 불가 사유(둘 중 하나) — 「임시」 표시
    const live = tp.getByTestId("exercise-live-angle");
    await expect(live).toContainText("임시");
    await expect(live).not.toHaveAttribute("data-reason", "NO_FRAME", { timeout: 10_000 });
    await shot(tp, "step10-01-exercise-capture-live-angle");
    await tp.getByTestId("rec-start").click();
    await expect(tp.getByTestId("pose-recording")).toHaveAttribute("data-state", "RECORDING");
    await tp.waitForTimeout(8500);
    await tp.getByTestId("rec-finish").click();
    await expect(tp.getByTestId("rec-completed")).toBeVisible({ timeout: 60_000 });
    const sessions = (await (await apiCall(tp, "GET", `/patients/${patientId}/pose-sessions`)).json()).data as Array<{ exerciseTemplateId: string | null; analyzedBodySide: string | null; captureView: string }>;
    expect(sessions[0]).toMatchObject({ exerciseTemplateId: lateral!.exerciseTemplateId, analyzedBodySide: "LEFT", captureView: "FRONT" });
    // 분석 요청 → 폴링 → 결과
    await tp.getByTestId("request-exercise-analysis").first().click();
    await expect(tp.getByTestId("exercise-request").first()).toContainText("완료", { timeout: 90_000 });
    const detail = tp.getByTestId("exercise-result-detail");
    await expect(detail).toBeVisible({ timeout: 30_000 });
    await expect(tp.getByTestId("exercise-rep-count")).toHaveText(/^(0회|판정 불가)$/);
    await expect(detail).toContainText("서버 기하 계산");
    await expect(tp.getByTestId("exercise-limitations")).toContainText("각도계 측정값이 아님");
    // 고지 문구의 부정 표현("점수를 매기지 않습니다")만 제외하고, 나머지 결과 화면 전체에서 금지어를 검사한다.
    const exerciseResultsText = (await tp.getByTestId("exercise-results").innerText()).replace("점수를 매기지 않습니다", "");
    expect(exerciseResultsText).not.toMatch(/점수|정상 범위|비정상|회복률|처방/);
    await shot(tp, "step10-02-exercise-analysis-result");
    // 검토 → 공개
    await tp.getByTestId("exercise-review-approve").click();
    await expect(detail).toContainText("검토 완료");
    await tp.getByTestId("exercise-publish").click();
    await expect(tp.getByTestId("exercise-publish")).toHaveText("공개됨");
    await shot(tp, "step10-03-exercise-therapist-review");
    await tc.close();
    // 환자: 공개된 결과 조회(검토 기능 없음)
    await page.goto("/patient/analysis/exercise");
    await expect(page.getByTestId("exercise-result-detail")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("exercise-review")).toHaveCount(0);
    await shot(page, "step10-04-patient-published-exercise-result");
  });

  test("09a 운동 촬영 화면(환자): 서버 카탈로그 운동 선택 → 측정 관절 강조 → 실제 모델 좌표로 임시 각도 표시(기록 동의 없으면 미리보기만)", async ({ page }) => {
    await login(page, "patient03.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING"]);
    await page.goto("/patient/analysis/exercise");
    const res = await apiCall(page, "GET", "/exercise-analysis/catalog");
    expect(res.status(), await res.text()).toBe(200);
    const catalog = (await res.json()).data as Array<{ exerciseTemplateId: string; exerciseType: string }>;
    const lateral = catalog.find((c) => c.exerciseType === "LATERAL_ARM_RAISE")!;
    await page.getByTestId("exercise-select").selectOption(lateral.exerciseTemplateId);
    await page.getByTestId("exercise-side").selectOption("LEFT");
    await expect(page.getByTestId("exercise-view")).toHaveValue("FRONT");
    // 좌표 저장 동의(C)가 없으면 기록 버튼은 비활성 — 미리보기만
    await startCameraAndTrack(page);
    const live = page.getByTestId("exercise-live-angle");
    await expect(live).toHaveAttribute("data-reason", "OK", { timeout: 10_000 });
    await expect(page.getByTestId("live-angle-value")).toHaveText(/^\d+°$/);
    await expect(page.getByTestId("rec-start")).toBeDisabled();
    await shot(page, "step10-00-exercise-live-angle-patient");
  });

  test("10 AI 운동 인식: 운동 선택 없이 기록 → 실제 PyTorch 모델 분류 → 치료사 확인 → STEP 10 동작 분석 요청 → 검토·공개 → 환자 조회 · 관리자 모델 정보", async ({ page, browser }) => {
    test.skip(process.env.E2E_POSTURE_PIPELINE !== "1", "BLOCKED(로컬): Redis·FastAPI(PyTorch)·Worker·S3 저장소 필요 — CI pose-e2e 잡에서 실행");
    test.setTimeout(240_000);
    // CI 분류 모델은 Synthetic 데이터로만 학습한 EXPERIMENTAL 테스트 모델이다(테스트 전용 허용). 입력은 정지 이미지라 어떤 판정이든 허용하고,
    // 실제 모델 실행·결과 표시·확인·연동 흐름을 검증한다(예측 정확도 검증 아님).
    await login(page, "patient03.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING", "LANDMARK_DATA_STORAGE"]);
    const patientId = ((await (await apiCall(page, "GET", "/patients/me")).json()).data.id) as string;
    const tc = await browser.newContext();
    const tp = await tc.newPage();
    await login(tp, "therapist.demo@example.test");
    await tp.goto(`/therapist/patients/${patientId}/analysis/exercise-recognition`);
    await tp.getByTestId("capture-view").selectOption("FRONT");
    await startCameraAndTrack(tp);
    await tp.getByTestId("rec-start").click();
    await expect(tp.getByTestId("pose-recording")).toHaveAttribute("data-state", "RECORDING");
    await tp.waitForTimeout(8500);
    await tp.getByTestId("rec-finish").click();
    await expect(tp.getByTestId("rec-completed")).toBeVisible({ timeout: 60_000 });
    await shot(tp, "step11-01-classify-capture");
    await tp.getByTestId("request-classification").first().click();
    await expect(tp.getByTestId("classification-request").first()).toContainText("완료", { timeout: 90_000 });
    const detail = tp.getByTestId("classification-result-detail");
    await expect(detail).toBeVisible({ timeout: 30_000 });
    await expect(detail).toContainText("Synthetic 데이터로만 학습한 실험용 모델");
    await expect(tp.getByTestId("classification-windows")).toBeVisible();
    await expect(tp.getByTestId("classification-results")).not.toContainText(/정상 범위|비정상|진단합니다|처방/);
    await shot(tp, "step11-02-classification-result");
    // 치료사 확인: 정면 촬영이므로 '팔 옆으로 들기'(정면 정의)를 직접 선택(MANUAL 또는 예측 수용)
    const catalog = (await (await apiCall(tp, "GET", "/exercise-analysis/catalog")).json()).data as Array<{ exerciseTemplateId: string; exerciseType: string }>;
    const lateral = catalog.find((c) => c.exerciseType === "LATERAL_ARM_RAISE")!;
    await tp.getByTestId("confirm-exercise").selectOption(lateral.exerciseTemplateId);
    await tp.getByTestId("confirm-side").selectOption("LEFT");
    await tp.getByTestId("confirm-submit").click();
    await expect(detail).toContainText("치료사 확인 이력");
    const motionBefore = await motionCount(tp, patientId);
    await tp.getByTestId("request-motion-from-confirmation").click();
    await expect(tp.getByTestId("request-motion-from-confirmation")).toBeDisabled({ timeout: 15_000 });
    await tp.getByTestId("classification-review-approve").click();
    await expect(detail).toContainText("검토 완료");
    await tp.getByTestId("classification-publish").click();
    await expect(tp.getByTestId("classification-publish")).toHaveText("공개됨");
    await shot(tp, "step11-03-therapist-confirm-review");
    // STEP 10 결과: 확인한 운동·측면으로 실제 기하 분석 완료(정지 입력 → 0회 또는 판정 불가)
    const jobs = await waitForMotion(tp, patientId, motionBefore);
    expect(jobs).toBe(motionBefore + 1);
    await tp.goto(`/therapist/patients/${patientId}/analysis/exercise`);
    await expect(tp.getByTestId("exercise-result-detail")).toBeVisible({ timeout: 30_000 });
    await shot(tp, "step11-04-step10-linked-result");
    await tc.close();
    await page.goto("/patient/analysis/exercise-recognition");
    await expect(page.getByTestId("classification-result-detail")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("classification-confirm")).toHaveCount(0);
    await shot(page, "step11-05-patient-published-classification");
    // 관리자: 모델 정보(개인정보 없음) — 실제 평가 산출물
    const ac = await browser.newContext();
    const ap = await ac.newPage();
    await login(ap, "admin.demo@example.test");
    await ap.goto("/admin/models");
    await expect(ap.getByTestId("model-availability")).toContainText("사용 가능", { timeout: 30_000 });
    await expect(ap.getByTestId("experiment-table")).toContainText("random-forest");
    await expect(ap.getByTestId("confusion-matrix")).toBeVisible();
    await shot(ap, "step11-06-admin-model-dashboard");
    // STEP 20: 결과 파일에서 읽은 평가 요약과, 실행하지 않은 평가의 이유
    await expect(ap.getByTestId("evaluation-summary")).toContainText("Macro F1");
    await expect(ap.getByTestId("evaluation-summary")).toContainText("재활 전문가 평가");
    await ap.getByTestId("evaluation-summary").scrollIntoViewIfNeeded();
    await shot(ap, "step20-01-admin-evaluation");
    await ap.getByTestId("tab-real").click();
    await expect(ap.getByTestId("model-evaluation")).toContainText("미평가");
    await ac.close();
  });

  test("11 AI 보행 분석: 보행 프로토콜 선택 → 30 FPS 기록 → 실제 보행 엔진 → 품질 차단 결과 표시(정지 이미지) → 검토·공개 → 환자 조회", async ({ page, browser }) => {
    test.skip(process.env.E2E_POSTURE_PIPELINE !== "1", "BLOCKED(로컬): Redis·FastAPI·Worker·S3 저장소 필요 — CI pose-e2e 잡에서 실행");
    test.setTimeout(240_000);
    // 가짜 카메라 입력은 정지 이미지(공식 테스트 이미지)이며 실효 추론 FPS도 낮다 → 실제 엔진이 보행 이벤트를 검출하지 않고
    // INSUFFICIENT_DATA/NOT_ANALYZABLE을 반환해야 한다(품질 차단 경로 검증). 실제 보행 이벤트 검출은 파이프라인 E2E 07(Synthetic 좌표)에서 검증.
    await login(page, "patient03.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING", "LANDMARK_DATA_STORAGE"]);
    const patientId = ((await (await apiCall(page, "GET", "/patients/me")).json()).data.id) as string;
    const tc = await browser.newContext();
    const tp = await tc.newPage();
    await login(tp, "therapist.demo@example.test");
    await tp.goto("/therapist/gait");
    await expect(tp.getByTestId("gait-patient-picker")).toBeVisible({ timeout: 30_000 });
    await tp.goto(`/therapist/patients/${patientId}/analysis/gait`);
    await expect(tp.getByTestId("gait-setup")).toBeVisible();
    await tp.getByTestId("gait-view").selectOption("LEFT_SIDE");
    await tp.getByTestId("gait-direction").selectOption("IMAGE_RIGHT_TO_LEFT");
    await tp.getByTestId("gait-mode").selectOption("OVERGROUND");
    await startCameraAndTrack(tp);
    await expect(tp.getByTestId("gait-live-status")).toBeVisible();
    await tp.getByTestId("rec-start").click();
    await expect(tp.getByTestId("pose-recording")).toHaveAttribute("data-state", "RECORDING");
    await expect(tp.getByTestId("pose-recording-stats")).toContainText("기록 FPS 30");
    await tp.waitForTimeout(6500);
    await tp.getByTestId("rec-finish").click();
    await expect(tp.getByTestId("rec-completed")).toBeVisible({ timeout: 60_000 });
    await shot(tp, "step12-01-gait-capture");
    await tp.getByTestId("request-gait").first().click();
    await expect(tp.getByTestId("gait-request").first()).toContainText("완료", { timeout: 90_000 });
    const detail = tp.getByTestId("gait-result-detail");
    await expect(detail).toBeVisible({ timeout: 30_000 });
    // 실제 엔진 결과: 정지 이미지 → 걸음 수 미확정(0으로 채우지 않음), 사유 표시
    await expect(tp.getByTestId("gait-quality")).toHaveText(/데이터 부족|분석 불가|지원하지 않는 촬영 조건/);
    await expect(tp.getByTestId("gait-step-count")).toHaveText("미확정");
    await expect(tp.getByTestId("gait-insufficient")).toBeVisible();
    await expect(tp.getByTestId("gait-limitations")).toContainText("cm·m/s");
    const gaitText = (await tp.getByTestId("gait-results").innerText()).replace(/정상 여부를 판정하지 않으며|회복·악화·치료 효과를 뜻하지 않음/g, "");
    expect(gaitText).not.toMatch(/정상 보행|비정상|진단합니다|낙상 위험이|처방|점수/);
    await shot(tp, "step12-02-gait-result-quality-blocked");
    await tp.getByTestId("gait-review-approve").click();
    await expect(detail).toContainText("검토 완료");
    await tp.getByTestId("gait-publish").click();
    await expect(tp.getByTestId("gait-publish")).toHaveText("공개됨");
    await shot(tp, "step12-03-therapist-review-publish");
    await tc.close();
    await page.goto("/patient/gait");
    await expect(page.getByTestId("gait-result-detail")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("gait-review")).toHaveCount(0);
    await shot(page, "step12-04-patient-published-gait");
  });

  test("07 치료사: 환자 동의는 읽기 전용 · ADMIN은 좌표 기록 API에 접근할 수 없다", async ({ page, browser }) => {
    // 환자 ID 확인(앞 시나리오가 동의를 바꾼 patient01과 분리 — E2E는 서버 시각이 고정돼 같은 시각의 동의 이력이 생기지 않게 한다)
    await login(page, "patient03.demo@example.test");
    await setConsents(page, ["CAMERA", "AI_PROCESSING"]);
    const me = await (await apiCall(page, "GET", "/patients/me")).json();
    const patientId = me.data.id as string;
    const t = await browser.newContext();
    const tp = await t.newPage();
    await login(tp, "therapist.demo@example.test");
    await tp.goto(`/therapist/patients/${patientId}/analysis/pose`);
    await expect(tp.getByTestId("consent-CAMERA")).toHaveAttribute("data-granted", "true");
    await expect(tp.getByTestId("pose-consents").getByRole("button")).toHaveCount(0);
    await expect(tp.getByRole("button", { name: "카메라 시작" })).toBeEnabled();
    await shot(tp, "07-therapist-readonly-consent");
    await t.close();
    const a = await browser.newContext();
    const ap = await a.newPage();
    await login(ap, "admin.demo@example.test");
    expect((await apiCall(ap, "GET", `/patients/${patientId}/pose-sessions`)).status()).toBe(403);
    expect((await apiCall(ap, "POST", "/pose-sessions", { patientId })).status()).toBe(403);
    await a.close();
  });
});
