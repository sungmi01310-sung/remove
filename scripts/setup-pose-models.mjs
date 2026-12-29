#!/usr/bin/env node
/**
 * MediaPipe Pose Landmarker 자산 설치 (STEP 08)
 *
 *   node scripts/setup-pose-models.mjs                 # lite+full 모델, WASM, 테스트 자산(기본)
 *   node scripts/setup-pose-models.mjs --variants full,lite,heavy
 *   node scripts/setup-pose-models.mjs --no-fixtures
 *   node scripts/setup-pose-models.mjs --no-wasm      (node_modules 없이 모델·테스트 이미지만 — Python CI)
 *
 * - 모델: 공식 경로(storage.googleapis.com/mediapipe-models, 버전 고정 float16/1)에서 내려받아 SHA-256 검증
 *   → apps/frontend/public/models/pose/ (브라우저가 자체 서버에서 받음), apps/ai-server/models/pose/ (Python)
 * - WASM: node_modules/@mediapipe/tasks-vision/wasm 에서 복사(체크섬 검증) → apps/frontend/public/wasm/mediapipe/
 * - 테스트 자산: MediaPipe 공식 포즈 테스트 이미지·기대 좌표 → ai-server tests/fixtures/pose, frontend e2e/fixtures/pose
 *   (브라우저 가짜 카메라용 MJPEG도 생성: 같은 JPEG를 반복 연결)
 * 체크섬이 다르면 파일을 쓰지 않고 실패한다. 내려받은 파일은 Git에 커밋하지 않는다(.gitignore).
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(root, 'scripts', 'pose-models.manifest.json'), 'utf8'));
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const variants = opt('--variants', 'lite,full').split(',').map((s) => s.trim()).filter(Boolean);
const withFixtures = !args.includes('--no-fixtures');
const withWasm = !args.includes('--no-wasm');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const exists = async (p) => !!(await stat(p).catch(() => null));

async function verifiedFile(p, expected) {
  if (!(await exists(p))) return false;
  return sha256(await readFile(p)) === expected;
}

async function download(url, expected) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed ${res.status}: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha256(buf);
  if (got !== expected) throw new Error(`checksum mismatch for ${url}\n expected ${expected}\n got      ${got}`);
  return buf;
}

async function writeVerified(target, buf) {
  await mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.part`;
  await writeFile(tmp, buf);
  await rename(tmp, target);
}

async function ensure(targets, url, expected, label) {
  const missing = [];
  for (const t of targets) if (!(await verifiedFile(t, expected))) missing.push(t);
  if (missing.length === 0) return console.log(`✓ ${label} (이미 설치, 체크섬 일치)`);
  const buf = await download(url, expected);
  for (const t of missing) await writeVerified(t, buf);
  console.log(`↓ ${label} (${(buf.length / 1024 / 1024).toFixed(1)} MB, sha256 ${expected.slice(0, 12)}…)`);
}

for (const v of variants) {
  const m = manifest.models[v];
  if (!m) throw new Error(`unknown variant: ${v}`);
  await ensure(
    [path.join(root, 'apps/frontend/public/models/pose', m.file), path.join(root, 'apps/ai-server/models/pose', m.file)],
    m.url,
    m.sha256,
    `model ${v}`,
  );
}

if (withWasm) {
const wasmSrc = path.join(root, manifest.wasm.source);
const wasmDst = path.join(root, 'apps/frontend/public/wasm/mediapipe');
await mkdir(wasmDst, { recursive: true });
for (const [file, expected] of Object.entries(manifest.wasm.files)) {
  const src = path.join(wasmSrc, file);
  const got = sha256(await readFile(src));
  if (got !== expected) throw new Error(`WASM checksum mismatch: ${file} (설치된 @mediapipe/tasks-vision 버전이 manifest와 다름)`);
  const dst = path.join(wasmDst, file);
  if (!(await verifiedFile(dst, expected))) await copyFile(src, dst);
}
console.log(`✓ WASM ${Object.keys(manifest.wasm.files).length}개 (@mediapipe/tasks-vision ${manifest.sdk.version})`);
}

if (withFixtures) {
  const fx = manifest.fixtures;
  for (const name of ['pose.jpg', 'pose_landmarks.pbtxt']) {
    await ensure(
      [path.join(root, 'apps/ai-server/tests/fixtures/pose', name), path.join(root, 'apps/frontend/e2e/fixtures/pose', name)],
      fx[name].url,
      fx[name].sha256,
      `fixture ${name}`,
    );
  }
  // 가짜 카메라 입력(MJPEG)은 E2E global setup이 만든다(Chromium은 짝수 해상도만 허용 → 1280×720으로 레터박스 재인코딩)
}
console.log('완료');
