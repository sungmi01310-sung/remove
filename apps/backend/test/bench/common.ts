import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '../pose/helpers.js';
import { createTestClient } from '../database/test-db.js';
import { ORIGIN, TEST_CSRF_SECRET, TEST_JWT_SECRET } from '../auth/helpers.js';

/**
 * STEP 20 부하 측정 공용 도구. 서버는 컴파일된 dist/main.js를 별도 프로세스로 띄우고, 부하는 이 프로세스에서 만든다.
 * 결과는 apps/ai-server/evaluation/results/<engine>/ 에 Python 평가와 같은 형식으로 쓴다. 측정한 값만 쓴다.
 */
export const BACKEND = path.resolve(import.meta.dirname, '../..');
export const RESULTS = path.resolve(BACKEND, '../ai-server/evaluation/results');

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const r2 = (x: number) => Math.round(x * 100) / 100;
export const mb = (b: number) => Math.round((b / 1048576) * 10) / 10;

/** 분위수는 최근접 순위. 표본 100개 미만이면 p99를 쓰지 않는다 */
export function stats(xs: number[]) {
  if (!xs.length) return null;
  const s = xs.toSorted((a, b) => a - b);
  const q = (p: number) => r2(s[Math.max(0, Math.ceil(p * s.length) - 1)]!);
  return { n: s.length, meanMs: r2(s.reduce((a, b) => a + b, 0) / s.length), p50Ms: q(0.5), p95Ms: q(0.95), ...(s.length >= 100 ? { p99Ms: q(0.99) } : {}), minMs: r2(s[0]!), maxMs: r2(s.at(-1)!) };
}

const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
const git = (...a: string[]) => execFileSync('git', a, { cwd: BACKEND, encoding: 'utf8' }).trim();

export interface BenchResult {
  engine: string;
  name: string;
  config: Record<string, unknown>;
  metrics: Record<string, unknown>;
  latency?: Record<string, unknown> | null;
  memory?: Record<string, unknown> | null;
  sampleCount: number;
  limitations: string[];
  startedAt: string;
}

export function writeResult(r: BenchResult): string {
  const configHash = createHash('sha256').update(JSON.stringify(sorted(r.config))).digest('hex');
  const runId = `${r.startedAt.replace(/[-:]/g, '').slice(0, 15)}-${r.engine}-${r.name}-${configHash.slice(0, 8)}`;
  const doc = {
    schemaVersion: '1',
    runId,
    engine: r.engine,
    name: r.name,
    status: 'COMPLETED',
    reason: null,
    dataset: { datasetId: 'synthetic-load', version: '1', hash: null, split: null, dataType: 'SYNTHETIC' },
    modelVersion: null,
    modelHash: null,
    algorithmVersion: null,
    config: r.config,
    configHash,
    seed: null,
    gitCommit: git('rev-parse', 'HEAD'),
    gitDirty: git('status', '--porcelain', '--untracked-files=no', '--', '.') !== '',
    hardware: { cpu: cpus()[0]?.model.trim() ?? null, logicalCpus: cpus().length, physicalCores: null, ramGiB: Math.round(totalmem() / 2 ** 30 * 10) / 10, gpu: null },
    softwareEnvironment: { node: process.version, platform: process.platform },
    sampleCount: r.sampleCount,
    metrics: r.metrics,
    latency: r.latency ?? null,
    memory: r.memory ?? null,
    limitations: r.limitations,
    startedAt: r.startedAt,
  };
  const dir = path.join(RESULTS, r.engine);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${runId}.json`);
  writeFileSync(file, `${JSON.stringify(doc, null, 1)}\n`, { flag: 'wx' });
  return file;
}

export interface Server {
  base: string;
  metrics: () => Promise<Record<string, number>>;
  proc: ChildProcess;
  stop: () => Promise<void>;
}

/** 컴파일된 API 서버를 별도 프로세스로 시작하고 준비될 때까지 기다린다 */
export async function startServer(port: number, env: Record<string, string> = {}): Promise<Server> {
  const metricsPort = port + 100;
  const proc = spawn(process.execPath, ['dist/main.js'], {
    cwd: BACKEND,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      METRICS_PORT: String(metricsPort),
      DATABASE_URL: process.env.TEST_DATABASE_URL!,
      FRONTEND_URL: ORIGIN,
      AI_SERVER_URL: 'http://127.0.0.1:9',
      JWT_ACCESS_SECRET: TEST_JWT_SECRET,
      CSRF_SECRET: TEST_CSRF_SECRET,
      JWT_ACCESS_TTL: '1h',
      RATE_LIMIT_STORE: 'memory',
      RATE_LIMIT_MAX: '10000',
      LOG_LEVEL: 'error',
      ...env,
    },
  });
  const base = `http://127.0.0.1:${port}`;
  for (const end = Date.now() + 60_000; ; await sleep(200)) {
    if (proc.exitCode !== null) throw new Error(`server exited ${proc.exitCode}`);
    if (await fetch(`${base}/api/v1/health/live`).then((r) => r.ok, () => false)) break;
    if (Date.now() > end) throw new Error('server start timeout');
  }
  return {
    base,
    proc,
    metrics: async () => {
      const text = await (await fetch(`http://127.0.0.1:${metricsPort}/metrics`)).text();
      const pick = (n: string) => Number(new RegExp(`^${n}(?:\\{[^}]*\\})? ([\\d.e+-]+)$`, 'm').exec(text)?.[1] ?? NaN);
      return {
        rssMb: mb(pick('remove_backend_process_resident_memory_bytes')),
        heapUsedMb: mb(pick('remove_backend_nodejs_heap_size_used_bytes')),
        cpuSeconds: r2(pick('remove_backend_process_cpu_seconds_total')),
        eventLoopLagP99Ms: r2(pick('remove_backend_nodejs_eventloop_lag_p99_seconds') * 1000),
      };
    },
    stop: async () => {
      if (proc.exitCode !== null) return;
      const gone = new Promise((r) => proc.once('exit', r));
      proc.kill();
      await gone;
    },
  };
}

/** 다른 프로세스의 서버에 붙는 HTTP 클라이언트(supertest는 URL 문자열도 받는다) */
export async function remoteClient(base: string, email: string): Promise<Client> {
  const c = new Client({ getHttpServer: () => base } as unknown as INestApplication);
  const r = await c.login(email);
  if (r.status !== 200) throw new Error(`login ${r.status} ${JSON.stringify(r.body)}`);
  return c;
}

export const prismaClient = createTestClient;
export const freeMb = () => mb(freemem());
