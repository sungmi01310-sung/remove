/**
 * STEP 07 E2E: Next.js 대신 HTTP 클라이언트 → NestJS API → PostgreSQL(AIJob+Outbox) → Worker(Outbox→BullMQ)
 *              → Worker(BullMQ→FastAPI) → PostgreSQL(결과) 전 구간을 실제 서비스로 검증한다.
 * 필요: PostgreSQL 테스트 DB, Redis, FastAPI(AI_SERVER_URL, AI_INTERNAL_SERVICE_TOKEN 일치), S3 호환 저장소.
 * 환경변수: PIPELINE_REDIS_URL, PIPELINE_AI_SERVER_URL, PIPELINE_AI_TOKEN, PIPELINE_STORAGE_ENDPOINT,
 *           PIPELINE_STORAGE_ACCESS_KEY, PIPELINE_STORAGE_SECRET_KEY (값은 로그에 출력하지 않는다)
 * Queue·AI 서버를 메모리 Mock으로 대체하지 않는다.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Client, createApp, fixtures, idem, setTestEnv, waitFor, type TestApp } from './helpers.js';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} 환경변수가 필요합니다(docs/40 참고).`);
  return v;
};

const POINTS = [
  [1, 0],
  [0, 0],
  [0, 1],
];
const TERMINAL = ['SUCCEEDED', 'FAILED', 'CANCELLED'];

let t: TestApp;
let worker: INestApplicationContext;
let org: { id: string };
let therapist: { email: string };
let other: { email: string };
let otherOrgAdmin: { email: string };
let c: Client;

async function login(email: string) {
  const cl = new Client(t.app);
  const r = await cl.login(email);
  if (r.status !== 200) throw new Error(`login ${r.status}`);
  return cl;
}

const getJob = async (id: string) => (await c.get(`/analysis/jobs/${id}`)).body.data;
const untilTerminal = (id: string, timeout = 60_000) => waitFor(() => getJob(id), (j) => TERMINAL.includes(j.status), timeout, 150);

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
    AI_QUEUE_NAME: `remove-test-${randomUUID().slice(0, 8)}`,
    AI_JOB_MAX_ATTEMPTS: '3',
    AI_JOB_BACKOFF_MS: '200',
    AI_INFERENCE_TIMEOUT_MS: '3000',
    OUTBOX_POLL_INTERVAL_MS: '100',
  });
  t = await createApp();
  const { WorkerModule } = await import('../../src/worker/worker.module.js');
  const { WorkerRuntime } = await import('../../src/worker/worker-runtime.js');
  worker = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error'] });
  await worker.get(WorkerRuntime).start();

  const f = fixtures(t.prisma);
  org = await f.org();
  therapist = await f.member(org.id, 'THERAPIST');
  other = await f.member(org.id, 'THERAPIST');
  const orgB = await f.org();
  otherOrgAdmin = await f.member(orgB.id, 'ADMIN');
  c = await login(therapist.email);
});

afterAll(async () => {
  await worker?.close();
  await t?.close();
});

describe('실제 Redis·FastAPI 파이프라인', () => {
  it('PIPELINE_CHECK: 202 → PENDING → QUEUED → RUNNING → SUCCEEDED, FastAPI 수치 결과 저장', async () => {
    const r = await c.post('/dev/ai/pipeline-check', { points: POINTS }, { headers: { 'Idempotency-Key': idem(), 'X-Request-Id': `e2e-${randomUUID()}` } });
    expect(r.status).toBe(202);
    const job = await untilTerminal(r.body.data.job.id);
    expect(job).toMatchObject({ status: 'SUCCEEDED', attempts: 1, resultAvailable: true, progress: 100 });
    const res = (await c.get(`/analysis/jobs/${job.id}/result`)).body.data;
    expect(res).toMatchObject({ resultSource: 'SYNTHETIC_TEST', engineName: 'numpy-geometry-check', engineKind: 'NUMERIC_CHECK', modelName: null, modelVersion: null, device: 'cpu' });
    const metrics = Object.fromEntries(res.metrics.map((m: { code: string; value: number }) => [m.code, m.value]));
    expect(metrics.ANGLE_BETWEEN_VECTORS).toBeCloseTo(90, 6);
    // 결과는 환자 분석 결과가 아닌 진단용 테이블에 저장된다
    expect(await t.prisma.pipelineCheckResult.count({ where: { aiJobId: job.id } })).toBe(1);
    expect(await t.prisma.analysisResult.count({ where: { aiJobId: job.id } })).toBe(0);
    expect(metrics.SAMPLE_POINT_COUNT).toBe(3);
    expect(res.qualityFlags).toContain('NOT_A_CLINICAL_RESULT');
    // Request ID가 작업에 남아 서비스 간 추적이 가능하다
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job.id } })).requestId).toMatch(/^e2e-/);
  });

  it('Idempotency: 같은 키 재요청은 같은 작업, FastAPI 실행도 1회', async () => {
    const key = idem();
    const a = await c.post('/dev/ai/pipeline-check', { points: POINTS }, { headers: { 'Idempotency-Key': key } });
    const b = await c.post('/dev/ai/pipeline-check', { points: POINTS }, { headers: { 'Idempotency-Key': key } });
    expect(b.body.data.job.id).toBe(a.body.data.job.id);
    await untilTerminal(a.body.data.job.id);
    expect(await t.prisma.aIExecution.count({ where: { aiJobId: a.body.data.job.id } })).toBe(1);
  });

  it('일시 장애(FastAPI 503 retryable) → 백오프 재시도 → 한도 소진 시 FAILED, 실행 기록 3건', async () => {
    const r = await c.post('/dev/ai/pipeline-check', { points: POINTS, simulation: { mode: 'TRANSIENT_ERROR' } }, { headers: { 'Idempotency-Key': idem() } });
    const job = await untilTerminal(r.body.data.job.id);
    expect(job).toMatchObject({ status: 'FAILED', attempts: 3, error: { code: 'SIMULATED_TRANSIENT_FAILURE' } });
    const execs = await t.prisma.aIExecution.findMany({ where: { aiJobId: job.id }, orderBy: { attemptNumber: 'asc' } });
    expect(execs.map((e) => e.retryable)).toEqual([true, true, true]);
    // 지수 백오프: 시도 간격이 늘어난다(200ms → 400ms 기준)
    const gaps = [1, 2].map((i) => execs[i]!.startedAt!.getTime() - execs[i - 1]!.finishedAt!.getTime());
    expect(gaps[0]).toBeGreaterThanOrEqual(150);
    expect(gaps[1]).toBeGreaterThanOrEqual(gaps[0]! * 1.2);
  });

  it('영구 오류(422 non-retryable) → 1회 만에 FAILED', async () => {
    const r = await c.post('/dev/ai/pipeline-check', { points: POINTS, simulation: { mode: 'PERMANENT_ERROR' } }, { headers: { 'Idempotency-Key': idem() } });
    expect(await untilTerminal(r.body.data.job.id)).toMatchObject({ status: 'FAILED', attempts: 1, error: { code: 'SIMULATED_PERMANENT_FAILURE' } });
  });

  it('HTTP 타임아웃(지연 5초 > 3초) → AI_SERVER_TIMEOUT 재시도 후 FAILED', async () => {
    const r = await c.post('/dev/ai/pipeline-check', { points: POINTS, simulation: { mode: 'DELAY', delayMs: 5000 } }, { headers: { 'Idempotency-Key': idem() } });
    const job = await untilTerminal(r.body.data.job.id, 90_000);
    expect(job).toMatchObject({ status: 'FAILED', error: { code: 'AI_SERVER_TIMEOUT' } });
  });

  it('실행 중 취소: RUNNING → CANCEL_REQUESTED → CANCELLED, 결과 없음', async () => {
    const r = await c.post('/dev/ai/pipeline-check', { points: POINTS, simulation: { mode: 'DELAY', delayMs: 2500 } }, { headers: { 'Idempotency-Key': idem() } });
    const id = r.body.data.job.id;
    await waitFor(() => getJob(id), (j) => j.status === 'RUNNING', 20_000, 50);
    const cancel = await c.post(`/analysis/jobs/${id}/cancel`);
    expect(['CANCEL_REQUESTED', 'CANCELLED']).toContain(cancel.body.data.status);
    const job = await untilTerminal(id);
    expect(job.status).toBe('CANCELLED');
    expect(await t.prisma.pipelineCheckResult.count({ where: { aiJobId: id } })).toBe(0);
  });

  it('Scenario 01: AI 서버 연결 불가(실제 닫힌 포트) → 재시도 가능 실패로 RETRYING, 서버 정상화 후 같은 작업 처리 완료', async () => {
    const { AnalysisProcessor, RetryableJobError } = await import('../../src/worker/analysis.processor.js');
    const { AiIntegrationService } = await import('../../src/integrations/ai/ai-integration.service.js');
    const { AppConfigService } = await import('../../src/config/app-config.service.js');
    const { ConsentPolicy } = await import('../../src/consents/consent.policy.js');
    const { MetricsService } = await import('../../src/metrics/metrics.service.js');
    const { PrismaService } = await import('../../src/database/prisma.service.js');
    const real = worker.get(AppConfigService);
    // 같은 설정에서 AI 서버 주소만 사용 중이 아닌 로컬 포트로 바꾼 클라이언트(실제 TCP 연결 실패)
    const downConfig = Object.create(real, { aiServerUrl: { get: () => 'http://127.0.0.1:9' } }) as typeof real;
    const downProcessor = new AnalysisProcessor(worker.get(PrismaService), new AiIntegrationService(downConfig), worker.get(ConsentPolicy), real, new MetricsService());

    // 실행 중인 Worker가 먼저 처리하지 않도록 DB에 직접 QUEUED 작업을 만들고, Outbox 없이 처리기를 직접 호출한다
    const job = await t.prisma.aIJob.create({
      data: {
        organizationId: org.id,
        requestedByUserId: (await t.prisma.user.findFirstOrThrow({ where: { email: therapist.email } })).id,
        requestedByMembershipId: (await t.prisma.membership.findFirstOrThrow({ where: { organizationId: org.id, user: { email: therapist.email } } })).id,
        jobType: 'PIPELINE_CHECK',
        status: 'QUEUED',
        idempotencyKey: `e2e:${randomUUID()}`,
        inputPayload: { points: POINTS },
        maxAttempts: 3,
      },
    });
    const payload = { aiJobId: job.id, organizationId: org.id, requestId: null, schemaVersion: '1.0' as const };
    await expect(downProcessor.process(payload)).rejects.toBeInstanceOf(RetryableJobError);
    const afterDown = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(afterDown).toMatchObject({ status: 'RETRYING', errorCode: 'AI_SERVER_UNREACHABLE', attempts: 1 });
    // AI 서버 정상(실제 FastAPI) → 다음 시도에서 완료
    const { AnalysisProcessor: P2 } = await import('../../src/worker/analysis.processor.js');
    const okProcessor = worker.get(P2);
    await expect(okProcessor.process(payload)).resolves.toBe('succeeded');
    expect(await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: 'SUCCEEDED', attempts: 2 });
    expect(await t.prisma.pipelineCheckResult.count({ where: { aiJobId: job.id } })).toBe(1);
  });

  it('다른 치료사는 작업을 볼 수 없다(404)', async () => {
    const r = await c.post('/dev/ai/pipeline-check', { points: POINTS }, { headers: { 'Idempotency-Key': idem() } });
    const o = await login(other.email);
    expect((await o.get(`/analysis/jobs/${r.body.data.job.id}`)).status).toBe(404);
    expect((await o.get(`/analysis/jobs/${r.body.data.job.id}/result`)).status).toBe(404);
  });

  it('동시 20건 처리: 모두 SUCCEEDED, 결과 중복 없음', async () => {
    const ids = await Promise.all(
      Array.from({ length: 20 }, async () => (await c.post('/dev/ai/pipeline-check', { points: POINTS }, { headers: { 'Idempotency-Key': idem() } })).body.data.job.id as string),
    );
    const jobs = await Promise.all(ids.map((id) => untilTerminal(id, 120_000)));
    expect(jobs.every((j) => j.status === 'SUCCEEDED')).toBe(true);
    expect(await t.prisma.pipelineCheckResult.count({ where: { aiJobId: { in: ids } } })).toBe(20);
  });
});

describe('실제 Object Storage 파일 흐름', () => {
  const content = Buffer.from(`synthetic pipeline check ${randomUUID()}\n`);
  const sha = createHash('sha256').update(content).digest('hex');

  async function upload(body: Buffer, declaredSha = sha, mimeType = 'text/plain') {
    const intent = await c.post('/files/upload-intent', { purpose: 'DIAGNOSTIC_TEST', fileName: '../../pipeline-check.txt', mimeType, sizeBytes: body.length, sha256: declaredSha });
    expect(intent.status).toBe(201);
    const { fileId, uploadUrl, requiredHeaders } = intent.body.data;
    const put = await fetch(uploadUrl, { method: "PUT", headers: requiredHeaders, body: new Uint8Array(body) });
    expect(put.status).toBe(200);
    return { fileId: fileId as string, complete: await c.post(`/files/${fileId}/complete`) };
  }

  it('업로드 → 서버 검증(크기·SHA-256·UTF-8) → READY → 파이프라인 입력 → FastAPI가 저장소에서 읽어 검증', async () => {
    const { fileId, complete } = await upload(content);
    expect(complete.status).toBe(200);
    expect(complete.body.data).toMatchObject({ status: 'READY', originalFileName: 'pipeline-check.txt', sizeBytes: content.length });
    const row = await t.prisma.mediaAsset.findUniqueOrThrow({ where: { id: fileId } });
    expect(row.storageKey).toBe(`organizations/${org.id}/files/${fileId}`);
    expect(row.stagingKey).toBeNull();

    const r = await c.post('/dev/ai/pipeline-check', { inputFileId: fileId }, { headers: { 'Idempotency-Key': idem() } });
    const job = await untilTerminal(r.body.data.job.id);
    expect(job.status).toBe('SUCCEEDED');
    const res = (await c.get(`/analysis/jobs/${job.id}/result`)).body.data;
    expect(res.metrics).toEqual([{ code: 'INPUT_FILE_BYTES', value: content.length, unit: 'bytes' }]);
    expect(res.qualityFlags).toContain('INPUT_FILE_CHECKSUM_VERIFIED');
  });

  it('서버 경유 다운로드: 업로더는 내용 수신(attachment, no-store), 다른 치료사는 404', async () => {
    const { fileId } = await upload(content);
    const d = await c.get(`/files/${fileId}/download`);
    expect(d.status).toBe(200);
    expect(d.headers['content-disposition']).toMatch(/^attachment;/);
    expect(d.headers['cache-control']).toBe('no-store');
    expect(d.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(d.text ?? d.body).toString()).toBe(content.toString());
    expect((await (await login(other.email)).get(`/files/${fileId}/download`)).status).toBe(404);
    // Scenario 05: 다른 기관 사용자 → 존재 여부를 숨기고 404
    const b = await login(otherOrgAdmin.email);
    expect((await b.get(`/files/${fileId}`)).status).toBe(404);
    expect((await b.get(`/files/${fileId}/download`)).status).toBe(404);
  });

  it('체크섬 불일치 → REJECTED(CHECKSUM_MISMATCH), staging 객체 삭제', async () => {
    const { fileId, complete } = await upload(content, 'f'.repeat(64));
    expect(complete.status).toBe(422);
    expect(complete.body.error).toMatchObject({ code: 'FILE_UPLOAD_INVALID', details: [{ field: 'file', reason: 'CHECKSUM_MISMATCH' }] });
    expect(await t.prisma.mediaAsset.findUniqueOrThrow({ where: { id: fileId } })).toMatchObject({ status: 'REJECTED', stagingKey: null });
  });

  it('선언 형식과 실제 내용 불일치(PNG라고 선언한 텍스트) → CONTENT_TYPE_MISMATCH', async () => {
    const { complete } = await upload(content, sha, 'image/png');
    expect(complete.body.error.details[0].reason).toBe('CONTENT_TYPE_MISMATCH');
  });

  it('업로드하지 않고 complete → NOT_UPLOADED', async () => {
    const intent = await c.post('/files/upload-intent', { purpose: 'DIAGNOSTIC_TEST', fileName: 'x.txt', mimeType: 'text/plain', sizeBytes: 10, sha256: sha });
    const r = await c.post(`/files/${intent.body.data.fileId}/complete`);
    expect(r.body.error.details[0].reason).toBe('NOT_UPLOADED');
  });

  it('허용되지 않은 형식·크기는 서명 URL을 발급하지 않는다', async () => {
    expect((await c.post('/files/upload-intent', { purpose: 'DIAGNOSTIC_TEST', fileName: 'a.exe', mimeType: 'application/x-msdownload', sizeBytes: 10, sha256: sha })).body.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect((await c.post('/files/upload-intent', { purpose: 'DIAGNOSTIC_TEST', fileName: 'a.txt', mimeType: 'text/plain', sizeBytes: 5 * 1024 * 1024, sha256: sha })).body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('삭제 요청 → DELETE_PENDING → Worker 정리 배치 → DELETED, 이후 다운로드 404', async () => {
    const { fileId } = await upload(content);
    expect((await c.del(`/files/${fileId}`)).body.data.status).toBe('DELETE_PENDING');
    const { MaintenanceService } = await import('../../src/worker/maintenance.service.js');
    await worker.get(MaintenanceService).cleanupStorage();
    expect((await t.prisma.mediaAsset.findUniqueOrThrow({ where: { id: fileId } })).status).toBe('DELETED');
    expect((await c.get(`/files/${fileId}/download`)).status).toBe(404);
  });
});
