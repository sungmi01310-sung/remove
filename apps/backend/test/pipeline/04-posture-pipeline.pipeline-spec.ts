/**
 * STEP 09 실제 파이프라인 E2E: HTTP → NestJS(좌표 기록 → RustFS chunk) → 분석 작업(AIJob+Outbox) → Worker(BullMQ)
 * → FastAPI PostureAnalysisEngine(RustFS에서 chunk를 받아 SHA-256 검증·분석) → PostgreSQL → 검토·공개·조회.
 * Queue·AI 서버·저장소를 Mock으로 바꾸지 않는다. 필요한 환경변수는 02-pipeline-e2e와 같다(PIPELINE_*).
 *
 * 입력 좌표:
 * - 합성(수학 Fixture): 왼쪽 어깨 Landmark를 20px 높게 둔 정적 자세 → 기대 어깨 기울기 = atan2(20, 200) = 5.710593°
 * - 실제 MediaPipe 출력: 공식 테스트 이미지(정지 이미지 1장)를 Python MediaPipe가 계산한 좌표를 여러 프레임에 사용.
 *   같은 좌표의 반복이므로 '시간에 따라 독립적으로 측정한 결과'가 아니다(파이프라인 연결·실제 좌표 계산 검증용).
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_MODEL_SHA256, POSE_SDK_VERSION, type LandmarkBatchRequest, type PoseFrameRecord } from '@remove/shared-types';
import { Client, createApp, fixtures, idem, setTestEnv, waitFor, type TestApp } from './helpers.js';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} 환경변수가 필요합니다(docs/43·61 참고).`);
  return v;
};
const TERMINAL = ['SUCCEEDED', 'FAILED', 'CANCELLED'];
const W = 1280;
const H = 720;
const REAL = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../ai-server/tests/fixtures/real_pose_landmarks_full.json'), 'utf8')) as {
  normalized: [number, number, number, number, number][];
  frameWidth: number;
  frameHeight: number;
};

/** Cartesian 픽셀 좌표(Y 위 +) → 33개 정규화 좌표 */
function landmarks(points: Record<number, [number, number]>, vis: Record<number, number> = {}): PoseFrameRecord['normalized'] {
  return Array.from({ length: 33 }, (_, i) => {
    const [x, y] = points[i] ?? [W / 2, -H / 2];
    return [x / W, -y / H, -0.1, vis[i] ?? 0.99, 0.99] as [number, number, number, number, number];
  });
}
const FRONT: Record<number, [number, number]> = { 0: [640, -150], 7: [680, -160], 8: [600, -160], 11: [760, -180], 12: [560, -200], 23: [690, -500], 24: [590, -500] };

function frames(n: number, make: (i: number) => { lm: PoseFrameRecord['normalized']; w?: number; h?: number }): PoseFrameRecord[] {
  return Array.from({ length: n }, (_, i) => {
    const f = make(i);
    return { frameIndex: i, relativeTimeMs: i * 100, sourceMediaTimeMs: i * 100, inferenceDurationMs: 9, frameWidth: f.w ?? W, frameHeight: f.h ?? H, detectedPoseCount: 1, normalized: f.lm, world: f.lm, qualityFlags: [] };
  });
}
function batches(all: PoseFrameRecord[], per = 30): LandmarkBatchRequest[] {
  const out: LandmarkBatchRequest[] = [];
  for (let k = 0; k < all.length; k += per) {
    const fr = all.slice(k, k + per);
    out.push({ schemaVersion: '1.0', batchId: randomUUID(), sequenceNumber: out.length + 1, segmentIndex: 0, firstTimestampMs: fr[0]!.relativeTimeMs, lastTimestampMs: fr.at(-1)!.relativeTimeMs, frameCount: fr.length, frames: fr });
  }
  return out;
}

let t: TestApp;
let worker: INestApplicationContext | undefined;
let therapist: Client;
let patient: Client;
let patientId: string;
let preQueuedRevokedJob: string;
const timings: Array<Record<string, number | string>> = [];

async function login(email: string) {
  const c = new Client(t.app);
  const r = await c.login(email);
  if (r.status !== 200) throw new Error(`login ${r.status}`);
  return c;
}

