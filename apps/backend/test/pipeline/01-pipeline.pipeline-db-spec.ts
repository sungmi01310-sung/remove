/**
 * STEP 07 비동기 AI 파이프라인 — 실제 PostgreSQL 통합 테스트 (Redis·FastAPI 없이 실행 가능한 범위)
 * - API: 202 접수, AIJob + Outbox 같은 트랜잭션, Idempotency, 권한, 취소
 * - Outbox Publisher: 발행·실패 백오프·종료 작업 건너뛰기 (Queue는 기록용 테스트 더블)
 * - Worker 처리기: fencing, 재시도/최종 실패, 응답 계약 위반, 취소, 늦은 결과 폐기, 권한 재검증 (AI 호출은 스텁)
 * - 복구 배치, DB 제약(결과 불변·모델 정보 금지·PII 키 금지·상태 전이)
 * 실제 BullMQ·FastAPI·저장소 경로는 02-*.pipeline-spec.ts(E2E)에서 검증한다.
 */
import { UnrecoverableError } from 'bullmq';
import type { AnalysisExecuteRequest } from '@remove/shared-types';
import { AiServerError } from '../../src/integrations/ai/ai-integration.types.js';
import { RetryableJobError } from '../../src/worker/analysis.processor.js';
import {
  Client,
  TEST_INTERNAL_TOKEN,
  createApp,
  fixtures,
  idem,
  maintenanceWith,
  okResponse,
  processorWith,
  publisherWith,
  recordingQueue,
  setTestEnv,
  stubAi,
  type TestApp,
} from './helpers.js';

const POINTS = [
  [1, 0],
  [0, 0],
  [0, 1],
];

let t: TestApp;
let w: Awaited<ReturnType<typeof world>>;

async function world() {
  const f = fixtures(t.prisma);
  const org = await f.org();
  const admin = await f.member(org.id, 'ADMIN');
  const t1 = await f.member(org.id, 'THERAPIST');
  const t2 = await f.member(org.id, 'THERAPIST');
  const p1 = await f.member(org.id, 'PATIENT');
  await f.assign(org.id, t1.therapistId!, p1.patientId!);
  const orgB = await f.org();
  const adminB = await f.member(orgB.id, 'ADMIN');
  const login = async (email: string) => {
    const c = new Client(t.app);
    const r = await c.login(email);
    if (r.status !== 200) throw new Error(`login ${r.status}`);
    return c;
  };
  return { org, admin, t1, t2, p1, orgB, adminB, login };
}

const payloadFor = (id: string) => ({ aiJobId: id, organizationId: w.org.id, requestId: null, schemaVersion: '1.0' as const });

async function createCheck(c: Client, body: Record<string, unknown> = { points: POINTS }, key = idem()) {
  return c.post('/dev/ai/pipeline-check', body, { headers: { 'Idempotency-Key': key } });
}

beforeAll(async () => {
  setTestEnv({ ENABLE_DEV_PIPELINE_CHECK: 'true', AI_INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN, AI_JOB_MAX_ATTEMPTS: '3' });
  t = await createApp();
  w = await world();
});
afterAll(async () => t?.close());

