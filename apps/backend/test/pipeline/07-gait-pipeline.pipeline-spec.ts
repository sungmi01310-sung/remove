/**
 * STEP 12 실제 파이프라인 E2E: HTTP → NestJS(보행 좌표 기록 → RustFS chunk) → GAIT_ANALYSIS 작업(AIJob+Outbox)
 * → Worker(BullMQ) → FastAPI gait-analysis(RustFS chunk SHA-256 검증·실제 보행 Signal 처리) → 시계열 RustFS 저장
 * → PostgreSQL 결과 → 검토·공개·환자 조회. Queue·AI 서버·저장소를 Mock으로 바꾸지 않는다(필요 환경변수는 02·04·06과 같음).
 *
 * 입력 좌표는 Synthetic Landmark Sequence다(packages/shared-types/contracts/fixtures/gait-synthetic-frames.json —
 * ai-server scripts/export_gait_fixtures.py가 생성, 측면 직선 보행 6초 30 FPS). 실제 사람·MediaPipe 동작이 아니다.
 * - Scenario A·B: 실제 엔진이 보행 이벤트를 검출(VALID/LIMITED, 확정 이벤트 > 0)하고 생성기 정답과 시간 오차 범위 안
 * - Scenario D: 같은 좌표를 2 FPS로 솎아낸 기록 → INSUFFICIENT_DATA(LOW_OBSERVATION_RATE), 이벤트 0(품질 차단)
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
  if (!v) throw new Error(`${k} 환경변수가 필요합니다(docs/43·61·73·91 참고).`);
  return v;
};
const TERMINAL = ['SUCCEEDED', 'FAILED', 'CANCELLED'];
const SYN = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../packages/shared-types/contracts/fixtures/gait-synthetic-frames.json'), 'utf8')) as {
  captureView: string;
  walkingDirection: string;
  truth: Array<{ eventType: 'INITIAL_CONTACT' | 'FOOT_OFF'; side: 'LEFT' | 'RIGHT'; tMs: number }>;
  frames: PoseFrameRecord[];
};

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
const timings: Array<Record<string, number | string | null>> = [];

async function login(email: string) {
  const c = new Client(t.app);
  const r = await c.login(email);
  if (r.status !== 200) throw new Error(`login ${r.status}`);
  return c;
}

async function record(all: PoseFrameRecord[], recordingFps: number): Promise<string> {
  const s = await therapist.post('/pose-sessions', {
    clientRequestId: randomUUID(),
    patientId,
    captureMode: 'WEBCAM',
    captureView: SYN.captureView,
    walkingDirection: SYN.walkingDirection,
    walkingMode: 'OVERGROUND',
    model: { name: POSE_MODEL_NAME, variant: 'FULL', version: POSE_MODEL_FILE_VERSION, checksum: POSE_MODEL_SHA256.FULL, sdkVersion: POSE_SDK_VERSION, delegate: 'GPU', executionPath: 'WORKER' },
    capture: { width: all[0]!.frameWidth, height: all[0]!.frameHeight, frameRate: 30, mirrored: true },
    recordingFps,
  });
  if (s.status !== 201) throw new Error(`session ${s.status} ${JSON.stringify(s.body)}`);
  const id = s.body.data.id as string;
  const bs = batches(all);
  for (const b of bs) {
    const r = await therapist.post(`/pose-sessions/${id}/landmark-batches`, b);
    if (r.status !== 200) throw new Error(`batch ${r.status} ${JSON.stringify(r.body)}`);
  }
  const stats = { inferenceFrameCount: all.length, detectedFrameCount: all.length, droppedFrameCount: 0, recordedFrameCount: all.length, averageInferenceFps: recordingFps, averageInferenceDurationMs: 9, p95InferenceDurationMs: 11, averageRenderFps: recordingFps, segmentCount: 1 };
  const done = await therapist.post(`/pose-sessions/${id}/complete`, { lastSequenceNumber: bs.length, clientStats: stats });
  if (done.status !== 200) throw new Error(`complete ${done.status}`);
  return id;
}

const requestJob = (sid: string, extra: Record<string, unknown> = {}) =>
  therapist.post('/analysis/jobs', { analysisType: 'GAIT_ANALYSIS', patientId, motionSessionId: sid, ...extra }, { headers: { 'Idempotency-Key': idem(), 'X-Request-Id': `e2e-gait-${randomUUID()}` } });
const getJob = async (id: string) => (await therapist.get(`/analysis/jobs/${id}`)).body.data;
const untilTerminal = (id: string) => waitFor(() => getJob(id), (j) => TERMINAL.includes(j.status), 60_000, 100);

async function resultOf(jobId: string, label: string) {
  const row = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: jobId } });
  const detail = await therapist.get(`/gait-results/${row.id}`);
  expect(detail.status).toBe(200);
  const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: jobId } });
  const d = detail.body.data;
  timings.push({
    label,
    jobId,
    frames: d.analysis.observationSummary.totalFrames,
    qualityStatus: d.qualityStatus,
    queueWaitMs: job.startedAt!.getTime() - job.createdAt.getTime(),
    endToEndMs: job.finishedAt!.getTime() - job.createdAt.getTime(),
    aiServerInferenceMs: row.inferenceDurationMs,
    workerTotalProcessingMs: row.totalProcessingDurationMs,
    engineProcessingTimeMs: d.analysis.processingTimeMs,
  });
  return { id: row.id as string, row, detail: d };
}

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
  const { WorkerModule } = await import('../../src/worker/worker.module.js');
  const { WorkerRuntime } = await import('../../src/worker/worker-runtime.js');
  worker = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error'] });
  await worker.get(WorkerRuntime).start();
});

afterAll(async () => {
  if (timings.length) {
    const dir = path.resolve(import.meta.dirname, '../../test-results');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'gait-pipeline-timings.json'), JSON.stringify({ measuredAt: new Date().toISOString(), note: 'CI 실제 PostgreSQL·Redis·FastAPI·RustFS. 작업 생성→완료 시각(DB) 기준. Synthetic 보행 좌표', timings }, null, 2));
  }
  await worker?.close();
  await t?.close();
});

describe('STEP 12 보행 분석 실제 파이프라인(실제 gait-analysis 엔진 · Synthetic 좌표)', () => {
  let sid: string;
  let resultId: string;

  it('Scenario A·B: 보행 기록(30 FPS) → GAIT_ANALYSIS → BullMQ → FastAPI 실제 엔진 → 이벤트 검출 → 결과·시계열(RustFS SHA-256) 저장', async () => {
    sid = await record(SYN.frames, 30);
    const r = await requestJob(sid);
    expect(r.status).toBe(202);
    const job = await untilTerminal(r.body.data.job.id);
    expect(job).toMatchObject({ status: 'SUCCEEDED', resultAvailable: true });
    const { id, row, detail } = await resultOf(job.id, 'synthetic-30fps');
    resultId = id;
    const a = detail.analysis;
    expect(a).toMatchObject({ engineName: 'gait-analysis', engineType: 'GEOMETRY_ALGORITHM', analysisSource: 'SERVER_GEOMETRY', inputSource: 'CLIENT_MODEL', calibrationStatus: 'UNCALIBRATED' });
    expect(['VALID', 'LIMITED']).toContain(a.qualityStatus);
    expect(a.directionSummary.status).toBe('DIRECTION_CONFIRMED');
    const accepted = (a.events as Array<{ accepted: boolean; eventType: string; bodySide: string; timestampMs: number }>).filter((e) => e.accepted);
    expect(accepted.length).toBeGreaterThan(8);
    // 생성기 정답(실제 접지 시각) 대비 IC Proxy 시간 오차 ≤ 150 ms(실제 엔진 실행 결과 확인 — 정확도 주장 아님)
    for (const e of accepted.filter((x) => x.eventType === 'INITIAL_CONTACT_PROXY')) {
      const gt = SYN.truth.filter((g) => g.eventType === 'INITIAL_CONTACT' && g.side === e.bodySide).map((g) => g.tMs);
      expect(Math.min(...gt.map((g) => Math.abs(g - e.timestampMs)))).toBeLessThanOrEqual(150);
    }
    expect(detail.estimatedStepCount).toBe(accepted.filter((e) => e.eventType === 'INITIAL_CONTACT_PROXY').length);
    expect(detail.cadenceStepsPerMin).not.toBeNull();
    expect(row).toMatchObject({ analysisType: 'GAIT_ANALYSIS', engineKind: 'GEOMETRY_ALGORITHM', walkingDirection: SYN.walkingDirection, walkingMode: 'OVERGROUND' });
    expect(row.timeSeriesObjectKey).toMatch(/\/analysis\/.+-timeseries\.json\.gz$/);
    const ts = await therapist.get(`/gait-results/${id}/time-series`);
    expect(ts.status).toBe(200);
    expect(ts.body.data.timeSeries.frames.frameIndex.length).toBe(SYN.frames.length);
    expect((await therapist.get(`/gait-results/${id}/waveforms`)).body.data.waveformSummary.points).toBe(101);
  });

  it('Scenario A(계속): 검토 → 공개 → 환자 본인 조회, 같은 요청 재전송은 같은 작업', async () => {
    expect((await patient.get(`/gait-results/${resultId}`)).status).toBe(404);
    expect((await therapist.post(`/gait-results/${resultId}/reviews`, { decision: 'REVIEWED' })).status).toBe(200);
    expect((await therapist.post(`/gait-results/${resultId}/publications`, {})).status).toBe(200);
    const mine = await patient.get(`/gait-results/${resultId}`);
    expect(mine.status).toBe(200);
    expect(mine.body.data.publication).toBe('PUBLISHED');
    expect((await requestJob(sid)).body.data.replayed).toBe(true);
  });

  it('Scenario D: 같은 좌표를 2 FPS로 솎아낸 기록 → 실제 엔진이 INSUFFICIENT_DATA(LOW_OBSERVATION_RATE), 이벤트 0 — 품질 차단', async () => {
    const sparse = SYN.frames.filter((_, i) => i % 15 === 0).map((f, i) => ({ ...f, frameIndex: i }));
    const low = await record(sparse, 2);
    const r = await requestJob(low);
    const job = await untilTerminal(r.body.data.job.id);
    expect(job.status).toBe('SUCCEEDED'); // 분석 실행은 성공, 결과 품질이 INSUFFICIENT_DATA
    const { row, detail } = await resultOf(job.id, 'low-fps-2');
    expect(detail.qualityStatus).toBe('INSUFFICIENT_DATA');
    expect(detail.analysis.qualityFlags).toContain('LOW_OBSERVATION_RATE');
    expect(detail.analysis.events).toEqual([]);
    expect(detail.estimatedStepCount).toBeNull();
    expect(detail.cadenceStepsPerMin).toBeNull();
    expect(row.timeSeriesObjectKey).toBeNull(); // 시계열 없음(측정하지 않음)
  });
});