async function record(all: PoseFrameRecord[], view = 'FRONT'): Promise<string> {
  const s = await therapist.post('/pose-sessions', {
    clientRequestId: randomUUID(),
    patientId,
    captureMode: 'WEBCAM',
    captureView: view,
    model: { name: POSE_MODEL_NAME, variant: 'FULL', version: POSE_MODEL_FILE_VERSION, checksum: POSE_MODEL_SHA256.FULL, sdkVersion: POSE_SDK_VERSION, delegate: 'GPU', executionPath: 'WORKER' },
    capture: { width: W, height: H, frameRate: 30, mirrored: true },
    recordingFps: 10,
  });
  if (s.status !== 201) throw new Error(`session ${s.status} ${JSON.stringify(s.body)}`);
  const id = s.body.data.id as string;
  const bs = batches(all);
  for (const b of bs) {
    const r = await therapist.post(`/pose-sessions/${id}/landmark-batches`, b);
    if (r.status !== 200) throw new Error(`batch ${r.status}`);
  }
  const stats = { inferenceFrameCount: all.length, detectedFrameCount: all.length, droppedFrameCount: 0, recordedFrameCount: all.length, averageInferenceFps: 10, averageInferenceDurationMs: 9, p95InferenceDurationMs: 11, averageRenderFps: 10, segmentCount: 1 };
  const done = await therapist.post(`/pose-sessions/${id}/complete`, { lastSequenceNumber: bs.length, clientStats: stats });
  if (done.status !== 200) throw new Error(`complete ${done.status}`);
  return id;
}

const requestJob = (sid: string, extra: Record<string, unknown> = {}) =>
  therapist.post('/analysis/jobs', { analysisType: 'POSTURE_ANALYSIS', patientId, motionSessionId: sid, ...extra }, { headers: { 'Idempotency-Key': idem(), 'X-Request-Id': `e2e-posture-${randomUUID()}` } });
const getJob = async (id: string) => (await therapist.get(`/analysis/jobs/${id}`)).body.data;
const untilTerminal = (id: string) => waitFor(() => getJob(id), (j) => TERMINAL.includes(j.status), 60_000, 100);

async function resultOf(jobId: string) {
  const row = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: jobId } });
  const detail = await therapist.get(`/posture-results/${row.id}`);
  expect(detail.status).toBe(200);
  const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: jobId }, include: { executions: true } });
  timings.push({
    jobId,
    frames: detail.body.data.analysis.quality.totalFrames,
    queueWaitMs: job.startedAt!.getTime() - job.createdAt.getTime(),
    endToEndMs: job.finishedAt!.getTime() - job.createdAt.getTime(),
    aiServerInferenceMs: row.inferenceDurationMs,
    workerTotalProcessingMs: row.totalProcessingDurationMs,
  });
  return { id: row.id as string, detail: detail.body.data };
}
const metric = (detail: { analysis: { metrics: Array<{ code: string }> } }, code: string) => detail.analysis.metrics.find((m) => m.code === code) as Record<string, unknown>;

beforeAll(async () => {
  setTestEnv({
    REDIS_URL: need('PIPELINE_REDIS_URL'),
    AI_SERVER_URL: need('PIPELINE_AI_SERVER_URL'),
    AI_INTERNAL_SERVICE_TOKEN: need('PIPELINE_AI_TOKEN'),
    OBJECT_STORAGE_ENDPOINT: need('PIPELINE_STORAGE_ENDPOINT'),
    OBJECT_STORAGE_ACCESS_KEY: need('PIPELINE_STORAGE_ACCESS_KEY'),
    OBJECT_STORAGE_SECRET_KEY: need('PIPELINE_STORAGE_SECRET_KEY'),
    OBJECT_STORAGE_BUCKET: process.env.PIPELINE_STORAGE_BUCKET ?? 'remove-test',
    AI_QUEUE_NAME: `remove-test-${randomUUID().slice(0, 8)}`,
    AI_JOB_MAX_ATTEMPTS: '2',
    AI_JOB_BACKOFF_MS: '200',
    OUTBOX_POLL_INTERVAL_MS: '100',
    POSE_MAX_ACTIVE_SESSIONS_PER_USER: '10',
  });
  t = await createApp();
  const f = fixtures(t.prisma);
  const org = await f.org();
  const th = await f.member(org.id, 'THERAPIST');
  const p = await f.member(org.id, 'PATIENT');
  await f.assign(org.id, th.therapistId!, p.patientId!);
  patientId = p.patientId!;
  therapist = await login(th.email);
  patient = await login(p.email);
  for (const consentType of ['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE']) await patient.post('/patients/me/consents', { consentType, policyVersion: 'e2e-2026-12' });

  // Scenario 04 준비: Worker 시작 전에 작업을 만들고 동의를 철회(대기 중 철회 → 실행 직전 재검증으로 차단되어야 함)
  const sid = await record(frames(40, () => ({ lm: landmarks(FRONT) })));
  preQueuedRevokedJob = (await requestJob(sid)).body.data.job.id;
  await patient.post('/patients/me/consents/AI_PROCESSING/revoke', {});

  const { WorkerModule } = await import('../../src/worker/worker.module.js');
  const { WorkerRuntime } = await import('../../src/worker/worker-runtime.js');
  worker = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error'] });
  await worker.get(WorkerRuntime).start();
});