describe('작업 생성 API (202 + Transactional Outbox)', () => {
  it('PIPELINE_CHECK 요청은 202, PENDING, Outbox 이벤트·감사 로그가 같은 트랜잭션에 기록되고 payload에는 식별자만 있다', async () => {
    const c = await w.login(w.t1.email);
    const r = await createCheck(c);
    expect(r.status).toBe(202);
    const job = r.body.data.job;
    expect(r.body.data.replayed).toBe(false);
    expect(job).toMatchObject({ jobType: 'PIPELINE_CHECK', status: 'PENDING', attempts: 0, maxAttempts: 3, patientId: null, resultAvailable: false });

    const outbox = await t.prisma.outboxEvent.findMany({ where: { aggregateId: job.id } });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ status: 'PENDING', eventType: 'AI_JOB_REQUESTED', aggregateType: 'AIJob' });
    expect(Object.keys(outbox[0]!.payload as object).sort()).toEqual(['aiJobId', 'organizationId', 'requestId', 'schemaVersion']);
    const raw = JSON.stringify(outbox[0]!.payload);
    expect(raw).not.toContain(w.t1.email);

    const row = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(row.requestedByMembershipId).toBe(w.t1.membershipId);
    expect(row.idempotencyKey).not.toContain('test-'); // 클라이언트 키 원문은 저장하지 않는다(해시)
    expect(row.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    const audit = await t.prisma.auditLog.findFirst({ where: { action: 'AI_JOB_REQUESTED', resourceId: job.id } });
    expect(audit?.actorMembershipId).toBe(w.t1.membershipId);
  });

  it('같은 Idempotency-Key + 같은 입력 → 기존 작업 반환(replayed), 다른 입력 → 409, 형식 오류 → 400', async () => {
    const c = await w.login(w.t1.email);
    const key = idem();
    const a = await createCheck(c, { points: POINTS }, key);
    const b = await createCheck(c, { points: POINTS }, key);
    expect(b.status).toBe(202);
    expect(b.body.data).toMatchObject({ replayed: true, job: { id: a.body.data.job.id } });
    const conflict = await createCheck(c, { points: [[0, 0], [1, 1]] }, key);
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const bad = await createCheck(c, { points: POINTS }, 'bad key!');
    expect(bad.status).toBe(400);
    expect(await t.prisma.outboxEvent.count({ where: { aggregateId: a.body.data.job.id } })).toBe(1);
  });

  it('같은 키의 동시 요청 10건 → 작업·Outbox 이벤트는 1건', async () => {
    const c = await w.login(w.t1.email);
    const key = idem();
    const results = await Promise.all(Array.from({ length: 10 }, () => createCheck(c, { points: POINTS }, key)));
    expect(results.every((r) => r.status === 202)).toBe(true);
    const ids = new Set(results.map((r) => r.body.data.job.id));
    expect(ids.size).toBe(1);
    expect(await t.prisma.outboxEvent.count({ where: { aggregateId: [...ids][0] } })).toBe(1);
  });

  it('다른 사용자는 같은 키를 써도 별도 작업(키는 Membership 범위)', async () => {
    const key = idem();
    const a = await createCheck(await w.login(w.t1.email), { points: POINTS }, key);
    const b = await createCheck(await w.login(w.t2.email), { points: POINTS }, key);
    expect(b.status).toBe(202);
    expect(b.body.data.job.id).not.toBe(a.body.data.job.id);
  });

  it.each([
    ['입력 없음', {}],
    ['좌표 범위 초과', { points: [[100, 0], [0, 0]] }],
    ['차원 오류', { points: [[1], [0, 0]] }],
    ['65개 초과', { points: Array.from({ length: 65 }, () => [0, 0]) }],
    ['알 수 없는 필드(환자 이름)', { points: POINTS, patientName: '합성' }],
    ['잘못된 시뮬레이션', { points: POINTS, simulation: { mode: 'EXPLODE' } }],
  ])('입력 검증: %s → 400', async (_n, body) => {
    const r = await createCheck(await w.login(w.t1.email), body);
    expect(r.status).toBe(400);
  });

  it('PATIENT 역할은 PIPELINE_CHECK를 요청할 수 없다(403)', async () => {
    const r = await createCheck(await w.login(w.p1.email));
    expect(r.status).toBe(403);
  });
});

