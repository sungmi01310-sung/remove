import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { canonicalJson, type AnalysisExecuteRequest, type AnalysisExecuteResponse, type ExerciseMotionAnalysisOutput } from '@remove/shared-types';
import { loadDemoDefinitions, referenceChecksum, syntheticReferenceSamples } from '../../prisma/seed-exercise-analysis.js';
import { compareExercise } from '../../src/exercise-analysis/exercise-analysis.service.js';
import { TEST_INTERNAL_TOKEN, idem, okResponse, processorWith, publisherWith, recordingQueue, stubAi } from '../pipeline/helpers.js';
import { as, batch, Client, createBody, createPoseApp, grantAll, poseWorld, setTestEnv, type MemoryStorage, type TestApp } from './helpers.js';

setTestEnv({ AI_INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN, AI_JOB_MAX_ATTEMPTS: '1', POSE_MAX_ACTIVE_SESSIONS_PER_USER: '5' });

/**
 * STEP 10 운동 동작 분석(MOTION_ANALYSIS) 작업·결과·정의 API — 실제 PostgreSQL(테스트 DB).
 * - 저장소는 메모리 테스트 더블, AI 서버 호출은 스텁이다. 스텁 응답은 실제 엔진이 합성 좌표로 만든 계약 Fixture를
 *   요청 대상(세션·정의·기준)에 맞춰 식별자만 바꾼 것이다 — 실제 환자 분석 결과가 아니다.
 * - 실제 FastAPI 엔진 경로는 ai-server 통합 테스트(test_exercise_engine.py)에서 검증한다.
 */
const FIXTURE = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, '../../../../packages/shared-types/contracts/fixtures/valid/exercise-motion-analysis-output.json'), 'utf8'),
).payload as ExerciseMotionAnalysisOutput;
const DEMO = loadDemoDefinitions();
const ELBOW = DEMO.get('ELBOW_FLEXION_EXTENSION')!;
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

