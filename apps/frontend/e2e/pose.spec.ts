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