describe('조회·권한', () => {
  it('요청자·같은 기관 ADMIN만 조회, 다른 치료사·다른 기관·환자는 404 + ACCESS_DENIED 감사', async () => {
    const created = await createCheck(await w.login(w.t1.email));
    const id = created.body.data.job.id;
    expect((await (await w.login(w.t1.email)).get(`/analysis/jobs/${id}`)).status).toBe(200);
    expect((await (await w.login(w.admin.email)).get(`/analysis/jobs/${id}`)).status).toBe(200);
    for (const email of [w.t2.email, w.adminB.email, w.p1.email]) {
      const r = await (await w.login(email)).get(`/analysis/jobs/${id}`);
      expect(r.status).toBe(404);
    }
    expect(await t.prisma.auditLog.count({ where: { action: 'ACCESS_DENIED', resourceId: id, resourceType: 'AIJob' } })).toBeGreaterThanOrEqual(3);
  });

  it('결과는 SUCCEEDED 전 409 AI_RESULT_NOT_READY', async () => {
    const c = await w.login(w.t1.email);
    const id = (await createCheck(c)).body.data.job.id;
    const r = await c.get(`/analysis/jobs/${id}/result`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('AI_RESULT_NOT_READY');
  });

  it('환자 분석 요청: 비담당 404 → 동의 없음 403 → 동의 후에도 엔진 미구현 422, 작업은 만들지 않는다', async () => {
    const before = await t.prisma.aIJob.count({ where: { patientId: w.p1.patientId } });
    // STEP 09에서 POSTURE_ANALYSIS, STEP 12에서 GAIT_ANALYSIS가 구현되어, 미구현 유형 거부는 아직 엔진이 없는 REPORT_GENERATION으로 확인한다
    // (보행 분석 작업 생성·동의·권한은 test/pose/07-gait-analysis.pose-spec.ts)
    const body = { analysisType: 'REPORT_GENERATION', patientId: w.p1.patientId };
    expect((await (await w.login(w.t2.email)).post('/analysis/jobs', body)).status).toBe(404);
    const t1 = await w.login(w.t1.email);
    const noConsent = await t1.post('/analysis/jobs', body);
    expect(noConsent.status).toBe(403);
    expect(noConsent.body.error.code).toBe('CONSENT_REQUIRED');
    const p = await w.login(w.p1.email);
    await p.post('/patients/me/consents', { consentType: 'CAMERA', policyVersion: 'demo-2026-12' });
    await p.post('/patients/me/consents', { consentType: 'AI_PROCESSING', policyVersion: 'demo-2026-12' });
    const unavailable = await t1.post('/analysis/jobs', body);
    expect(unavailable.status).toBe(422);
    expect(unavailable.body.error.code).toBe('AI_ENGINE_UNAVAILABLE');
    expect(await t.prisma.aIJob.count({ where: { patientId: w.p1.patientId } })).toBe(before);
  });
});

describe('취소', () => {
  it('PENDING 취소 → 즉시 CANCELLED, 다시 취소 → 멱등, 다른 치료사 → 404', async () => {
    const c = await w.login(w.t1.email);
    const id = (await createCheck(c)).body.data.job.id;
    expect((await (await w.login(w.t2.email)).post(`/analysis/jobs/${id}/cancel`)).status).toBe(404);
    const r = await c.post(`/analysis/jobs/${id}/cancel`);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ status: 'CANCELLED' });
    expect(r.body.data.cancelledAt).toBeTruthy();
    expect((await c.post(`/analysis/jobs/${id}/cancel`)).body.data.status).toBe('CANCELLED');
  });

  it('종료된(SUCCEEDED) 작업 취소 → 409 AI_JOB_NOT_CANCELLABLE', async () => {
    const c = await w.login(w.t1.email);
    const id = (await createCheck(c)).body.data.job.id;
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    await processorWith(t.prisma, stubAi(async (req) => okResponse(req))).process(payloadFor(id));
    const r = await c.post(`/analysis/jobs/${id}/cancel`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('AI_JOB_NOT_CANCELLABLE');
  });

  it('RUNNING 취소 → CANCEL_REQUESTED → Worker가 진행 중 요청을 중단하고 CANCELLED, 결과 없음', async () => {
    const c = await w.login(w.t1.email);
    const id = (await createCheck(c)).body.data.job.id;
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    let started!: () => void;
    const startedP = new Promise<void>((r) => (started = r));
    const ai = stubAi(
      (_req, signal) =>
        new Promise((_, reject) => {
          started();
          signal?.addEventListener('abort', () => reject(new AiServerError('CANCELLED')));
        }),
    );
    const run = processorWith(t.prisma, ai).process(payloadFor(id));
    await startedP;
    const r = await c.post(`/analysis/jobs/${id}/cancel`);
    expect(r.body.data.status).toBe('CANCEL_REQUESTED');
    await expect(run).resolves.toBe('cancelled');
    const row = await t.prisma.aIJob.findUniqueOrThrow({ where: { id }, include: { pipelineCheckResult: true, executions: true } });
    expect(row.status).toBe('CANCELLED');
    expect(row.pipelineCheckResult).toBeNull();
    expect(row.executions[0]?.status).toBe('CANCELLED');
  });
});

