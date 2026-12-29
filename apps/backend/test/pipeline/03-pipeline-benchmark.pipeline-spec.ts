/**
 * STEP 07 전 구간 벤치마크 (실제 PostgreSQL + Redis/BullMQ + FastAPI). 합성 좌표만 사용한다.
 * 측정값은 DB에 기록된 실제 타임스탬프에서 계산하며, 결과를 Markdown 표로 표준 출력에 남긴다(CI 로그).
 * PIPELINE_CHECK(NumPy 수치 연산)의 파이프라인 오버헤드이며 AI 모델 추론 성능이 아니다.
 */
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Client, createApp, fixtures, idem, setTestEnv, waitFor, type TestApp } from './helpers.js';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} 환경변수가 필요합니다(docs/43 참고).`);
  return v;
};

const POINTS = [
  [1, 0],
  [0, 0],
  [0, 1],
];

let t: TestApp;
let worker: INestApplicationContext;
let c: Client;

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const pct = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
  return { avg: s.reduce((a, b) => a + b, 0) / s.length, median: pct(50), p95: pct(95), max: s[s.length - 1]! };
};
const f = (n: number) => n.toFixed(1);

beforeAll(async () => {
  setTestEnv({
    REDIS_URL: need('PIPELINE_REDIS_URL'),
    AI_SERVER_URL: need('PIPELINE_AI_SERVER_URL'),
    AI_INTERNAL_SERVICE_TOKEN: need('PIPELINE_AI_TOKEN'),
    OBJECT_STORAGE_ENDPOINT: need('PIPELINE_STORAGE_ENDPOINT'),
    OBJECT_STORAGE_ACCESS_KEY: need('PIPELINE_STORAGE_ACCESS_KEY'),
    OBJECT_STORAGE_SECRET_KEY: need('PIPELINE_STORAGE_SECRET_KEY'),
    OBJECT_STORAGE_BUCKET: process.env.PIPELINE_STORAGE_BUCKET ?? 'remove-test',
    ENABLE_DEV_PIPELINE_CHECK: 'true',
    AI_QUEUE_NAME: `remove-bench-${randomUUID().slice(0, 8)}`,
    AI_WORKER_CONCURRENCY: '2',
    OUTBOX_POLL_INTERVAL_MS: '100',
  });
  t = await createApp();
  const { WorkerModule } = await import('../../src/worker/worker.module.js');
  const { WorkerRuntime } = await import('../../src/worker/worker-runtime.js');
  worker = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error'] });
  await worker.get(WorkerRuntime).start();
  const fx = fixtures(t.prisma);
  const org = await fx.org();
  const th = await fx.member(org.id, 'THERAPIST');
  c = new Client(t.app);
  await c.login(th.email);
});

afterAll(async () => {
  await worker?.close();
  await t?.close();
});

async function runBatch(total: number, concurrency: number) {
  const ids: string[] = [];
  const wallStart = performance.now();
  for (let i = 0; i < total; i += concurrency) {
    const chunk = await Promise.all(
      Array.from({ length: Math.min(concurrency, total - i) }, async () => {
        const r = await c.post('/dev/ai/pipeline-check', { points: POINTS }, { headers: { 'Idempotency-Key': idem() } });
        return r.body.data.job.id as string;
      }),
    );
    await Promise.all(chunk.map((id) => waitFor(() => t.prisma.aIJob.findUniqueOrThrow({ where: { id } }), (j) => ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(j.status), 60_000, 50)));
    ids.push(...chunk);
  }
  const wallMs = performance.now() - wallStart;
  const jobs = await t.prisma.aIJob.findMany({ where: { id: { in: ids } }, include: { executions: true, pipelineCheckResult: true } });
  const ok = jobs.filter((j) => j.status === 'SUCCEEDED' && j.pipelineCheckResult);
  const m = { e2e: [] as number[], queue: [] as number[], worker: [] as number[], http: [] as number[], inference: [] as number[], save: [] as number[] };
  for (const j of ok) {
    const exec = j.executions.find((e) => e.id === j.pipelineCheckResult!.executionId)!;
    const r = j.pipelineCheckResult!;
    m.e2e.push(j.finishedAt!.getTime() - j.createdAt.getTime());
    m.queue.push(exec.startedAt!.getTime() - j.createdAt.getTime());
    m.worker.push(exec.finishedAt!.getTime() - exec.startedAt!.getTime());
    m.inference.push(r.inferenceDurationMs);
    m.http.push(r.totalProcessingDurationMs - r.inferenceDurationMs);
    m.save.push(Math.max(0, (exec.finishedAt!.getTime() - exec.startedAt!.getTime()) - r.totalProcessingDurationMs));
  }
  return { total, concurrency, success: ok.length, failure: total - ok.length, wallMs, m };
}

describe('전 구간 벤치마크 (실제 인프라)', () => {
  it('단일·동시 5·동시 10 요청의 단계별 소요 시간', async () => {
    await runBatch(3, 1); // warm-up(측정 제외): 연결 풀·JIT·Python 초기화
    const batches = [await runBatch(20, 1), await runBatch(20, 5), await runBatch(20, 10)];
    const lines: string[] = [];
    lines.push(`- 실행 환경: ${os.type()} ${os.release()} · ${os.cpus()[0]?.model ?? 'CPU'} × ${os.cpus().length} · RAM ${(os.totalmem() / 2 ** 30).toFixed(1)}GB · Node ${process.version}`);
    lines.push('- 설정: Worker 동시성 2, FastAPI 동시 실행 2(기본), Outbox 폴링 100ms(테스트 설정; 기본 1000ms)');
    lines.push('');
    lines.push('| 동시성 | 요청 | 성공 | 실패 | 처리량(job/s) | E2E 평균 | E2E 중앙값 | E2E p95 | E2E 최대 | Queue 대기 평균/p95 | Worker 처리 평균/p95 | HTTP 왕복(추론 제외) 평균 | FastAPI 연산 평균 | DB 저장 평균 |');
    lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const b of batches) {
      const e = stats(b.m.e2e);
      const q = stats(b.m.queue);
      const w = stats(b.m.worker);
      lines.push(
        `| ${b.concurrency} | ${b.total} | ${b.success} | ${b.failure} | ${(b.success / (b.wallMs / 1000)).toFixed(2)} | ${f(e.avg)} | ${f(e.median)} | ${f(e.p95)} | ${f(e.max)} | ${f(q.avg)} / ${f(q.p95)} | ${f(w.avg)} / ${f(w.p95)} | ${f(stats(b.m.http).avg)} | ${f(stats(b.m.inference).avg)} | ${f(stats(b.m.save).avg)} |`,
      );
    }
    lines.push('');
    lines.push('(단위 ms. E2E = 작업 생성 → SUCCEEDED, Queue 대기 = 생성 → 시도 시작, Worker 처리 = 시도 시작 → 결과 저장 완료)');
    process.stdout.write(`\n=== STEP07 PIPELINE BENCHMARK ===\n${lines.join('\n')}\n=== END ===\n`);
    for (const b of batches) expect(b.failure).toBe(0);
  });
});
