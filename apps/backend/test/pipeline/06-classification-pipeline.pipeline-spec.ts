/**
 * STEP 11 실제 파이프라인 E2E: 좌표 기록 → EXERCISE_CLASSIFICATION 작업 → BullMQ → FastAPI exercise-classification(실제 PyTorch 가중치,
 * 레지스트리 체크섬 검증) → 결과 저장 → 치료사 확인 → 확인한 운동·측면으로 STEP 10 MOTION_ANALYSIS → 검토·공개 → 환자 조회.
 * CI의 분류 모델은 Synthetic 데이터로만 학습한 EXPERIMENTAL 테스트 모델이다(AI_EXERCISE_CLASSIFICATION_ALLOW_EXPERIMENTAL=true,
 * 테스트 전용). 실제 서비스 모델이 아니며 예측 정확도를 검증하지 않는다 — 실제 모델 실행·고정·출처·저장·연동 흐름을 검증한다.
 *
 * 이하 STEP 10 설명(헬퍼 공용):
 * STEP 10 실제 파이프라인 E2E: HTTP → NestJS(운동 세션 좌표 기록 → RustFS chunk) → MOTION_ANALYSIS 작업(AIJob+Outbox)
 * → Worker(BullMQ) → FastAPI exercise-motion-analysis(RustFS chunk SHA-256 검증·각도·반복·DTW) → 시계열 RustFS 저장
 * → PostgreSQL 결과 → 검토·공개·환자 조회. Queue·AI 서버·저장소를 Mock으로 바꾸지 않는다(필요 환경변수는 02·04와 같음).
 *
 * 입력 좌표는 합성(수학 Fixture)이다: 왼쪽 측면 팔꿈치 굽힘 추정 각도 θ(t)가 10° → 120° → 10°(코사인)로 움직이도록
 * 어깨·팔꿈치·손목을 배치(ai-server tests/exercise_fixtures.py place_joint와 같은 배치). 실제 사람·MediaPipe 동작이 아니다.
 * 분석 정의·기준 동작은 데모(DEMO_ENGINEERING_CONFIG / SYNTHETIC_REFERENCE, TECHNICAL_DEMO_ONLY)이며 임상 기준이 아니다.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_MODEL_SHA256, POSE_SDK_VERSION, type LandmarkBatchRequest, type PoseFrameRecord } from '@remove/shared-types';
import { loadDemoDefinitions, referenceChecksum, syntheticReferenceSamples } from '../../prisma/seed-exercise-analysis.js';
import { Client, createApp, fixtures, idem, setTestEnv, waitFor, type TestApp } from './helpers.js';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} 환경변수가 필요합니다(docs/43·61·73 참고).`);
  return v;
};
const TERMINAL = ['SUCCEEDED', 'FAILED', 'CANCELLED'];
const W = 1280;
const H = 720;
const FPS = 10; // STEP 08 기록 FPS
const ELBOW = loadDemoDefinitions().get('ELBOW_FLEXION_EXTENSION')!;

/** 측면 기본 자세(Cartesian px, Y 위 +) — ai-server _SIDE_BASE와 같은 값 */
const SIDE: Record<number, [number, number]> = { 0: [640, -150], 11: [600, -250], 12: [610, -250], 23: [600, -450], 24: [610, -450], 13: [600, -400], 14: [610, -400], 15: [600, -530], 16: [610, -530], 25: [700, -450], 26: [710, -450], 27: [700, -600], 28: [710, -600] };

/** 왼쪽 팔꿈치 굽힘 추정값 = θ가 되도록 배치(내부각 = 180 − θ) */
function elbowLandmarks(thetaDeg: number): PoseFrameRecord['normalized'] {
  const pts = { ...SIDE };
  const [bx, by] = pts[13]!;
  const th = (thetaDeg * Math.PI) / 180;
  pts[11] = [bx, by + 150];
  pts[15] = [bx + 130 * Math.sin(th), by - 130 * Math.cos(th)];
  return Array.from({ length: 33 }, (_, i) => {
    const [x, y] = pts[i] ?? [W / 2, -H / 2];
    return [x / W, -y / H, -0.1, 0.99, 0.99] as [number, number, number, number, number];
  });
}