describe('Outbox Publisher', () => {
  it('발행: BullMQ jobId = Outbox 이벤트 ID, 작업 QUEUED, 이벤트 PUBLISHED / 재실행해도 중복 발행 없음', async () => {
    const id = (await createCheck(await w.login(w.t1.email))).body.data.job.id;
    const q = recordingQueue();
    await publisherWith(t.prisma).publishBatch(q.queue);
    const ev = await t.prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: id } });
    const mine = q.added.filter((a) => (a.data as { aiJobId: string }).aiJobId === id);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.opts).toMatchObject({ jobId: ev.id, attempts: 3 });
    expect(Object.keys(mine[0]!.data as object).sort()).toEqual(['aiJobId', 'organizationId', 'requestId', 'schemaVersion']);
    expect(ev.status).toBe('PUBLISHED');
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).status).toBe('QUEUED');
    await publisherWith(t.prisma).publishBatch(q.queue);
    expect(q.added.filter((a) => (a.data as { aiJobId: string }).aiJobId === id)).toHaveLength(1);
  });

  it('Redis 장애: 이벤트는 PENDING 유지 + 시도 횟수 증가 + 지수 백오프, 작업은 PENDING', async () => {
    const id = (await createCheck(await w.login(w.t1.email))).body.data.job.id;
    await publisherWith(t.prisma).publishBatch(recordingQueue(true).queue);
    const ev = await t.prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: id } });
    expect(ev).toMatchObject({ status: 'PENDING', attempts: 1, lastErrorCode: 'QUEUE_UNAVAILABLE' });
    expect(ev.availableAt.getTime()).toBeGreaterThan(Date.now());
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
    // 복구 후 발행
    await t.prisma.outboxEvent.update({ where: { id: ev.id }, data: { availableAt: new Date(Date.now() - 1000) } });
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).status).toBe('QUEUED');
  });

  it('발행 전에 취소된 작업은 Queue에 넣지 않는다', async () => {
    const c = await w.login(w.t1.email);
    const id = (await createCheck(c)).body.data.job.id;
    await c.post(`/analysis/jobs/${id}/cancel`);
    const q = recordingQueue();
    await publisherWith(t.prisma).publishBatch(q.queue);
    expect(q.added.some((a) => (a.data as { aiJobId: string }).aiJobId === id)).toBe(false);
    expect((await t.prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: id } })).lastErrorCode).toBe('SKIPPED_TERMINAL');
  });
});

