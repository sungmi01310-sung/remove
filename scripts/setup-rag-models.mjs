#!/usr/bin/env node
/**
 * STEP 16 RAG 모델 설치 (Embedding · Cross-Encoder Reranker)
 *
 *   node scripts/setup-rag-models.mjs                        # 기본 모델(manifest.defaultModels)
 *   node scripts/setup-rag-models.mjs --models multilingual-e5-base,bge-m3
 *   node scripts/setup-rag-models.mjs --check [--models ...] # 내려받지 않고 설치 상태·체크섬만 확인(없거나 다르면 실패)
 *
 * - Hugging Face 공식 저장소의 **고정 Revision** 파일만 받는다(resolve/{revision}/{file}).
 * - 파일별 크기·SHA-256을 manifest와 비교하고 하나라도 다르면 설치하지 않는다(임시 파일 → 검증 → rename).
 * - 설치 위치: apps/ai-server/models/rag/{modelId}/{revision}/ (Git 미포함). Revision별로 분리 보관한다.
 * - 모델 다운로드는 이 스크립트만 한다. AI 서버는 실행 중 외부 저장소에 접근하지 않는다(로컬 파일만 사용).
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(root, 'apps', 'ai-server', 'app', 'rag', 'model_manifest.json'), 'utf8'));
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const ids = opt('--models', manifest.defaultModels.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
const checkOnly = args.includes('--check');
const baseDir = path.join(root, 'apps', 'ai-server', 'models', 'rag');

async function verified(p, spec) {
  const st = await stat(p).catch(() => null);
  if (!st || st.size !== spec.size) return false;
  const h = createHash('sha256');
  await pipeline(createReadStream(p), h);
  return h.digest('hex') === spec.sha256;
}

let failed = false;
for (const id of ids) {
  const m = manifest.models[id];
  if (!m) {
    console.error(`unknown model: ${id} (manifest: ${Object.keys(manifest.models).join(', ')})`);
    process.exit(2);
  }
  const dir = path.join(baseDir, id, m.revision);
  let fetched = false;
  for (const [file, spec] of Object.entries(m.files)) {
    const target = path.join(dir, ...file.split('/'));
    if (await verified(target, spec)) {
      console.log(`ok       ${id}/${file}`);
      continue;
    }
    if (checkOnly) {
      console.error(`MISSING  ${id}/${file} (없음 또는 체크섬 불일치)`);
      failed = true;
      continue;
    }
    await mkdir(path.dirname(target), { recursive: true });
    const url = `${manifest.source}/${m.upstreamModelId}/resolve/${m.revision}/${file}`;
    const tmp = `${target}.download`;
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(`download failed ${res.status}: ${url}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
    if (!(await verified(tmp, spec))) {
      await rm(tmp, { force: true });
      throw new Error(`checksum mismatch: ${id}/${file}`);
    }
    await rename(tmp, target);
    fetched = true;
    console.log(`fetched  ${id}/${file} (${spec.size} bytes, sha256 ok)`);
  }
  // 설치 시각은 로컬 기록용(무결성 근거가 아님 — 로드 시 체크섬을 다시 확인한다)
  if (fetched) await writeFile(path.join(dir, 'INSTALLED.json'), JSON.stringify({ modelId: id, revision: m.revision, installedAt: new Date().toISOString() }, null, 2));
}
if (failed) process.exit(1);