/** 반복 1회 = 휴식 800 → 상승 1000 → 유지 500 → 하강 1000 (ms) */
const PERIOD = 3300;
function theta(tMs: number, low = 10, high = 120): number {
  let u = tMs % PERIOD;
  if (u < 800) return low;
  u -= 800;
  if (u < 1000) return low + ((high - low) * (1 - Math.cos((Math.PI * u) / 1000))) / 2;
  u -= 1000;
  if (u < 500) return high;
  u -= 500;
  return high - ((high - low) * (1 - Math.cos((Math.PI * u) / 1000))) / 2;
}

function frames(n: number, angle: (tMs: number) => number): PoseFrameRecord[] {
  return Array.from({ length: n }, (_, i) => {
    const t = (i * 1000) / FPS;
    const lm = elbowLandmarks(angle(t));
    return { frameIndex: i, relativeTimeMs: t, sourceMediaTimeMs: t, inferenceDurationMs: 9, frameWidth: W, frameHeight: H, detectedPoseCount: 1, normalized: lm, world: lm, qualityFlags: [] };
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
let templateId: string;
const timings: Array<Record<string, number | string | null>> = [];

async function login(email: string) {
  const c = new Client(t.app);
  const r = await c.login(email);
  if (r.status !== 200) throw new Error(`login ${r.status}`);
  return c;
}

async function record(all: PoseFrameRecord[]): Promise<string> {
  // 자동 인식용 기록: 운동·측면을 지정하지 않는다(촬영 방향만 사용자 선택)
  const s = await therapist.post('/pose-sessions', {
    clientRequestId: randomUUID(),
    patientId,
    captureMode: 'WEBCAM',
    captureView: 'LEFT_SIDE',
    facingDirection: 'UNKNOWN',
    model: { name: POSE_MODEL_NAME, variant: 'FULL', version: POSE_MODEL_FILE_VERSION, checksum: POSE_MODEL_SHA256.FULL, sdkVersion: POSE_SDK_VERSION, delegate: 'GPU', executionPath: 'WORKER' },
    capture: { width: W, height: H, frameRate: 30, mirrored: true },
    recordingFps: FPS,
  });
  if (s.status !== 201) throw new Error(`session ${s.status} ${JSON.stringify(s.body)}`);
  const id = s.body.data.id as string;
  const bs = batches(all);
  for (const b of bs) {
    const r = await therapist.post(`/pose-sessions/${id}/landmark-batches`, b);
    if (r.status !== 200) throw new Error(`batch ${r.status}`);
  }
  const stats = { inferenceFrameCount: all.length, detectedFrameCount: all.length, droppedFrameCount: 0, recordedFrameCount: all.length, averageInferenceFps: FPS, averageInferenceDurationMs: 9, p95InferenceDurationMs: 11, averageRenderFps: FPS, segmentCount: 1 };
  const done = await therapist.post(`/pose-sessions/${id}/complete`, { lastSequenceNumber: bs.length, clientStats: stats });
  if (done.status !== 200) throw new Error(`complete ${done.status}`);
  return id;
}

const requestJob = (sid: string, extra: Record<string, unknown> = {}, analysisType = 'EXERCISE_CLASSIFICATION') =>
  therapist.post('/analysis/jobs', { analysisType, patientId, motionSessionId: sid, ...extra }, { headers: { 'Idempotency-Key': idem(), 'X-Request-Id': `e2e-classify-${randomUUID()}` } });
const getJob = async (id: string) => (await therapist.get(`/analysis/jobs/${id}`)).body.data;
const untilTerminal = (id: string) => waitFor(() => getJob(id), (j) => TERMINAL.includes(j.status), 60_000, 100);

async function resultOf(jobId: string, kind: 'classification' | 'exercise' = 'classification') {
  const row = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: jobId } });
  const detail = await therapist.get(kind === 'classification' ? `/exercise-classification-results/${row.id}` : `/exercise-analysis-results/${row.id}`);
  expect(detail.status).toBe(200);
  const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: jobId } });
  const d = detail.body.data;
  timings.push({
    jobId,
    kind,
    frames: kind === 'classification' ? d.result.observationSummary.totalFrames : d.analysis.observationSummary.totalFrames,
    queueWaitMs: job.startedAt!.getTime() - job.createdAt.getTime(),
    endToEndMs: job.finishedAt!.getTime() - job.createdAt.getTime(),
    aiServerInferenceMs: row.inferenceDurationMs,
    workerTotalProcessingMs: row.totalProcessingDurationMs,
    engineProcessingTimeMs: kind === 'classification' ? d.result.inferenceTimeMs : d.analysis.processingTimeMs,
  });
  return { id: row.id as string, detail: detail.body.data };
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

  // 게시된 운동 버전 + 데모 분석 정의 + 합성 기준 동작(서버 계산 체크섬)
  const code = `EX_ELBOW_${randomUUID().slice(0, 8).toUpperCase()}`;
  const head = await t.prisma.exercise.create({ data: { organizationId: org.id, code, title: '팔꿈치 굽히기', category: 'STRENGTHENING', bodyRegion: 'ELBOW', status: 'PUBLISHED', latestPublishedVersion: 1 } });
  const tpl = await t.prisma.exerciseTemplate.create({
    data: { organizationId: org.id, exerciseId: head.id, createdByUserId: th.user.id, exerciseCode: code, name: '팔꿈치 굽히기', category: 'STRENGTHENING', analysisType: 'REPETITION_COUNT', requiredLandmarks: [11, 13, 15], analysisConfig: {}, versionStatus: 'PUBLISHED', publishedAt: new Date() },
  });
  const def = await t.prisma.exerciseAnalysisDefinition.create({
    data: { organizationId: org.id, exerciseTemplateId: tpl.id, exerciseType: 'ELBOW_FLEXION_EXTENSION', definitionVersion: '1.0.0', schemaVersion: '1.0', config: ELBOW.config as object, configurationHash: ELBOW.configurationHash, thresholdSource: 'DEMO_ENGINEERING_CONFIG' },
  });
  const samples = syntheticReferenceSamples(10, 120, 50);
  const ref = await t.prisma.exerciseReferenceMotion.create({
    data: {
      organizationId: org.id, exerciseTemplateId: tpl.id, definitionId: def.id, exerciseType: 'ELBOW_FLEXION_EXTENSION', referenceVersion: 1, bodySide: 'LEFT', captureView: 'LEFT_SIDE',
      angleMetric: 'ELBOW_FLEXION_PROXY_DEG', angleConvention: 'FLEXION_PROXY_180_MINUS_INTERIOR', coordinateSystem: 'IMAGE_CARTESIAN_PX', samplingIntervalMs: 50, samples,
      smoothingConfig: (ELBOW.config as { smoothing: object }).smoothing, algorithmVersion: '1.0.0', source: 'SYNTHETIC_REFERENCE',
      checksum: referenceChecksum('ELBOW_FLEXION_PROXY_DEG', samples, 50), approvalStatus: 'TECHNICAL_DEMO_ONLY',
    },
  });
  templateId = tpl.id;
  void ref;

  const { WorkerModule } = await import('../../src/worker/worker.module.js');
  const { WorkerRuntime } = await import('../../src/worker/worker-runtime.js');
  worker = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error'] });
  await worker.get(WorkerRuntime).start();
});