describe('Worker 처리기 (fencing·재시도·계약)', () => {
  async function queuedJob(body: Record<string, unknown> = { points: POINTS }) {
    const id = (await createCheck(await w.login(w.t1.email), body)).body.data.job.id as string;
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    return id;
  }
  const data = (id: string) => (payloadFor(id));

  it('성공: 결과 1건 저장(SYNTHETIC_TEST, 모델 null), 실행 기록 SUCCEEDED, 작업 SUCCEEDED, 요청 본문에 식별자·합성 좌표만', async () => {
    const id = await queuedJob();
    let seen: AnalysisExecuteRequest | undefined;
    const outcome = await processorWith(t.prisma, stubAi(async (req) => ((seen = req), okResponse(req)))).process(data(id));
    expect(outcome).toBe('succeeded');
    expect(Object.keys(seen!).sort()).toEqual(['analysisType', 'attemptId', 'attemptNumber', 'input', 'jobId', 'organizationId', 'requestId', 'schemaVersion']);
    expect(seen!.input).toEqual({ points: POINTS });
    const row = await t.prisma.aIJob.findUniqueOrThrow({ where: { id }, include: { result: true, pipelineCheckResult: true, executions: true } });
    expect(row).toMatchObject({ status: 'SUCCEEDED', progress: 100, attempts: 1, leaseExpiresAt: null });
    // 개발용 진단 결과는 환자 분석 결과 테이블이 아닌 pipeline_check_results에 저장된다
    expect(row.result).toBeNull();
    expect(row.pipelineCheckResult).toMatchObject({ device: 'cpu', engineName: 'numpy-geometry-check', executionId: seen!.attemptId, inferenceDurationMs: 1 });
    expect(row.pipelineCheckResult!.totalProcessingDurationMs).toBeGreaterThanOrEqual(0);
    expect(row.executions).toHaveLength(1);
    expect(row.executions[0]).toMatchObject({ status: 'SUCCEEDED', attemptNumber: 1 });
    const res = await (await w.login(w.t1.email)).get(`/analysis/jobs/${id}/result`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ resultSource: 'SYNTHETIC_TEST', engineKind: 'NUMERIC_CHECK', modelName: null, modelVersion: null, reviewStatus: null, device: 'cpu' });
  });

  it('일시 장애 → RETRYING(재시도 오류) → 다음 시도 성공, 실행 기록 2건', async () => {
    const id = await queuedJob();
    let n = 0;
    const ai = stubAi(async (req) => {
      n += 1;
      if (n === 1) throw new AiServerError('UNEXPECTED_RESPONSE', 503, 'SIMULATED_TRANSIENT_FAILURE', true);
      return okResponse(req);
    });
    const p = processorWith(t.prisma, ai);
    await expect(p.process(data(id))).rejects.toBeInstanceOf(RetryableJobError);
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).status).toBe('RETRYING');
    await expect(p.process(data(id))).resolves.toBe('succeeded');
    const execs = await t.prisma.aIExecution.findMany({ where: { aiJobId: id }, orderBy: { attemptNumber: 'asc' } });
    expect(execs.map((e) => [e.attemptNumber, e.status, e.retryable])).toEqual([
      [1, 'FAILED', true],
      [2, 'SUCCEEDED', null],
    ]);
  });

  it('재시도 한도(3회) 소진 → FAILED, 재시도 불가 오류로 종료', async () => {
    const id = await queuedJob();
    const p = processorWith(t.prisma, stubAi(async () => Promise.reject(new AiServerError('TIMEOUT'))));
    await expect(p.process(data(id))).rejects.toBeInstanceOf(RetryableJobError);
    await expect(p.process(data(id))).rejects.toBeInstanceOf(RetryableJobError);
    await expect(p.process(data(id))).rejects.toBeInstanceOf(UnrecoverableError);
    const row = await t.prisma.aIJob.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: 'FAILED', attempts: 3, errorCode: 'AI_SERVER_TIMEOUT' });
    const view = (await (await w.login(w.t1.email)).get(`/analysis/jobs/${id}`)).body.data;
    expect(view.error).toEqual({ code: 'AI_SERVER_TIMEOUT', retryable: false });
  });

  it('영구 오류(재시도 불가) → 1회 만에 FAILED', async () => {
    const id = await queuedJob();
    const p = processorWith(t.prisma, stubAi(async () => Promise.reject(new AiServerError('UNEXPECTED_RESPONSE', 422, 'SIMULATED_PERMANENT_FAILURE', false))));
    await expect(p.process(data(id))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'FAILED', attempts: 1, errorCode: 'SIMULATED_PERMANENT_FAILURE' });
  });

  it.each([
    ['임의 confidence 필드', { confidence: 0.97 }],
    ['수치 검증 엔진에 모델명', { engine: { name: 'numpy-geometry-check', version: '1.0.0', kind: 'NUMERIC_CHECK', modelName: 'fake-model', modelVersion: '9.9', device: 'cpu' } }],
    ['다른 시도 ID', { attemptId: '01940000-0000-7000-8000-0000000000ff' }],
  ])('응답 계약 위반(%s) → AI_OUTPUT_INVALID로 실패, 결과 저장 안 함', async (_n, patch) => {
    const id = await queuedJob();
    const p = processorWith(t.prisma, stubAi(async (req) => ({ ...okResponse(req), ...patch }) as never));
    await expect(p.process(data(id))).rejects.toBeInstanceOf(UnrecoverableError);
    const row = await t.prisma.aIJob.findUniqueOrThrow({ where: { id }, include: { pipelineCheckResult: true } });
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'AI_OUTPUT_INVALID' });
    expect(row.pipelineCheckResult).toBeNull();
  });

  it('Fencing: 처리 중 다른 시도가 현재 시도가 되면 늦게 도착한 결과는 버린다', async () => {
    const id = await queuedJob();
    const ai = stubAi(async (req) => {
      // 시도 A 실행 중, 운영 복구로 다른 시도(B)가 지정된 상황을 재현
      const other = await t.prisma.aIExecution.create({ data: { organizationId: w.org.id, aiJobId: id, operation: 'analysis.execute', attemptNumber: 2, status: 'RUNNING', startedAt: new Date() } });
      await t.prisma.aIJob.update({ where: { id }, data: { currentAttemptId: other.id } });
      return okResponse(req);
    });
    await expect(processorWith(t.prisma, ai).process(data(id))).resolves.toBe('late_discarded');
    const row = await t.prisma.aIJob.findUniqueOrThrow({ where: { id }, include: { pipelineCheckResult: true } });
    expect(row.pipelineCheckResult).toBeNull();
    expect(row.status).toBe('RUNNING'); // 현재 시도(B)의 처리를 방해하지 않는다
  });

  it('중복 전달: 다른 Worker가 임대 중이면 건너뛰고 AI 서버를 호출하지 않는다', async () => {
    const id = await queuedJob();
    const exec = await t.prisma.aIExecution.create({ data: { organizationId: w.org.id, aiJobId: id, operation: 'analysis.execute', attemptNumber: 1, status: 'RUNNING', startedAt: new Date() } });
    await t.prisma.aIJob.update({ where: { id }, data: { status: 'RUNNING', attempts: 1, currentAttemptId: exec.id, leaseExpiresAt: new Date(Date.now() + 60_000) } });
    const exec2 = vi.fn();
    await expect(processorWith(t.prisma, stubAi(exec2)).process(data(id))).resolves.toBe('duplicate_skipped');
    expect(exec2).not.toHaveBeenCalled();
  });

  it('Worker 중단 후 재전달: 임대 만료된 RUNNING을 이어받아 새 시도로 처리(이전 시도 WORKER_LOST)', async () => {
    const id = await queuedJob();
    const exec = await t.prisma.aIExecution.create({ data: { organizationId: w.org.id, aiJobId: id, operation: 'analysis.execute', attemptNumber: 1, status: 'RUNNING', startedAt: new Date() } });
    await t.prisma.aIJob.update({ where: { id }, data: { status: 'RUNNING', attempts: 1, currentAttemptId: exec.id, leaseExpiresAt: new Date(Date.now() - 1000) } });
    await expect(processorWith(t.prisma, stubAi(async (req) => okResponse(req))).process(data(id))).resolves.toBe('succeeded');
    const execs = await t.prisma.aIExecution.findMany({ where: { aiJobId: id }, orderBy: { attemptNumber: 'asc' } });
    expect(execs.map((e) => [e.attemptNumber, e.status, e.errorCode])).toEqual([
      [1, 'FAILED', 'WORKER_LOST'],
      [2, 'SUCCEEDED', null],
    ]);
  });

  it('실행 직전 권한 재검증: 요청자 Membership이 비활성화되면 REQUESTER_NOT_AUTHORIZED로 실패, AI 호출 없음', async () => {
    const f = fixtures(t.prisma);
    const tx = await f.member(w.org.id, 'THERAPIST');
    const c = new Client(t.app);
    await c.login(tx.email);
    const id = (await createCheck(c)).body.data.job.id;
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    await t.prisma.membership.update({ where: { id: tx.membershipId }, data: { status: 'INACTIVE' } });
    const exec = vi.fn();
    await expect(processorWith(t.prisma, stubAi(exec)).process(data(id))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(exec).not.toHaveBeenCalled();
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).errorCode).toBe('REQUESTER_NOT_AUTHORIZED');
  });

  it('종료된 작업이 다시 전달되면 아무것도 하지 않는다', async () => {
    const id = await queuedJob();
    const p = processorWith(t.prisma, stubAi(async (req) => okResponse(req)));
    await p.process(data(id));
    await expect(p.process(data(id))).resolves.toBe('skipped_terminal');
    expect(await t.prisma.pipelineCheckResult.count({ where: { aiJobId: id } })).toBe(1);
  });

  it('잘못된 Queue payload는 재시도 없이 거부', async () => {
    await expect(processorWith(t.prisma, stubAi(vi.fn())).process({ aiJobId: 'x', organizationId: 'y', requestId: null, schemaVersion: '1.0' })).rejects.toBeInstanceOf(UnrecoverableError);
  });
});

