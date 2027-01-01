/**
 * STEP 20 녹음 일시정지·재개 때 소리가 빠지는지 잰다(실제 Edge의 MediaRecorder, 가짜 마이크 = 음성 WAV 파일).
 *
 *   node e2e/tools/recorder-pause.mjs <입력.wav> <출력 폴더> [회차=3]
 *
 * 서비스의 use-audio-recorder.ts와 같은 호출(audio: true, 같은 MIME, start(1000), pause(), resume())을 쓴다.
 * 녹음 파일과 pause()/resume()을 부른 시각을 저장한다. 비교는 evaluation/speech/pause.py가 한다.
 */
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [wav, out, rounds = "3"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const server = createServer((_, res) => res.setHeader("content-type", "text/html").end("<title>recorder</title>"));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
for (let i = 0; i < Number(rounds); i++) {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.resolve(wav)}%noloop`] });
  const page = await browser.newPage();
  await page.goto(`http://localhost:${server.address().port}/`);
  const r = await page.evaluate(async (round) => {
    const wait = (ms) => new Promise((x) => setTimeout(x, ms));
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    const ctx = new AudioContext();
    ctx.createMediaStreamSource(stream).connect(ctx.createAnalyser());
    const mimeType = "audio/webm;codecs=opus";
    const rec = new MediaRecorder(stream, { mimeType });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    const done = new Promise((x) => (rec.onstop = x));
    rec.start(1000);
    const t0 = performance.now();
    const pauses = [];
    for (let k = 0; k < 6; k++) {
      await wait(2600 + 137 * ((k + round) % 4));
      rec.pause();
      const a = performance.now() - t0;
      await wait(900 + 50 * k);
      rec.resume();
      pauses.push([a, performance.now() - t0]);
    }
    await wait(2600);
    rec.stop();
    const stopped = performance.now() - t0;
    await done;
    stream.getTracks().forEach((t) => t.stop());
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let s = "";
    for (let j = 0; j < bytes.length; j += 32768) s += String.fromCharCode(...bytes.subarray(j, j + 32768));
    return { pauses, stopped, data: btoa(s), userAgent: navigator.userAgent };
  }, i);
  await browser.close();
  writeFileSync(path.join(out, `rec-${i}.webm`), Buffer.from(r.data, "base64"));
  writeFileSync(path.join(out, `rec-${i}.json`), JSON.stringify({ pauses: r.pauses, stoppedMs: r.stopped, userAgent: r.userAgent }));
}
server.close();
