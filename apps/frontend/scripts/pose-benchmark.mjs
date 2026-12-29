/**
 * STEP 08 브라우저 Pose 추론 벤치마크(실측).
 *
 *   node apps/frontend/scripts/pose-benchmark.mjs [--url http://localhost:3000] [--seconds 10] [--out docs/assets/step08/benchmark-results.json]
 *
 * - 대상: /dev/pose?bench=1 (개발 서버 또는 NEXT_PUBLIC_ENABLE_POSE_DEV_PAGE=true 빌드)
 * - 입력: 브라우저 가짜 카메라 = MediaPipe 공식 테스트 이미지(1280×720 MJPEG, e2e global setup이 생성). 실제 환자 영상 아님.
 * - 조건: 모델 LITE/FULL × 실행 경로 Worker/메인 스레드 × GPU 시도/CPU 강제. 조건마다 새 브라우저(모델 파일 HTTP 캐시 없음).
 * - 측정: 모델 다운로드+SHA-256, 초기화(WASM 컴파일 포함), 첫 추론까지, 측정 구간의 입력·추론·렌더 FPS, 평균·중앙값·p95 추론 시간,
 *         Backpressure로 버린 프레임 수, 실제 추론 좌표로 만든 30프레임 배치의 JSON 크기·gzip 크기(기록 FPS 10 기준 초당 전송량 환산).
 * - 같은 PC·같은 입력에서의 상대 비교용 값이며 다른 장치 성능을 대표하지 않는다. 측정하지 않은 값은 null로 남긴다.
 */
import { gzipSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const URL_BASE = opt("--url", "http://localhost:3000");
const SECONDS = Number(opt("--seconds", "10"));
const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const OUT = path.resolve(ROOT, opt("--out", "docs/assets/step08/benchmark-results.json"));
const CAMERA = path.resolve(import.meta.dirname, "..", "e2e", "fixtures", "pose", "pose-1280x720.mjpeg");

const CONDITIONS = [];
for (const variant of ["LITE", "FULL"]) for (const pathKind of ["worker", "main"]) for (const gpu of ["1", "0"]) CONDITIONS.push({ variant, path: pathKind, gpu });

const stats = (xs) => {
  if (!xs.length) return { n: 0, mean: null, median: null, p95: null };
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
  return { n: s.length, mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2), median: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2) };
};

async function run(c) {
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${CAMERA}`],
  });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`${URL_BASE}/dev/pose?bench=1&variant=${c.variant}&path=${c.path}&gpu=${c.gpu}`);
    const t0 = Date.now();
    await page.getByRole("button", { name: "카메라 시작" }).click();
    await page.waitForFunction(() => window.__poseBench && window.__poseBench.engine() && window.__poseBench.perf().inferredFrames > 0, null, { timeout: 120_000 });
    const readyWallMs = Date.now() - t0;
    await page.waitForTimeout(2000); // 워밍업
    const before = await page.evaluate(() => ({ perf: window.__poseBench.perf(), n: window.__poseBench.durations().length, t: performance.now() }));
    const renderSamples = [];
    const inputSamples = [];
    for (let i = 0; i < SECONDS; i++) {
      await page.waitForTimeout(1000);
      const p = await page.evaluate(() => window.__poseBench.perf());
      renderSamples.push(p.renderFps);
      inputSamples.push(p.inputFps);
    }
    const after = await page.evaluate(() => ({ perf: window.__poseBench.perf(), durations: window.__poseBench.durations(), engine: window.__poseBench.engine(), frames: window.__poseBench.frames(), t: performance.now() }));
    const elapsed = (after.t - before.t) / 1000;
    const window_ = after.durations.slice(before.n);
    const frames = after.frames.slice(-30);
    const batch = { schemaVersion: "1.0", batchId: "00000000-0000-4000-8000-000000000000", sequenceNumber: 1, segmentIndex: 0, firstTimestampMs: frames[0]?.relativeTimeMs ?? 0, lastTimestampMs: frames.at(-1)?.relativeTimeMs ?? 0, frameCount: frames.length, frames };
    const raw = Buffer.byteLength(JSON.stringify(batch));
    const gz = gzipSync(Buffer.from(JSON.stringify(batch))).byteLength;
    return {
      condition: { variant: c.variant, requestedPath: c.path === "main" ? "MAIN_THREAD" : "WORKER", gpuRequested: c.gpu === "1" },
      actual: { executionPath: after.engine.executionPath, delegate: after.engine.delegate, gpuFallbackReason: after.engine.gpuFallbackReason ?? null },
      load: { modelFetchAndVerifyMs: +after.engine.modelFetchMs.toFixed(1), initMs: +after.engine.initMs.toFixed(1), firstInferenceMs: after.perf.firstInferenceMs === null ? null : +after.perf.firstInferenceMs.toFixed(1), buttonToFirstResultWallMs: readyWallMs },
      window: {
        seconds: +elapsed.toFixed(2),
        inferenceFps: +((after.perf.inferredFrames - before.perf.inferredFrames) / elapsed).toFixed(2),
        inputFpsMeanOf1sWindows: stats(inputSamples).mean,
        renderFpsMeanOf1sWindows: stats(renderSamples).mean,
        droppedBusy: after.perf.droppedBusy - before.perf.droppedBusy,
        throttled: after.perf.throttled - before.perf.throttled,
        detectedRatio: +((after.perf.detectedFrames - before.perf.detectedFrames) / Math.max(1, after.perf.inferredFrames - before.perf.inferredFrames)).toFixed(3),
        inferenceMs: stats(window_),
      },
      payload30Frames: { frames: frames.length, jsonBytes: raw, gzipBytes: gz, compressionRatio: +(raw / gz).toFixed(2), bytesPerSecondAt10FpsJson: Math.round((raw / Math.max(1, frames.length)) * 10), bytesPerSecondAt10FpsGzip: Math.round((gz / Math.max(1, frames.length)) * 10) },
    };
  } finally {
    await browser.close();
  }
}

const results = [];
for (const c of CONDITIONS) {
  process.stdout.write(`${c.variant} ${c.path} gpu=${c.gpu} ... `);
  try {
    const r = await run(c);
    results.push(r);
    console.log(`${r.actual.executionPath}/${r.actual.delegate} infer ${r.window.inferenceFps} fps, mean ${r.window.inferenceMs.mean} ms, p95 ${r.window.inferenceMs.p95} ms`);
  } catch (e) {
    results.push({ condition: c, error: String(e.message ?? e).slice(0, 300) });
    console.log(`FAILED: ${String(e.message ?? e).slice(0, 200)}`);
  }
}

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(
  OUT,
  JSON.stringify(
    {
      measuredAt: new Date().toISOString(),
      note: "실측(같은 PC·같은 입력의 상대 비교). 브라우저가 측정한 값이며 서버 독립 측정이 아님. 다른 장치 성능을 대표하지 않음.",
      environment: { platform: `${os.type()} ${os.release()}`, cpu: os.cpus()[0]?.model ?? null, cores: os.cpus().length, browser: process.env.PLAYWRIGHT_CHANNEL || "chromium(playwright)", headless: true, input: "MediaPipe 공식 테스트 이미지 pose.jpg → 1280×720 MJPEG 가짜 카메라(30fps)", secondsPerCondition: SECONDS },
      results,
    },
    null,
    2,
  ) + "\n",
);
console.log(`→ ${path.relative(ROOT, OUT)}`);