describe('복구 배치', () => {
  async function runningWithExpiredLease(attempts: number) {
    const id = (await createCheck(await w.login(w.t1.email))).body.data.job.id as string;
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    const exec = await t.prisma.aIExecution.create({ data: { organizationId: w.org.id, aiJobId: id, operation: 'analysis.execute', attemptNumber: attempts, status: 'RUNNING', startedAt: new Date() } });
    await t.prisma.aIJob.update({ where: { id }, data: { status: 'RUNNING', attempts, currentAttemptId: exec.id, leaseExpiresAt: new Date(Date.now() - 5 * 60_000) } });
    return id;
  }

  it('임대 만료 RUNNING(시도 남음) → RETRYING + 재발행 Outbox 이벤트', async () => {
    const id = await runningWithExpiredLease(1);
    await maintenanceWith(t.prisma).recoverStaleJobs();
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).status).toBe('RETRYING');
    expect(await t.prisma.outboxEvent.count({ where: { aggregateId: id, eventType: 'AI_JOB_REQUEUED', status: 'PENDING' } })).toBe(1);
  });

  it('임대 만료 RUNNING(시도 소진) → FAILED(WORKER_LEASE_EXPIRED)', async () => {
    const id = await runningWithExpiredLease(3);
    await maintenanceWith(t.prisma).recoverStaleJobs();
    expect(await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'FAILED', errorCode: 'WORKER_LEASE_EXPIRED' });
  });

  it('취소 요청 후 Worker가 사라진 작업 → CANCELLED', async () => {
    const id = await runningWithExpiredLease(1);
    await t.prisma.aIJob.update({ where: { id }, data: { status: 'CANCEL_REQUESTED', cancelRequestedAt: new Date() } });
    await maintenanceWith(t.prisma).recoverStaleJobs();
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).status).toBe('CANCELLED');
  });
});

