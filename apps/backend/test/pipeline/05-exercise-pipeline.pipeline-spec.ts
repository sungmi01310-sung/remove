/**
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
let referenceId: string;
const timings: Array<Record<string, number | string | null>> = [];

async function login(email: string) {
  const c = new Client(t.app);
  const r = await c.login(email);
  if (r.status !== 200) throw new Error(`login ${r.status}`);
  return c;
}

async function record(all: PoseFrameRecord[]): Promise<string> {
  const s = await therapist.post('/pose-sessions', {
    clientRequestId: randomUUID(),
    patientId,
    captureMode: 'WEBCAM',
    captureView: 'LEFT_SIDE',
    facingDirection: 'UNKNOWN',
    exerciseTemplateId: templateId,
    analyzedBodySide: 'LEFT',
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

const requestJob = (sid: string, extra: Record<string, unknown> = {}) =>
  therapist.post('/analysis/jobs', { analysisType: 'MOTION_ANALYSIS', patientId, motionSessionId: sid, ...extra }, { headers: { 'Idempotency-Key': idem(), 'X-Request-Id': `e2e-exercise-${randomUUID()}` } });
const getJob = async (id: string) => (await therapist.get(`/analysis/jobs/${id}`)).body.data;
const untilTerminal = (id: string) => waitFor(() => getJob(id), (j) => TERMINAL.includes(j.status), 60_000, 100);

async function resultOf(jobId: string) {
  const row = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: jobId } });
  const detail = await therapist.get(`/exercise-analysis-results/${row.id}`);
  expect(detail.status).toBe(200);
  const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: jobId } });
  timings.push({
    jobId,
    frames: detail.body.data.analysis.observationSummary.totalFrames,
    queueWaitMs: job.startedAt!.getTime() - job.createdAt.getTime(),
    endToEndMs: job.finishedAt!.getTime() - job.createdAt.getTime(),
    aiServerInferenceMs: row.inferenceDurationMs,
    workerTotalProcessingMs: row.totalProcessingDurationMs,
    engineProcessingTimeMs: detail.body.data.analysis.processingTimeMs,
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
  referenceId = ref.id;

  const { WorkerModule } = await import('../../src/worker/worker.module.js');
  const { WorkerRuntime } = await import('../../src/worker/worker-runtime.js');
  worker = await NestFactory.createApplicationContext(WorkerModule, { logger: ['error'] });
  await worker.get(WorkerRuntime).start();
});

afterAll(async () => {
  if (timings.length) {
    const dir = path.resolve(import.meta.dirname, '../../test-results');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'exercise-pipeline-timings.json'), JSON.stringify({ measuredAt: new Date().toISOString(), note: 'CI 실제 PostgreSQL·Redis·FastAPI·RustFS. 작업 생성→완료 시각(DB) 기준. 합성 좌표 10 FPS', timings }, null, 2));
  }
  await worker?.close();
  await t?.close();
});

describe('STEP 10 운동 동작 분석 실제 파이프라인', () => {
  let firstSession: string;
  let firstResultId: string;
  let firstAnalysis: Record<string, unknown>;

  it('Scenario 01: 5회 반복 좌표 기록 → MOTION_ANALYSIS → BullMQ → FastAPI 엔진 → 결과·시계열 저장 → 조회', async () => {
    const performanceBefore = await t.prisma.exercisePerformance.count();
    firstSession = await record(frames(Math.ceil((5 * PERIOD + 800) / (1000 / FPS)) + 1, (ms) => theta(ms)));
    const r = await requestJob(firstSession);
    expect(r.status).toBe(202);
    const job = await untilTerminal(r.body.data.job.id);
    expect(job).toMatchObject({ status: 'SUCCEEDED', resultAvailable: true });
    const { id, detail } = await resultOf(job.id);
    firstResultId = id;
    firstAnalysis = detail.analysis;
    expect(detail).toMatchObject({ exerciseType: 'ELBOW_FLEXION_EXTENSION', analyzedBodySide: 'LEFT', captureView: 'LEFT_SIDE', qualityStatus: 'VALID', countStatus: 'DETERMINED', repetitionCount: 5, reviewStatus: 'NOT_REVIEWED', publication: 'PRIVATE', timeSeriesAvailable: true });
    const a = detail.analysis;
    expect(a).toMatchObject({ engineName: 'exercise-motion-analysis', engineType: 'GEOMETRY_ALGORITHM', analysisSource: 'SERVER_GEOMETRY', inputSource: 'CLIENT_MODEL', measurementKind: 'PROJECTED_2D_ANGLE', coordinateSystem: 'IMAGE_CARTESIAN_PX', thresholdSource: 'DEMO_ENGINEERING_CONFIG', definitionHash: ELBOW.configurationHash });
    expect(a.repetitions.map((x: { status: string }) => x.status)).toEqual(Array(5).fill('COMPLETED'));
    for (const rep of a.repetitions) expect(rep.maximumAngle).toBeCloseTo(120, 0);
    // 원본(관찰) 범위는 합성 좌표의 θ 범위와 같다(좌표 → 각도 계산이 정확)
    expect(a.movementRangeSummary.raw.minimumAngle).toBeCloseTo(10, 6);
    expect(a.movementRangeSummary.raw.maximumAngle).toBeCloseTo(120, 6);
    // 기준 동작(합성) DTW 비교 — 거리 값 그대로, 점수 아님
    expect(a.referenceComparison.status).toBe('COMPARED');
    expect(a.referenceComparison.reference).toMatchObject({ referenceId, source: 'SYNTHETIC_REFERENCE', approvalStatus: 'TECHNICAL_DEMO_ONLY' });
    expect(a.referenceComparison.comparedRepetitionCount).toBe(5);
    expect(a).not.toHaveProperty('score');
    // 시계열: RustFS에서 SHA-256 확인 후 반환
    const ts = await therapist.get(`/exercise-analysis-results/${id}/time-series`);
    expect(ts.status).toBe(200);
    expect(ts.body.data.timeSeries.timestampMs.length).toBe(a.observationSummary.totalFrames);
    // 수행 기록·재활 계획을 자동으로 바꾸지 않는다
    expect(await t.prisma.exercisePerformance.count()).toBe(performanceBefore);
  });

  it('Scenario 02: 정지 자세 → 반복 0회(판정 불가가 아님), 시계열 저장', async () => {
    const sid = await record(frames(80, () => 10));
    const job = await untilTerminal((await requestJob(sid)).body.data.job.id);
    expect(job.status).toBe('SUCCEEDED');
    const { detail } = await resultOf(job.id);
    expect(detail).toMatchObject({ countStatus: 'DETERMINED', repetitionCount: 0 });
    expect(detail.analysis.repetitions).toEqual([]);
  });

  it('Scenario 03: 치료사 검토 → 공개 → 환자 조회(공개 전 404)', async () => {
    expect((await patient.get(`/exercise-analysis-results/${firstResultId}`)).status).toBe(404);
    expect((await therapist.post(`/exercise-analysis-results/${firstResultId}/publish`, {})).status).toBe(409); // 검토 전 공개 불가
    expect((await therapist.post(`/exercise-analysis-results/${firstResultId}/review`, { decision: 'REVIEWED', note: 'E2E 검토' })).status).toBe(200);
    expect((await therapist.post(`/exercise-analysis-results/${firstResultId}/publish`, {})).status).toBe(200);
    const mine = await patient.get(`/exercise-analysis-results/${firstResultId}`);
    expect(mine.status).toBe(200);
    expect(mine.body.data.publication).toBe('PUBLISHED');
    expect((await patient.get(`/exercise-analysis-results/${firstResultId}/time-series`)).status).toBe(200);
  });

  it('Scenario 04: 같은 요청 재전송 → 같은 작업, 재분석 → 새 결과·같은 값(실행 시간 제외), 비교 delta 0', async () => {
    const again = await requestJob(firstSession);
    expect(again.body.data.replayed).toBe(true);
    const r = await requestJob(firstSession, { reanalyze: true });
    expect(r.status).toBe(202);
    const job = await untilTerminal(r.body.data.job.id);
    expect(job.status).toBe('SUCCEEDED');
    const { id, detail } = await resultOf(job.id);
    expect(await t.prisma.analysisResult.count({ where: { motionSessionId: firstSession } })).toBe(2);
    const strip = (o: Record<string, unknown>) => {
      const { processingTimeMs: _p, stageTimingsMs: _s, ...rest } = o;
      return rest;
    };
    expect(strip(detail.analysis)).toEqual(strip(firstAnalysis));
    const cmp = await therapist.get(`/exercise-analysis-results/compare?currentId=${id}&previousId=${firstResultId}`);
    expect(cmp.status).toBe(200);
    expect(cmp.body.data.metrics.find((m: { code: string }) => m.code === 'REPETITION_COUNT').delta).toBe(0);
  });

  it('Scenario 05: 분석 전 좌표 저장 동의 철회 → 요청 403(CONSENT_REQUIRED), 결과 없음', async () => {
    const sid = await record(frames(40, () => 10));
    await patient.post('/patients/me/consents/LANDMARK_DATA_STORAGE/revoke', {});
    const r = await requestJob(sid);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('CONSENT_REQUIRED');
    expect(await t.prisma.analysisResult.count({ where: { motionSessionId: sid } })).toBe(0);
  });
});