afterAll(async () => {
  if (timings.length) {
    const dir = path.resolve(import.meta.dirname, '../../test-results');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'classification-pipeline-timings.json'), JSON.stringify({ measuredAt: new Date().toISOString(), note: 'CI 실제 PostgreSQL·Redis·FastAPI·RustFS. 작업 생성→완료 시각(DB) 기준. 합성 좌표 10 FPS', timings }, null, 2));
  }
  await worker?.close();
  await t?.close();
});

describe('STEP 11 운동 종류 분류 실제 파이프라인(실제 PyTorch 가중치 · EXPERIMENTAL 테스트 모델)', () => {
  let sid: string;
  let resultId: string;
  let confirmationId: string;

  it('Scenario 01: 좌표 기록 → EXERCISE_CLASSIFICATION → BullMQ → FastAPI 실제 모델 추론 → 결과 저장(모델 고정·출처 분리)', async () => {
    const models = await therapist.get('/ai-models/exercise-classification');
    expect(models.status).toBe(200);
    expect(models.body.data).toMatchObject({ available: true, activeStatus: 'EXPERIMENTAL' });
    const pinnedSum = models.body.data.activePackageChecksum as string;
    sid = await record(frames(Math.ceil((4 * PERIOD + 800) / (1000 / FPS)) + 1, (ms) => theta(ms)));
    const r = await requestJob(sid);
    expect(r.status).toBe(202);
    const job = await untilTerminal(r.body.data.job.id);
    expect(job).toMatchObject({ status: 'SUCCEEDED', resultAvailable: true });
    const { id, detail } = await resultOf(job.id);
    resultId = id;
    const res = detail.result;
    expect(res).toMatchObject({ engineName: 'exercise-classification', classificationSource: 'SERVER_TRAINED_MODEL', inputSource: 'CLIENT_MODEL', classificationModelChecksum: pinnedSum, modelStatus: 'EXPERIMENTAL', inferenceDevice: 'cpu' });
    expect(res.trainingDataSource).toEqual(['SYNTHETIC']);
    expect(res.qualityFlags).toEqual(expect.arrayContaining(['EXPERIMENTAL_MODEL', 'SYNTHETIC_TRAINING_ONLY']));
    expect(['CLASSIFIED', 'UNCERTAIN', 'UNKNOWN', 'MIXED_MOTION']).toContain(res.classificationStatus);
    expect(res.windowPredictions.length).toBeGreaterThan(0);
    const sum = Object.values(res.classScores as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-3);
    expect(detail).toMatchObject({ syntheticTrainingOnly: true, assignedMatch: res.classificationStatus === 'CLASSIFIED' ? 'NO_ASSIGNED_EXERCISE' : 'NOT_CLASSIFIED' });
    const row = await t.prisma.analysisResult.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ analysisType: 'EXERCISE_CLASSIFICATION', engineKind: 'AI_MODEL', classificationModelChecksum: pinnedSum });
    expect((await t.prisma.motionSession.findUniqueOrThrow({ where: { id: sid } })).exerciseTemplateId).toBeNull();
  });

  it('Scenario 02: 치료사 확인(운동·측면 선택) → 확인 값으로 STEP 10 MOTION_ANALYSIS → 실제 기하 분석 결과', async () => {
    const d = (await therapist.get(`/exercise-classification-results/${resultId}`)).body.data;
    const decision = d.classificationStatus === 'CLASSIFIED' && d.predictedExerciseType === 'ELBOW_FLEXION_EXTENSION' ? 'CONFIRMED_PREDICTION' : 'MANUAL_SELECTION';
    const c = await therapist.post(`/exercise-classification-results/${resultId}/confirmations`, { decision, exerciseTemplateId: templateId, analyzedBodySide: 'LEFT', note: 'E2E 확인' });
    expect(c.status).toBe(200);
    confirmationId = c.body.data.latestConfirmation.id;
    const r = await requestJob(sid, { classificationConfirmationId: confirmationId }, 'MOTION_ANALYSIS');
    expect(r.status).toBe(202);
    const job = await untilTerminal(r.body.data.job.id);
    expect(job.status).toBe('SUCCEEDED');
    const { detail } = await resultOf(job.id, 'exercise');
    expect(detail).toMatchObject({ exerciseType: 'ELBOW_FLEXION_EXTENSION', analyzedBodySide: 'LEFT', countStatus: 'DETERMINED', repetitionCount: 4 });
    // 분류 결과와 기하 분석 결과는 별도의 불변 결과
    expect(await t.prisma.analysisResult.count({ where: { motionSessionId: sid } })).toBe(2);
  });

  it('Scenario 03: 분류 결과 검토 → 공개 → 환자 본인 조회, 같은 요청 재전송은 같은 작업', async () => {
    expect((await patient.get(`/exercise-classification-results/${resultId}`)).status).toBe(404);
    expect((await therapist.post(`/exercise-classification-results/${resultId}/reviews`, { decision: 'REVIEWED' })).status).toBe(200);
    expect((await therapist.post(`/exercise-classification-results/${resultId}/publications`, {})).status).toBe(200);
    const mine = await patient.get(`/exercise-classification-results/${resultId}`);
    expect(mine.status).toBe(200);
    expect(mine.body.data.publication).toBe('PUBLISHED');
    expect((await requestJob(sid)).body.data.replayed).toBe(true);
  });
});