describe('환자 작업 실행 직전 재검증 (대기 중 권한·동의 변경)', () => {
  /** STEP 07에는 환자 분석 엔진이 없어 API로 환자 작업을 만들 수 없다 → Worker 정책 검증용으로 작업 행을 직접 만든다(테스트 전용). */
  async function patientJob() {
    const f = fixtures(t.prisma);
    const th = await f.member(w.org.id, 'THERAPIST');
    const pt = await f.member(w.org.id, 'PATIENT');
    const assignment = await f.assign(w.org.id, th.therapistId!, pt.patientId!);
    for (const consentType of ['CAMERA', 'AI_PROCESSING'] as const) {
      await t.prisma.consent.create({ data: { organizationId: w.org.id, patientId: pt.patientId!, consentType, policyVersion: 'test-2027-01' } });
    }
    const assessment = await t.prisma.assessment.create({
      data: { organizationId: w.org.id, patientId: pt.patientId!, therapistId: th.therapistId, assessmentType: 'POSTURE', capturedAt: new Date() },
    });
    const job = await t.prisma.aIJob.create({
      data: {
        organizationId: w.org.id,
        requestedByUserId: th.user.id,
        requestedByMembershipId: th.membershipId,
        patientId: pt.patientId,
        jobType: 'POSTURE_ANALYSIS',
        assessmentId: assessment.id,
        status: 'QUEUED',
        idempotencyKey: `test:${assessment.id}`,
        maxAttempts: 3,
      },
    });
    return { job, th, pt, assignment };
  }

  it('대기 중 동의 철회 → CONSENT_REVOKED로 실패, AI 서버 호출·결과 생성 없음', async () => {
    const { job, pt } = await patientJob();
    await t.prisma.consent.updateMany({ where: { patientId: pt.patientId!, consentType: 'AI_PROCESSING' }, data: { status: 'REVOKED', revokedAt: new Date() } });
    const exec = vi.fn();
    await expect(processorWith(t.prisma, stubAi(exec)).process(payloadFor(job.id))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(exec).not.toHaveBeenCalled();
    expect(await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: 'FAILED', errorCode: 'CONSENT_REVOKED' });
    expect(await t.prisma.analysisResult.count({ where: { aiJobId: job.id } })).toBe(0);
  });

  it('대기 중 담당 관계 종료 → CARE_ASSIGNMENT_ENDED로 실패, AI 서버 호출 없음', async () => {
    const { job, assignment } = await patientJob();
    await t.prisma.careAssignment.update({ where: { id: assignment.id }, data: { status: 'ENDED', endedAt: new Date() } });
    const exec = vi.fn();
    await expect(processorWith(t.prisma, stubAi(exec)).process(payloadFor(job.id))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(exec).not.toHaveBeenCalled();
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job.id } })).errorCode).toBe('CARE_ASSIGNMENT_ENDED');
  });

  it('권한·동의가 유효하면 환자 결과는 analysis_results에 검토 전(NOT_REVIEWED)으로 저장, 관리자는 결과 조회 불가(404)', async () => {
    const { job, th } = await patientJob();
    const ai = stubAi(async (req) => okResponse(req, { qualityFlags: ['TEST_ONLY'] }));
    await expect(processorWith(t.prisma, ai).process(payloadFor(job.id))).resolves.toBe('succeeded');
    const result = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job.id } });
    expect(result).toMatchObject({ reviewStatus: 'NOT_REVIEWED', patientId: job.patientId, modelName: null });
    expect(await t.prisma.pipelineCheckResult.count({ where: { aiJobId: job.id } })).toBe(0);
    expect((await (await w.login(w.admin.email)).get(`/analysis/jobs/${job.id}/result`)).status).toBe(404);
    expect((await (await w.login(th.email)).get(`/analysis/jobs/${job.id}/result`)).status).toBe(200);
  });
});

