#!/usr/bin/env node
/**
 * Whisper STT 모델 설치 (STEP 14)
 *
 *   node scripts/setup-stt-models.mjs                 # whisper-small(기본 모델)
 *   node scripts/setup-stt-models.mjs --models whisper-tiny,whisper-base,whisper-small
 *   node scripts/setup-stt-models.mjs --check         # 내려받지 않고 설치 상태·체크섬만 확인(없거나 다르면 실패)
 *
 * - 공식 배포처(Hugging Face Systran/faster-whisper-*)에서 **고정 Revision**의 파일만 받는다(resolve/{revision}/{file}).
 * - 파일별 SHA-256·크기를 manifest와 비교하고, 하나라도 다르면 쓰지 않고 실패한다(임시 파일 → 검증 → rename).
 * - 설치 위치: apps/ai-server/models/stt/{modelId}/{revision}/ (Git 미포함). 버전(Revision)별로 분리 보관한다.
 * - 모델 다운로드 외에는 네트워크를 쓰지 않는다. 상담 음성·전사 데이터는 어디로도 보내지 않는다(추론은 로컬).
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(root, 'scripts', 'stt-models.manifest.json'), 'utf8'));
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const ids = opt('--models', 'whisper-small').split(',').map((s) => s.trim()).filter(Boolean);
const checkOnly = args.includes('--check');
const baseDir = path.join(root, 'apps', 'ai-server', 'models', 'stt');

async function fileSha256(p) {
  const h = createHash('sha256');
  const { createReadStream } = await import('node:fs');
  await pipeline(createReadStream(p), h);
  return h.digest('hex');
}
const exists = async (p) => !!(await stat(p).catch(() => null));

async function verified(p, spec) {
  const st = await stat(p).catch(() => null);
  if (!st || st.size !== spec.size) return false;
  return (await fileSha256(p)) === spec.sha256;
}

let failed = false;
for (const id of ids) {
  const m = manifest.models[id];
  if (!m) {
    console.error(`unknown model: ${id} (manifest: ${Object.keys(manifest.models).join(', ')})`);
    process.exit(2);
  }
  const dir = path.join(baseDir, id, m.modelRevision);
  await mkdir(dir, { recursive: true });
  for (const [file, spec] of Object.entries(m.files)) {
    const target = path.join(dir, file);
    if (await verified(target, spec)) {
      console.log(`ok       ${id}/${file}`);
      continue;
    }
    if (checkOnly) {
      console.error(`MISSING  ${id}/${file} (없음 또는 체크섬 불일치)`);
      failed = true;
      continue;
    }
    const url = `${manifest.source}/${m.upstreamModelId}/resolve/${m.modelRevision}/${file}`;
    const tmp = `${target}.download`;
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(`download failed ${res.status}: ${url}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
    if (!(await verified(tmp, spec))) {
      await rm(tmp, { force: true });
      throw new Error(`checksum mismatch: ${id}/${file}`);
    }
    await rename(tmp, target);
    console.log(`fetched  ${id}/${file} (${spec.size} bytes, sha256 ok)`);
  }
  if (!(await exists(path.join(dir, 'model.bin')))) failed = true;
}
if (failed) process.exit(1);