describe('운동 동작 분석(MOTION_ANALYSIS)', () => {
  let t: TestApp & { storage: MemoryStorage };
  let W: Awaited<ReturnType<typeof poseWorld>>;
  let p1: Client;
  let p2: Client;
  let t1: Client;
  let t2: Client;
  let admin: Client;
  let templateId: string;
  let definitionId: string;
  let referenceId: string;

  /** 게시된 운동 버전 + 데모 정의(DEMO_ENGINEERING_CONFIG) + 합성 기준(TECHNICAL_DEMO_ONLY) */
  async function elbowExercise(orgId: string, userId: string) {
    const code = `EX_ELBOW_${randomUUID().slice(0, 8).toUpperCase()}`;
    const head = await t.prisma.exercise.create({ data: { organizationId: orgId, code, title: '팔꿈치 굽히기', category: 'STRENGTHENING', bodyRegion: 'ELBOW', status: 'PUBLISHED', latestPublishedVersion: 1 } });
    const tpl = await t.prisma.exerciseTemplate.create({
      data: { organizationId: orgId, exerciseId: head.id, createdByUserId: userId, exerciseCode: code, name: '팔꿈치 굽히기', category: 'STRENGTHENING', analysisType: 'REPETITION_COUNT', requiredLandmarks: [11, 13, 15], analysisConfig: {}, versionStatus: 'PUBLISHED', publishedAt: new Date() },
    });
    const def = await t.prisma.exerciseAnalysisDefinition.create({
      data: { organizationId: orgId, exerciseTemplateId: tpl.id, exerciseType: 'ELBOW_FLEXION_EXTENSION', definitionVersion: '1.0.0', schemaVersion: '1.0', config: ELBOW.config as object, configurationHash: ELBOW.configurationHash, thresholdSource: 'DEMO_ENGINEERING_CONFIG' },
    });
    const samples = syntheticReferenceSamples(10, 120, 50);
    const ref = await t.prisma.exerciseReferenceMotion.create({
      data: {
        organizationId: orgId, exerciseTemplateId: tpl.id, definitionId: def.id, exerciseType: 'ELBOW_FLEXION_EXTENSION', referenceVersion: 1, bodySide: 'LEFT', captureView: 'LEFT_SIDE',
        angleMetric: 'ELBOW_FLEXION_PROXY_DEG', angleConvention: 'FLEXION_PROXY_180_MINUS_INTERIOR', coordinateSystem: 'IMAGE_CARTESIAN_PX', samplingIntervalMs: 50, samples,
        smoothingConfig: (ELBOW.config as { smoothing: object }).smoothing, algorithmVersion: '1.0.0', source: 'SYNTHETIC_REFERENCE',
        checksum: referenceChecksum('ELBOW_FLEXION_PROXY_DEG', samples, 50), approvalStatus: 'TECHNICAL_DEMO_ONLY',
      },
    });
    return { templateId: tpl.id, definitionId: def.id, referenceId: ref.id };
  }

  beforeAll(async () => {
    t = await createPoseApp();
    W = await poseWorld(t);
    p1 = await as(t, W.p1.email);
    p2 = await as(t, W.p2.email);
    t1 = await as(t, W.t1.email);
    t2 = await as(t, W.t2.email);
    admin = await as(t, W.admin.email);
    await grantAll(p1);
    await grantAll(p2);
    ({ templateId, definitionId, referenceId } = await elbowExercise(W.o.id, W.t1.user.id));
  });
  afterAll(() => t.close());

  async function completedSession(over: Record<string, unknown> = {}, c: Client = t1, patientId = W.p1.patientId!) {
    const s = await c.post('/pose-sessions', createBody({ patientId, captureView: 'LEFT_SIDE', exerciseTemplateId: templateId, analyzedBodySide: 'LEFT', ...over }));
    if (s.status !== 201) throw new Error(`session ${s.status} ${JSON.stringify(s.body)}`);
    const id = s.body.data.id as string;
    await c.post(`/pose-sessions/${id}/landmark-batches`, batch(1));
    await c.post(`/pose-sessions/${id}/landmark-batches`, batch(2));
    const stats = { inferenceFrameCount: 20, detectedFrameCount: 20, droppedFrameCount: 0, recordedFrameCount: 20, averageInferenceFps: 20, averageInferenceDurationMs: 9, p95InferenceDurationMs: 11, averageRenderFps: 20, segmentCount: 1 };
    const done = await c.post(`/pose-sessions/${id}/complete`, { lastSequenceNumber: 2, clientStats: stats });
    if (done.status !== 200) throw new Error(`complete ${done.status}`);
    return id;
  }

  const requestJob = (c: Client, motionSessionId: string, extra: Record<string, unknown> = {}, patientId = W.p1.patientId!) =>
    c.post('/analysis/jobs', { analysisType: 'MOTION_ANALYSIS', patientId, motionSessionId, ...extra }, { headers: { 'Idempotency-Key': idem() } });

  /** 계약 Fixture를 요청 대상에 맞춘 스텁 응답(수치는 Fixture 그대로) */
  const exerciseResponse = (req: AnalysisExecuteRequest, over: Partial<ExerciseMotionAnalysisOutput> = {}): AnalysisExecuteResponse => {
    const inp = req.exerciseInput!;
    const rc = inp.reference
      ? { ...FIXTURE.referenceComparison, reference: { ...FIXTURE.referenceComparison.reference!, referenceId: inp.reference.referenceId, checksum: inp.reference.checksum } }
      : { ...FIXTURE.referenceComparison, status: 'COMPARISON_NOT_AVAILABLE' as const, reasons: ['NO_REFERENCE'], reference: null, repetitions: [], alignment: null, medianNormalizedDistance: null };
    return okResponse(req, {
      source: 'PATIENT_DATA',
      engine: { name: 'exercise-motion-analysis', version: '1.0.0', kind: 'GEOMETRY_ALGORITHM', modelName: null, modelVersion: null, device: 'cpu' },
      metrics: [],
      qualityFlags: ['NOT_A_DIAGNOSIS'],
      exerciseMotion: {
        ...FIXTURE,
        motionSessionId: inp.motionSessionId,
        definitionId: inp.definition.definitionId,
        definitionHash: inp.definition.configurationHash,
        exerciseVersionId: inp.definition.exerciseVersionId,
        exerciseVersion: inp.definition.exerciseVersion,
        analyzedBodySide: inp.analyzedBodySide,
        exerciseType: inp.exerciseType,
        inputSource: inp.landmarkSource,
        referenceComparison: rc as ExerciseMotionAnalysisOutput['referenceComparison'],
        ...over,
      },
    });
  };

  async function runJob(jobId: string, respond: (req: AnalysisExecuteRequest) => Promise<AnalysisExecuteResponse> | AnalysisExecuteResponse, storage: unknown = t.storage) {
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    let seen: AnalysisExecuteRequest | undefined;
    let called = 0;
    const outcome = await processorWith(t.prisma, stubAi(async (req) => ((seen = req), called++, respond(req))), undefined, storage)
      .process({ aiJobId: jobId, organizationId: W.o.id, requestId: null, schemaVersion: '1.0' })
      .catch((e: Error) => `error:${e.message}`);
    return { outcome, seen, called };
  }

  async function analyzedResult(over: Record<string, unknown> = {}) {
    const sid = await completedSession(over);
    const job = (await requestJob(t1, sid)).body.data.job.id as string;
    const r = await runJob(job, (req) => exerciseResponse(req));
    if (r.outcome !== 'succeeded') throw new Error(String(r.outcome));
    return (await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job } })).id;
  }

  describe('촬영 세션·작업 생성', () => {
    it('지원 운동 목록: 운동·측면·촬영 방향 선택지(ADMIN 403)', async () => {
      const r = await t1.get('/exercise-analysis/catalog');
      expect(r.status).toBe(200);
      expect(r.body.data).toContainEqual(expect.objectContaining({ exerciseTemplateId: templateId, exerciseType: 'ELBOW_FLEXION_EXTENSION', thresholdSource: 'DEMO_ENGINEERING_CONFIG', supportedCaptureViews: { LEFT: ['LEFT_SIDE'], RIGHT: ['RIGHT_SIDE'] } }));
      expect((await p1.get('/exercise-analysis/catalog')).status).toBe(200);
      expect((await admin.get('/exercise-analysis/catalog')).status).toBe(403);
    });

    it('세션: 운동·측면은 함께 지정, 정의가 지원하지 않는 촬영 방향은 400', async () => {
      expect((await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'LEFT_SIDE', exerciseTemplateId: templateId }))).status).toBe(400);
      const front = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'FRONT', exerciseTemplateId: templateId, analyzedBodySide: 'LEFT' }));
      expect(front.status).toBe(400);
      expect(JSON.stringify(front.body.error.details)).toMatch(/capture_view_not_supported_for_exercise/);
    });

    it('담당 치료사: 202 + 기준 자동 선택, 같은 요청은 같은 작업, 진행 중 재분석 409', async () => {
      const sid = await completedSession();
      const a = await requestJob(t1, sid);
      expect(a.status).toBe(202);
      expect(a.body.data.job).toMatchObject({ jobType: 'MOTION_ANALYSIS', status: 'PENDING' });
      const row = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: a.body.data.job.id } });
      expect(row).toMatchObject({ motionSessionId: sid, configVersion: '1.0.0' });
      expect(row.inputPayload).toMatchObject({ definitionId, referenceMotionId: referenceId, analyzedBodySide: 'LEFT', exerciseType: 'ELBOW_FLEXION_EXTENSION' });
      const b = await requestJob(t1, sid);
      expect(b.body.data).toMatchObject({ replayed: true, job: { id: a.body.data.job.id } });
      const c = await requestJob(t1, sid, { reanalyze: true });
      expect(c.status).toBe(409);
      expect(c.body.error.details[0].reason).toBe('ANALYSIS_IN_PROGRESS');
    });

    it('동시 요청: 세션당 진행 중 하나 — 500 없이 202/409(또는 같은 작업 재사용), 작업은 하나', async () => {
      const sid = await completedSession();
      const rs = await Promise.all([requestJob(t1, sid), requestJob(t1, sid), requestJob(t1, sid)]);
      for (const r of rs) expect([202, 409]).toContain(r.status);
      expect(await t.prisma.aIJob.count({ where: { motionSessionId: sid } })).toBe(1);
    });

    it('분석 불가: 운동 미지정 세션 422, 기준 지정이 맞지 않으면 400, 기록 중 세션 422', async () => {
      const plain = await completedSession({ exerciseTemplateId: undefined, analyzedBodySide: undefined });
      const r1 = await requestJob(t1, plain);
      expect(r1.status).toBe(422);
      expect(r1.body.error).toMatchObject({ code: 'EXERCISE_SESSION_NOT_ANALYZABLE', details: [{ reason: 'EXERCISE_NOT_SELECTED' }] });
      const sid = await completedSession();
      expect((await requestJob(t1, sid, { referenceMotionId: randomUUID() })).status).toBe(400);
      const open = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'LEFT_SIDE', exerciseTemplateId: templateId, analyzedBodySide: 'LEFT' }));
      const r3 = await requestJob(t1, open.body.data.id);
      expect(r3.status).toBe(422);
      expect(r3.body.error.details[0].reason).toBe('SESSION_NOT_COMPLETED');
      await t1.post(`/pose-sessions/${open.body.data.id}/cancel`, {});
    });

    it('권한·동의: 비담당 404, 환자·ADMIN 403, 좌표 저장 동의 철회 시 403 CONSENT_REQUIRED', async () => {
      const sid = await completedSession();
      expect((await requestJob(t2, sid)).status).toBe(404);
      expect((await requestJob(t1, sid, {}, W.p2.patientId!)).status).toBe(404);
      expect((await requestJob(p1, sid)).status).toBe(403);
      expect((await requestJob(admin, sid)).status).toBe(403);
      await p1.post('/patients/me/consents/LANDMARK_DATA_STORAGE/revoke', {});
      try {
        const r = await requestJob(t1, sid);
        expect(r.status).toBe(403);
        expect(r.body.error.code).toBe('CONSENT_REQUIRED');
      } finally {
        await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
      }
    });
  });

  describe('Worker 실행·저장', () => {
    it('요청: 정의 스냅샷(해시)·기준(체크섬)·chunk 참조 → 시계열은 저장소(gzip, SHA-256), 결과 행은 불변, ExercisePerformance 변경 없음', async () => {
      const perfBefore = await t.prisma.exercisePerformance.count();
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      const { outcome, seen } = await runJob(job, (req) => exerciseResponse(req));
      expect(outcome).toBe('succeeded');
      const inp = seen!.exerciseInput!;
      expect(inp).toMatchObject({ motionSessionId: sid, exerciseType: 'ELBOW_FLEXION_EXTENSION', analyzedBodySide: 'LEFT', captureView: 'LEFT_SIDE', landmarkSource: 'CLIENT_MODEL', algorithmVersion: '1.0.0' });
      expect(inp.definition).toMatchObject({ definitionId, configurationHash: ELBOW.configurationHash, exerciseVersionId: templateId });
      expect(sha(canonicalJson(inp.definition.config))).toBe(inp.definition.configurationHash);
      expect(inp.reference).toMatchObject({ referenceId, source: 'SYNTHETIC_REFERENCE', approvalStatus: 'TECHNICAL_DEMO_ONLY' });
      expect(referenceChecksum(inp.reference!.angleMetric, inp.reference!.samples, inp.reference!.samplingIntervalMs)).toBe(inp.reference!.checksum);
      expect(inp.chunks.map((c) => c.sequenceNumber)).toEqual([1, 2]);
      expect(seen!.postureInput).toBeUndefined();

      const r = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job } });
      expect(r).toMatchObject({ analysisType: 'MOTION_ANALYSIS', engineKind: 'GEOMETRY_ALGORITHM', modelName: null, exerciseType: 'ELBOW_FLEXION_EXTENSION', analyzedBodySide: 'LEFT', exerciseDefinitionId: definitionId, referenceMotionId: referenceId, configurationHash: ELBOW.configurationHash, qualityStatus: 'VALID', captureView: 'LEFT_SIDE' });
      expect((r.details as Record<string, unknown>).timeSeries).toBeUndefined(); // 대용량 시계열은 행에 넣지 않음
      const obj = t.storage.objects.get(r.timeSeriesObjectKey!)!;
      expect(r.timeSeriesObjectKey).toMatch(new RegExp(`^organizations/${W.o.id}/motion-sessions/${sid}/analysis/[0-9a-f-]{36}-timeseries\\.json\\.gz$`));
      expect(obj.byteLength).toBe(r.timeSeriesSizeBytes);
      expect(sha(obj)).toBe(r.timeSeriesSha256);
      const stored = JSON.parse(gunzipSync(obj).toString('utf8'));
      expect(stored).toMatchObject({ aiJobId: job, motionSessionId: sid });
      expect(stored.timeSeries.frameIndex.length).toBe(FIXTURE.timeSeries.frameIndex.length);
      await expect(t.prisma.analysisResult.update({ where: { id: r.id }, data: { qualityStatus: 'LIMITED' } })).rejects.toThrow(/REMOVE_IMMUTABLE_RECORD/);
      expect(await t.prisma.exercisePerformance.count()).toBe(perfBefore);
    });

    it('정의 해시가 다른 응답·다른 세션 결과 → 계약 검증에서 거부, 결과·시계열 없음', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      const keysBefore = t.storage.objects.size;
      const { outcome } = await runJob(job, (req) => exerciseResponse(req, { definitionHash: 'a'.repeat(64) }));
      expect(String(outcome)).toMatch(/^error:/);
      expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
      expect(t.storage.objects.size).toBe(keysBefore);
    });

    it('좌표 출처를 SERVER_MODEL로 바꾼 응답 → 저장 직전 재검증으로 저장 안 함, 올린 시계열 정리', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      const keysBefore = t.storage.objects.size;
      const { outcome } = await runJob(job, (req) => exerciseResponse(req, { inputSource: 'SERVER_MODEL' }));
      expect(outcome).toBe('error:INPUT_MISMATCH');
      expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
      expect(t.storage.objects.size).toBe(keysBefore);
    });

    it('분석 중 동의 철회 → 결과 저장 안 함(트랜잭션 재검증), 시계열 객체 삭제', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      const keysBefore = t.storage.objects.size;
      try {
        const { outcome } = await runJob(job, async (req) => {
          await t.prisma.consent.updateMany({ where: { patientId: W.p1.patientId!, consentType: 'LANDMARK_DATA_STORAGE', status: 'GRANTED' }, data: { status: 'REVOKED', revokedAt: new Date() } });
          return exerciseResponse(req);
        });
        expect(outcome).toBe('error:CONSENT_REVOKED');
        expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
        expect(t.storage.objects.size).toBe(keysBefore);
      } finally {
        await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
      }
    });

    it('저장소 장애 → 결과 저장 안 함(재시도 가능 오류로 분류), 저장소 없음도 동일', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      t.storage.failPut = true;
      try {
        const { outcome } = await runJob(job, (req) => exerciseResponse(req));
        expect(String(outcome)).toMatch(/EXERCISE_STORAGE_UNAVAILABLE/);
        expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
      } finally {
        t.storage.failPut = false;
      }
      const sid2 = await completedSession();
      const job2 = (await requestJob(t1, sid2)).body.data.job.id;
      const { outcome: o2 } = await runJob(job2, (req) => exerciseResponse(req), null);
      expect(String(o2)).toMatch(/EXERCISE_STORAGE_UNAVAILABLE/);
      expect(await t.prisma.analysisResult.count({ where: { aiJobId: job2 } })).toBe(0);
    });

    it('대기 중 기준 동작 폐기 → 실행 직전 재검증으로 실패, AI 서버 호출 없음', async () => {
      const x = await elbowExercise(W.o.id, W.t1.user.id);
      const s = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'LEFT_SIDE', exerciseTemplateId: x.templateId, analyzedBodySide: 'LEFT' }));
      const sid = s.body.data.id as string;
      await t1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1));
      const stats = { inferenceFrameCount: 10, detectedFrameCount: 10, droppedFrameCount: 0, recordedFrameCount: 10, averageInferenceFps: 20, averageInferenceDurationMs: 9, p95InferenceDurationMs: 11, averageRenderFps: 20, segmentCount: 1 };
      await t1.post(`/pose-sessions/${sid}/complete`, { lastSequenceNumber: 1, clientStats: stats });
      const job = (await requestJob(t1, sid)).body.data.job.id;
      expect((await t1.post(`/exercise-analysis/references/${x.referenceId}/retire`, {})).status).toBe(200);
      const { called } = await runJob(job, (req) => exerciseResponse(req));
      expect(called).toBe(0);
      expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job } })).errorCode).toBe('EXERCISE_INPUT_UNAVAILABLE');
      // 폐기 후 새 요청은 기준 없이 분석(가짜 비교 없음)
      const again = await requestJob(t1, sid, { reanalyze: true });
      expect(again.status).toBe(202);
      expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id: again.body.data.job.id } })).inputPayload).toMatchObject({ referenceMotionId: null });
    });
  });

  describe('결과 조회·검토·공개', () => {
    it('검토 전 공개 불가 → REVIEWED 후 공개 → 환자 조회·시계열 가능, 감사 기록', async () => {
      const id = await analyzedResult();
      expect((await p1.get(`/exercise-analysis-results/${id}`)).status).toBe(404); // 미공개
      const early = await t1.post(`/exercise-analysis-results/${id}/publish`, {});
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('EXERCISE_REVIEW_REQUIRED');
      const detail = await t1.get(`/exercise-analysis-results/${id}`);
      expect(detail.status).toBe(200);
      expect(detail.body.data).toMatchObject({ exerciseType: 'ELBOW_FLEXION_EXTENSION', repetitionCount: FIXTURE.repetitionSummary.repetitionCount, countStatus: 'DETERMINED', thresholdSource: 'DEMO_ENGINEERING_CONFIG', reviewStatus: 'NOT_REVIEWED', publication: 'PRIVATE', timeSeriesAvailable: true });
      expect(detail.body.data.analysis.timeSeries).toBeUndefined();
      expect(JSON.stringify(detail.body.data)).not.toMatch(/"(score|diagnosis|isNormal)"/);
      const reps = await t1.get(`/exercise-analysis-results/${id}/repetitions`);
      expect(reps.body.data).toHaveLength(FIXTURE.repetitions.length);
      await t1.post(`/exercise-analysis-results/${id}/review`, { decision: 'REVIEWED', note: '촬영 각도 확인' });
      const pub = await t1.post(`/exercise-analysis-results/${id}/publish`, {});
      expect(pub.status).toBe(200);
      expect(pub.body.data.publication).toBe('PUBLISHED');
      expect((await t1.post(`/exercise-analysis-results/${id}/publish`, {})).status).toBe(200); // 멱등
      expect((await p1.get(`/exercise-analysis-results/${id}`)).status).toBe(200);
      expect((await p1.get('/patients/me/exercise-analysis-results')).body.data.some((r: { id: string }) => r.id === id)).toBe(true);
      const ts = await p1.get(`/exercise-analysis-results/${id}/time-series`);
      expect(ts.status).toBe(200);
      expect(ts.body.data.timeSeries.smoothedAngle).toHaveLength(FIXTURE.timeSeries.frameIndex.length);
      const actions = (await t.prisma.auditLog.findMany({ where: { resourceId: id }, select: { action: true } })).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['EXERCISE_ANALYSIS_REVIEWED', 'EXERCISE_ANALYSIS_PUBLISHED', 'EXERCISE_ANALYSIS_VIEWED']));
    });

    it('시계열 객체 변조 → SHA-256 불일치로 반환하지 않음(503)', async () => {
      const id = await analyzedResult();
      const row = await t.prisma.analysisResult.findUniqueOrThrow({ where: { id } });
      const original = t.storage.objects.get(row.timeSeriesObjectKey!)!;
      t.storage.objects.set(row.timeSeriesObjectKey!, Buffer.concat([original, Buffer.from([0])]));
      try {
        const r = await t1.get(`/exercise-analysis-results/${id}/time-series`);
        expect(r.status).toBe(503);
        expect(r.body.error.code).toBe('EXERCISE_TIME_SERIES_UNAVAILABLE');
      } finally {
        t.storage.objects.set(row.timeSeriesObjectKey!, original);
      }
    });

    it('접근 제한: 비담당·다른 환자 404, ADMIN 403, 동의 철회 시 치료사도 404', async () => {
      const id = await analyzedResult();
      expect((await t2.get(`/exercise-analysis-results/${id}`)).status).toBe(404);
      expect((await t2.post(`/exercise-analysis-results/${id}/review`, { decision: 'REVIEWED' })).status).toBe(404);
      expect((await p2.get(`/exercise-analysis-results/${id}`)).status).toBe(404);
      expect((await admin.get(`/exercise-analysis-results/${id}`)).status).toBe(403);
      expect((await admin.get(`/exercise-analysis-results/${id}/time-series`)).status).toBe(403);
      expect((await admin.get(`/patients/${W.p1.patientId}/exercise-analysis-results`)).status).toBe(403);
      await p1.post('/patients/me/consents/LANDMARK_DATA_STORAGE/revoke', {});
      try {
        expect((await t1.get(`/exercise-analysis-results/${id}`)).status).toBe(404);
        expect((await t1.post(`/exercise-analysis-results/${id}/review`, { decision: 'REVIEWED' })).status).toBe(404);
        expect((await t1.post(`/exercise-analysis-results/${id}/publish`, {})).status).toBe(403); // 공개 시점 동의 재확인
      } finally {
        await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
      }
    });

    it.each(['AI_PROCESSING', 'LANDMARK_DATA_STORAGE'])('%s 동의 철회: 치료사 목록은 기록만 남고 값은 비운다 → 재동의하면 다시 보임', async (consent) => {
      const id = await analyzedResult();
      const row = async () => (await t1.get(`/patients/${W.p1.patientId}/exercise-analysis-results`)).body.data.find((r: { id: string }) => r.id === id);
      const before = await row();
      expect(before.repetitionCount).not.toBeNull();
      expect(before.observedAngleRange).not.toBeNull();
      await p1.post(`/patients/me/consents/${consent}/revoke`, {});
      try {
        expect(await row()).toMatchObject({ valuesHidden: true, repetitionCount: null, countStatus: 'NOT_DETERMINABLE', observedAngleRange: null, exerciseType: before.exerciseType, createdAt: before.createdAt });
      } finally {
        await grantAll(p1, [consent]);
      }
      expect(await row()).toEqual(before);
    });

    it('비교: 직전 결과와 수치 차이(delta = current − previous)만, 의료적 해석 없음', async () => {
      const a = await analyzedResult();
      const b = await analyzedResult();
      const r = await t1.get(`/exercise-analysis-results/compare?currentId=${b}&previousId=${a}`);
      expect(r.status).toBe(200);
      expect(r.body.data.reasons).toContain('CAMERA_POSITION_UNVERIFIED');
      const m = r.body.data.metrics.find((x: { code: string }) => x.code === 'OBSERVED_ANGLE_RANGE');
      expect(m.delta).toBeCloseTo(m.currentValue - m.previousValue, 12);
      expect(r.body.data.note).toMatch(/치료 효과/);
      expect((await t1.get(`/exercise-analysis-results/compare?currentId=${b}`)).body.data.previousId).toBe(a);
    });
  });

  describe('분석 정의·기준 동작 버전', () => {
    const therapistConfig = (over: Record<string, unknown> = {}) => ({ ...ELBOW.config, thresholdSource: 'THERAPIST_DEFINED_CONFIG', analysisDefinitionVersion: '1.1.0', minDwellMs: 150, ...over });

    it('치료사 정의 새 버전: 이전 버전 폐기(행은 불변), 과거 결과는 당시 정의 참조 유지', async () => {
      const x = await elbowExercise(W.o.id, W.t1.user.id);
      const r = await t1.post('/exercise-analysis/definitions', { exerciseTemplateId: x.templateId, config: therapistConfig() });
      expect(r.status).toBe(201);
      expect(r.body.data).toMatchObject({ definitionVersion: '1.1.0', thresholdSource: 'THERAPIST_DEFINED_CONFIG', active: true });
      expect(r.body.data.configurationHash).toBe(sha(canonicalJson(therapistConfig())));
      const old = await t.prisma.exerciseAnalysisDefinition.findUniqueOrThrow({ where: { id: x.definitionId } });
      expect(old.retiredAt).not.toBeNull();
      expect(old.configurationHash).toBe(ELBOW.configurationHash);
      await expect(t.prisma.exerciseAnalysisDefinition.update({ where: { id: x.definitionId }, data: { definitionVersion: '9.9.9' } })).rejects.toThrow(/REMOVE_IMMUTABLE_RECORD/);
      await expect(t.prisma.exerciseAnalysisDefinition.delete({ where: { id: x.definitionId } })).rejects.toThrow(/REMOVE_IMMUTABLE_RECORD/);
      expect((await t1.post('/exercise-analysis/definitions', { exerciseTemplateId: x.templateId, config: therapistConfig() })).status).toBe(409);
      expect(await t.prisma.auditLog.count({ where: { action: 'EXERCISE_ANALYSIS_DEFINITION_CREATED', resourceId: r.body.data.id } })).toBe(1);
    });

    it('정의 검증: 임계값 순서 위반·모르는 키·데모 출처 표기·다른 운동 종류 → 400, ADMIN 403', async () => {
      const x = await elbowExercise(W.o.id, W.t1.user.id);
      const post = (config: Record<string, unknown>, c: Client = t1) => c.post('/exercise-analysis/definitions', { exerciseTemplateId: x.templateId, config });
      expect((await post(therapistConfig({ lowerExitThreshold: 170 }))).status).toBe(400);
      expect((await post(therapistConfig({ score: 1 }))).status).toBe(400);
      expect((await post(therapistConfig({ thresholdSource: 'DEMO_ENGINEERING_CONFIG' }))).status).toBe(400);
      expect((await post(therapistConfig({ analysisDefinitionVersion: 'v2' }))).status).toBe(400);
      const knee = DEMO.get('KNEE_FLEXION_EXTENSION')!.config;
      expect((await post({ ...knee, thresholdSource: 'THERAPIST_DEFINED_CONFIG', analysisDefinitionVersion: '2.0.0' })).status).toBe(400);
      expect((await post(therapistConfig(), admin)).status).toBe(403);
      expect((await post(therapistConfig(), p1)).status).toBe(403);
    });

    it('치료사 기준 동작: 서버가 체크섬 계산, 버전 증가, 지원하지 않는 촬영 방향·범위 밖 각도 400', async () => {
      const x = await elbowExercise(W.o.id, W.t1.user.id);
      const samples = [10, 40, 90, 120, 90, 40, 10];
      const r = await t1.post('/exercise-analysis/references', { definitionId: x.definitionId, bodySide: 'LEFT', captureView: 'LEFT_SIDE', samplingIntervalMs: 100, samples });
      expect(r.status).toBe(201);
      expect(r.body.data).toMatchObject({ referenceVersion: 2, source: 'THERAPIST_APPROVED_REFERENCE', approvalStatus: 'APPROVED', checksum: referenceChecksum('ELBOW_FLEXION_PROXY_DEG', samples, 100) });
      expect((await t1.post('/exercise-analysis/references', { definitionId: x.definitionId, bodySide: 'LEFT', captureView: 'FRONT', samplingIntervalMs: 100, samples })).status).toBe(400);
      expect((await t1.post('/exercise-analysis/references', { definitionId: x.definitionId, bodySide: 'LEFT', captureView: 'LEFT_SIDE', samplingIntervalMs: 100, samples: [10, 400] })).status).toBe(400);
      expect((await admin.post('/exercise-analysis/references', { definitionId: x.definitionId, bodySide: 'LEFT', captureView: 'LEFT_SIDE', samplingIntervalMs: 100, samples })).status).toBe(403);
      // 승인 기준이 기술 데모 기준보다 우선 선택된다
      const s = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'LEFT_SIDE', exerciseTemplateId: x.templateId, analyzedBodySide: 'LEFT' }));
      const sid = s.body.data.id as string;
      await t1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1));
      const stats = { inferenceFrameCount: 10, detectedFrameCount: 10, droppedFrameCount: 0, recordedFrameCount: 10, averageInferenceFps: 20, averageInferenceDurationMs: 9, p95InferenceDurationMs: 11, averageRenderFps: 20, segmentCount: 1 };
      await t1.post(`/pose-sessions/${sid}/complete`, { lastSequenceNumber: 1, clientStats: stats });
      const job = await requestJob(t1, sid);
      expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job.body.data.job.id } })).inputPayload).toMatchObject({ referenceMotionId: r.body.data.id });
    });

    it('다른 기관의 정의·기준은 보이지 않는다', async () => {
      const tb = await as(t, W.tb.email);
      const list = await tb.get('/exercise-analysis/definitions');
      expect(list.body.data.some((d: { id: string }) => d.id === definitionId)).toBe(false);
      expect((await tb.get(`/exercise-analysis/definitions/${definitionId}`)).status).toBe(404);
      expect((await tb.post('/exercise-analysis/references', { definitionId, bodySide: 'LEFT', captureView: 'LEFT_SIDE', samplingIntervalMs: 50, samples: [1, 2] })).status).toBe(404);
    });
  });

  describe('비교 규칙(순수 함수)', () => {
    it('측면이 다르면 NOT_COMPARABLE·delta 없음, 정의 해시가 다르면 COMPARISON_LIMITED', () => {
      const other = { ...FIXTURE, analyzedBodySide: 'RIGHT' as const };
      const r = compareExercise(FIXTURE, other, 'a', 'b', 'REVIEWED', 'REVIEWED');
      expect(r.status).toBe('NOT_COMPARABLE');
      expect(r.metrics.every((m) => m.delta === null)).toBe(true);
      const l = compareExercise(FIXTURE, { ...FIXTURE, definitionHash: 'b'.repeat(64) }, 'a', 'b', 'REVIEWED', 'REVIEWED');
      expect(l.status).toBe('COMPARISON_LIMITED');
      expect(l.reasons).toContain('DIFFERENT_ANALYSIS_DEFINITION');
    });
    it('횟수 판정 불가면 반복 횟수는 비교하지 않는다(0으로 대체 안 함)', () => {
      const cur = { ...FIXTURE, repetitionSummary: { ...FIXTURE.repetitionSummary, countStatus: 'NOT_DETERMINABLE' as const, repetitionCount: null } };
      const m = compareExercise(FIXTURE, cur, 'a', 'b', 'REVIEWED', 'REVIEWED').metrics.find((x) => x.code === 'REPETITION_COUNT')!;
      expect(m).toMatchObject({ currentValue: null, delta: null, status: 'NOT_COMPARABLE' });
    });
  });
});