describe('DB 제약 (최종 방어선)', () => {
  async function succeededJob() {
    const id = (await createCheck(await w.login(w.t1.email))).body.data.job.id as string;
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    await processorWith(t.prisma, stubAi(async (req) => okResponse(req))).process(payloadFor(id));
    return t.prisma.pipelineCheckResult.findFirstOrThrow({ where: { aiJobId: id } });
  }

  it('파이프라인 점검 결과는 수정할 수 없다(트리거)', async () => {
    const r = await succeededJob();
    await expect(t.prisma.pipelineCheckResult.update({ where: { id: r.id }, data: { inferenceDurationMs: 999 } })).rejects.toThrow(/REMOVE_IMMUTABLE_RECORD/);
  });

  it('같은 작업의 결과 중복 저장 불가(고유 제약)', async () => {
    const r = await succeededJob();
    const { id: _id, createdAt: _c, ...rest } = r;
    await expect(t.prisma.pipelineCheckResult.create({ data: { ...rest, metrics: [], qualityFlags: [], warnings: [] } })).rejects.toThrow();
  });

  it('환자 분석 결과 테이블: PIPELINE_CHECK 저장 불가, 수치 검증 엔진의 모델 정보 금지', async () => {
    const r = await succeededJob();
    const base = {
      organizationId: r.organizationId,
      aiJobId: r.aiJobId,
      executionId: r.executionId,
      patientId: w.p1.patientId!,
      schemaVersion: '1.0',
      engineName: 'x',
      engineVersion: '1',
      engineKind: 'NUMERIC_CHECK',
      metrics: [],
      qualityFlags: [],
      warnings: [],
      inferenceDurationMs: 1,
      totalProcessingDurationMs: 1,
    };
    await expect(t.prisma.analysisResult.create({ data: { ...base, analysisType: 'PIPELINE_CHECK' } })).rejects.toThrow(/not_pipeline_check/);
    await expect(t.prisma.analysisResult.create({ data: { ...base, analysisType: 'POSTURE_ANALYSIS', modelName: 'fake', modelVersion: '1' } })).rejects.toThrow(/numeric_no_model/);
  });

  it('Outbox payload·작업 입력에 개인정보 키 금지', async () => {
    await expect(
      t.prisma.outboxEvent.create({ data: { organizationId: w.org.id, aggregateType: 'AIJob', aggregateId: w.org.id, eventType: 'X', payload: { aiJobId: 'x', email: 'a@b.c' } } }),
    ).rejects.toThrow(/no_pii/);
    const job = await t.prisma.aIJob.findFirstOrThrow({ where: { organizationId: w.org.id, jobType: 'PIPELINE_CHECK' } });
    await expect(t.prisma.aIJob.update({ where: { id: job.id }, data: { inputPayload: { patientName: '합성' } } })).rejects.toThrow(/no_pii/);
  });

  it('상태 전이 트리거: SUCCEEDED → RUNNING 불가, PIPELINE_CHECK에 환자 연결 불가', async () => {
    const r = await succeededJob();
    await expect(t.prisma.aIJob.update({ where: { id: r.aiJobId }, data: { status: 'RUNNING' } })).rejects.toThrow(/REMOVE_INVALID_STATE_TRANSITION/);
    await expect(t.prisma.aIJob.update({ where: { id: r.aiJobId }, data: { patientId: w.p1.patientId } })).rejects.toThrow(/single_target/);
  });
});