afterAll(async () => {
  if (timings.length) {
    const dir = path.resolve(import.meta.dirname, '../../test-results');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'posture-pipeline-timings.json'), JSON.stringify({ measuredAt: new Date().toISOString(), note: 'CI 실제 PostgreSQL·Redis·FastAPI·RustFS. 작업 생성→완료 시각(DB) 기준', timings }, null, 2));
  }
  await worker?.close();
  await t?.close();
});

describe('STEP 09 자세 분석 실제 파이프라인', () => {
  it('Scenario 04: 대기 중 AI 처리 동의 철회 → 실행 직전 재검증으로 실패, 결과 없음', async () => {
    const job = await untilTerminal(preQueuedRevokedJob);
    expect(job).toMatchObject({ status: 'FAILED', error: { code: 'CONSENT_REVOKED' } });
    expect(await t.prisma.analysisResult.count({ where: { aiJobId: preQueuedRevokedJob } })).toBe(0);
    await patient.post('/patients/me/consents', { consentType: 'AI_PROCESSING', policyVersion: 'e2e-2026-12' });
  });

  let firstResultId: string;
  let firstSession: string;

  it('Scenario 01: 좌표 기록 → RustFS chunk → 분석 작업 → BullMQ → FastAPI 자세 계산 → DB 저장 → 조회(합성 수학 Fixture)', async () => {
    firstSession = await record(frames(80, () => ({ lm: landmarks(FRONT) })));
    const r = await requestJob(firstSession);
    expect(r.status).toBe(202);
    const job = await untilTerminal(r.body.data.job.id);
    expect(job).toMatchObject({ status: 'SUCCEEDED', resultAvailable: true });
    const { id, detail } = await resultOf(job.id);
    firstResultId = id;
    expect(detail).toMatchObject({ captureView: 'FRONT', algorithmVersion: '1.0.0', qualityStatus: 'SUFFICIENT_DATA', reviewStatus: 'NOT_REVIEWED', publication: 'PRIVATE', engineName: 'remove-posture-geometry' });
    expect(detail.analysis.provenance).toMatchObject({ landmarkSource: 'CLIENT_MODEL', analysisSource: 'SERVER_GEOMETRY', poseModelVariant: 'FULL' });
    const tilt = metric(detail, 'SHOULDER_TILT_DEG');
    expect(tilt.value as number).toBeCloseTo((Math.atan2(20, 200) * 180) / Math.PI, 9); // 5.710593°
    expect(tilt).toMatchObject({ qualityStatus: 'AVAILABLE', validSamples: 51, invalidSamples: 0 });
    expect(metric(detail, 'HIP_LINE_TILT_DEG').value).toBe(0);
    expect(detail.analysis.quality.qualityFlags).toContain('CAMERA_ROLL_UNVERIFIED');
    expect(detail.analysis.inputManifestHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('Scenario 01b: 실제 MediaPipe 출력 좌표(정지 이미지, 1000×667) → 측정값 = 좌표로 직접 계산한 값', async () => {
    const lm = REAL.normalized;
    const sid = await record(frames(60, () => ({ lm, w: REAL.frameWidth, h: REAL.frameHeight })));
    const job = await untilTerminal((await requestJob(sid)).body.data.job.id);
    expect(job.status).toBe('SUCCEEDED');
    const { detail } = await resultOf(job.id);
    const px = (i: number) => [lm[i]![0] * REAL.frameWidth, -lm[i]![1] * REAL.frameHeight];
    const [lx, ly] = px(11);
    const [rx, ry] = px(12);
    expect(metric(detail, 'SHOULDER_TILT_DEG').value as number).toBeCloseTo((Math.atan2(ly! - ry!, Math.abs(lx! - rx!)) * 180) / Math.PI, 9);
    // 이 이미지의 인물은 고개를 돌려 두 귀 수평 거리가 짧다 → 정면 머리 기울기는 측정 불가(0 아님)
    expect(metric(detail, 'HEAD_TILT_2D_DEG')).toMatchObject({ value: null, qualityStatus: 'UNAVAILABLE' });
    expect((metric(detail, 'HEAD_TILT_2D_DEG').qualityFlags as string[])).toContain('NARROW_BASELINE');
  });

  it('Scenario 02: 치료사 검토 → 공개 → 환자 결과 조회', async () => {
    expect((await patient.get(`/posture-results/${firstResultId}`)).status).toBe(404);
    expect((await therapist.post(`/posture-results/${firstResultId}/review`, { decision: 'REVIEWED', note: 'E2E 검토' })).status).toBe(200);
    expect((await therapist.post(`/posture-results/${firstResultId}/publish`, {})).status).toBe(200);
    const mine = await patient.get(`/posture-results/${firstResultId}`);
    expect(mine.status).toBe(200);
    expect(mine.body.data.publication).toBe('PUBLISHED');
  });

  it('Scenario 03: 잘못된 촬영 조건(귀 가려짐) → 일부 측정 불가 + 품질 사유, 다른 항목은 계산', async () => {
    const sid = await record(frames(80, () => ({ lm: landmarks(FRONT, { 7: 0.1, 8: 0.1 }) })));
    const job = await untilTerminal((await requestJob(sid)).body.data.job.id);
    const { detail } = await resultOf(job.id);
    expect(metric(detail, 'HEAD_TILT_2D_DEG')).toMatchObject({ value: null, qualityStatus: 'UNAVAILABLE' });
    expect((metric(detail, 'HEAD_TILT_2D_DEG').invalidReasons as Record<string, number>).LOW_VISIBILITY).toBe(51);
    expect(metric(detail, 'SHOULDER_TILT_DEG').qualityStatus).toBe('AVAILABLE');
    expect(detail.qualityStatus).toBe('PARTIAL_DATA');
  });

  it('Scenario 05: 같은 분석 요청 재전송 → 같은 작업, 결과 1건', async () => {
    const again = await requestJob(firstSession);
    expect(again.body.data.replayed).toBe(true);
    expect(await t.prisma.analysisResult.count({ where: { motionSessionId: firstSession } })).toBe(1);
  });

  it('Scenario 06: 재분석 → 새 결과 생성, 이전 결과 보존(같은 입력·같은 버전 → 같은 측정값)', async () => {
    const r = await requestJob(firstSession, { reanalyze: true });
    expect(r.status).toBe(202);
    const job = await untilTerminal(r.body.data.job.id);
    expect(job.status).toBe('SUCCEEDED');
    const { detail } = await resultOf(job.id);
    expect(await t.prisma.analysisResult.count({ where: { motionSessionId: firstSession } })).toBe(2);
    const prev = (await therapist.get(`/posture-results/${firstResultId}`)).body.data;
    expect(prev.publication).toBe('PUBLISHED'); // 이전 결과·공개 상태 유지
    expect(detail.analysis.metrics).toEqual(prev.analysis.metrics); // 재현성
    expect(detail.analysis.configurationHash).toBe(prev.analysis.configurationHash);
    const cmp = await therapist.get(`/posture-results/compare?currentId=${detail.id}&previousId=${firstResultId}`);
    expect(cmp.body.data.metrics.find((m: { code: string }) => m.code === 'SHOULDER_TILT_DEG').delta).toBe(0);
  });
});
