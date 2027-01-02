import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AnalysisExecuteRequest, AnalysisExecuteResponse, ClassificationModelsResponse, ExerciseClassificationOutput } from '@remove/shared-types';
import { loadDemoDefinitions } from '../../prisma/seed-exercise-analysis.js';
import { AiIntegrationService } from '../../src/integrations/ai/ai-integration.service.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { TEST_INTERNAL_TOKEN, idem, okResponse, processorWith, publisherWith, recordingQueue, stubAi } from '../pipeline/helpers.js';
import { as, batch, Client, createBody, grantAll, MemoryStorage, poseWorld, setTestEnv, type TestApp } from './helpers.js';
import { createApp } from '../auth/helpers.js';

setTestEnv({ AI_INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN, AI_JOB_MAX_ATTEMPTS: '1', POSE_MAX_ACTIVE_SESSIONS_PER_USER: '6' });

/**
 * STEP 11 운동 종류 분류(EXERCISE_CLASSIFICATION) 작업·결과·확인·검토·공개 — 실제 PostgreSQL(테스트 DB).
 * - AI 서버 호출은 스텁이다(모델 목록·실행). 실행 스텁 응답은 실제 학습 모델이 Synthetic 좌표로 만든 계약 Fixture를
 *   요청 대상(세션·고정 모델)에 맞춰 식별자만 바꾼 것이다 — 실제 환자 분석 결과가 아니다.
 * - 실제 FastAPI·PyTorch 경로는 ai-server tests/ml/test_ml_torch.py와 파이프라인 E2E 06에서 검증한다.
 */
const FIXTURE = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../packages/shared-types/contracts/fixtures/valid/exercise-classification-output.json'), 'utf8')).payload as ExerciseClassificationOutput;
const ELBOW = loadDemoDefinitions().get('ELBOW_FLEXION_EXTENSION')!;
const MODEL_ID = FIXTURE.classificationModelId;
const MODEL_SUM = FIXTURE.classificationModelChecksum;

describe('운동 종류 분류(EXERCISE_CLASSIFICATION)', () => {
  let t: TestApp & { storage: MemoryStorage };
  let W: Awaited<ReturnType<typeof poseWorld>>;
  let p1: Client;
  let t1: Client;
  let t2: Client;
  let admin: Client;
  let elbowTemplateId: string;
  const models: { value: ClassificationModelsResponse } = {
    value: { available: true, unavailableReason: null, activeModelId: MODEL_ID, activeModelVersion: '0.1.0', activePackageChecksum: MODEL_SUM, activeStatus: 'EXPERIMENTAL', models: [] },
  };

  beforeAll(async () => {
    const storage = new MemoryStorage();
    const fakeAi = { getEvaluationSummary: async () => ({ schemaVersion: '1', items: [{ area: '운동 분류', label: 'Macro F1', value: 0.8 }], notRun: [] }), getClassificationModels: async () => models.value, getCapabilities: async () => ({ capabilities: [] }) };
    const app = await createApp((b) => b.overrideProvider(StorageService).useValue(storage).overrideProvider(AiIntegrationService).useValue(fakeAi));
    t = Object.assign(app, { storage });
    W = await poseWorld(t);
    p1 = await as(t, W.p1.email);
    t1 = await as(t, W.t1.email);
    t2 = await as(t, W.t2.email);
    admin = await as(t, W.admin.email);
    await grantAll(p1);
    // 분석 정의가 있는 게시 운동(팔꿈치) — 확인·STEP 10 연동용
    const code = `EX_ELBOW_${randomUUID().slice(0, 8).toUpperCase()}`;
    const head = await t.prisma.exercise.create({ data: { organizationId: W.o.id, code, title: '팔꿈치 굽히기', category: 'STRENGTHENING', bodyRegion: 'ELBOW', status: 'PUBLISHED', latestPublishedVersion: 1 } });
    const tpl = await t.prisma.exerciseTemplate.create({
      data: { organizationId: W.o.id, exerciseId: head.id, createdByUserId: W.t1.user.id, exerciseCode: code, name: '팔꿈치 굽히기', category: 'STRENGTHENING', analysisType: 'REPETITION_COUNT', requiredLandmarks: [11, 13, 15], analysisConfig: {}, versionStatus: 'PUBLISHED', publishedAt: new Date() },
    });
    await t.prisma.exerciseAnalysisDefinition.create({
      data: { organizationId: W.o.id, exerciseTemplateId: tpl.id, exerciseType: 'ELBOW_FLEXION_EXTENSION', definitionVersion: '1.0.0', schemaVersion: '1.0', config: ELBOW.config as object, configurationHash: ELBOW.configurationHash, thresholdSource: 'DEMO_ENGINEERING_CONFIG' },
    });
    elbowTemplateId = tpl.id;
  });
  afterAll(() => t.close());
  afterEach(() => {
    models.value = { available: true, unavailableReason: null, activeModelId: MODEL_ID, activeModelVersion: '0.1.0', activePackageChecksum: MODEL_SUM, activeStatus: 'EXPERIMENTAL', models: [] };
  });

  /** 운동을 지정하지 않은 좌표 기록(자동 인식용) — 촬영 방향은 사용자 선택 */
  async function completedSession(over: Record<string, unknown> = {}) {
    const s = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'LEFT_SIDE', ...over }));
    if (s.status !== 201) throw new Error(`session ${s.status} ${JSON.stringify(s.body)}`);
    const id = s.body.data.id as string;
    await t1.post(`/pose-sessions/${id}/landmark-batches`, batch(1));
    const stats = { inferenceFrameCount: 10, detectedFrameCount: 10, droppedFrameCount: 0, recordedFrameCount: 10, averageInferenceFps: 20, averageInferenceDurationMs: 9, p95InferenceDurationMs: 11, averageRenderFps: 20, segmentCount: 1 };
    const done = await t1.post(`/pose-sessions/${id}/complete`, { lastSequenceNumber: 1, clientStats: stats });
    if (done.status !== 200) throw new Error(`complete ${done.status}`);
    return id;
  }

  const requestJob = (c: Client, motionSessionId: string, extra: Record<string, unknown> = {}, patientId = W.p1.patientId!) =>
    c.post('/analysis/jobs', { analysisType: 'EXERCISE_CLASSIFICATION', patientId, motionSessionId, ...extra }, { headers: { 'Idempotency-Key': idem() } });

  const clsResponse = (req: AnalysisExecuteRequest, over: Partial<ExerciseClassificationOutput> = {}): AnalysisExecuteResponse => {
    const inp = req.classificationInput!;
    return okResponse(req, {
      source: 'PATIENT_DATA',
      engine: { name: 'exercise-classification', version: '1.0.0', kind: 'AI_MODEL', modelName: inp.modelId, modelVersion: '0.1.0', device: 'cpu' },
      metrics: [{ code: 'CLASSIFICATION_ACCEPTED_WINDOWS', value: 5, unit: 'count' }],
      qualityFlags: ['NOT_A_DIAGNOSIS', 'EXPERIMENTAL_MODEL', 'SYNTHETIC_TRAINING_ONLY'],
      exerciseClassification: { ...FIXTURE, motionSessionId: inp.motionSessionId, inputSource: inp.landmarkSource, classificationModelId: inp.modelId, classificationModelChecksum: inp.modelPackageChecksum, ...over },
    });
  };

  async function runJob(jobId: string, respond: (req: AnalysisExecuteRequest) => AnalysisExecuteResponse | Promise<AnalysisExecuteResponse>) {
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    let seen: AnalysisExecuteRequest | undefined;
    const outcome = await processorWith(t.prisma, stubAi(async (req) => ((seen = req), await respond(req))), undefined, t.storage)
      .process({ aiJobId: jobId, organizationId: W.o.id, requestId: null, schemaVersion: '1.0' })
      .catch((e: Error) => `error:${e.message}`);
    return { outcome, seen };
  }

  async function classified(over: Partial<ExerciseClassificationOutput> = { predictedExerciseType: 'ELBOW_FLEXION_EXTENSION' }, sessionOver: Record<string, unknown> = {}) {
    const sid = await completedSession(sessionOver);
    const job = (await requestJob(t1, sid)).body.data.job.id as string;
    const r = await runJob(job, (req) => clsResponse(req, over));
    if (r.outcome !== 'succeeded') throw new Error(String(r.outcome));
    return { sid, resultId: (await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job } })).id };
  }

  describe('작업 생성·모델 고정', () => {
    it('담당 치료사 202: 서버 모델을 작업에 고정, 같은 세션·같은 모델은 같은 작업, 진행 중 다른 분석은 409', async () => {
      const sid = await completedSession();
      const r = await requestJob(t1, sid);
      expect(r.status).toBe(202);
      const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: r.body.data.job.id } });
      expect(job).toMatchObject({ jobType: 'EXERCISE_CLASSIFICATION', motionSessionId: sid });
      expect(job.inputPayload).toMatchObject({ modelId: MODEL_ID, modelPackageChecksum: MODEL_SUM });
      const again = await requestJob(t1, sid);
      expect(again.body.data).toMatchObject({ replayed: true, job: { id: job.id } });
      expect((await requestJob(t1, sid, { reanalyze: true })).status).toBe(409);
    });

    it('모델 사용 불가(미지정·체크섬 불일치·PyTorch 없음) → 422 MODEL_UNAVAILABLE, 작업 없음(가짜 결과 없음)', async () => {
      const sid = await completedSession();
      models.value = { ...models.value, available: false, unavailableReason: 'MODEL_CHECKSUM_MISMATCH', activeModelId: null, activePackageChecksum: null };
      const r = await requestJob(t1, sid);
      expect(r.status).toBe(422);
      expect(r.body.error).toMatchObject({ code: 'MODEL_UNAVAILABLE' });
      expect(r.body.error.details).toContainEqual({ field: 'analysisType', reason: 'MODEL_CHECKSUM_MISMATCH' });
      expect(await t.prisma.aIJob.count({ where: { motionSessionId: sid } })).toBe(0);
    });

    it('클라이언트는 모델·기준·확인 ID를 지정할 수 없다(400), 미완료 세션 422, 권한·동의: 비담당 404·환자·ADMIN 403', async () => {
      const sid = await completedSession();
      expect((await requestJob(t1, sid, { referenceMotionId: randomUUID() })).status).toBe(400);
      expect((await requestJob(t1, sid, { modelId: 'other' })).status).toBe(400); // 알 수 없는 필드(whitelist)
      const open = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'FRONT' }));
      expect((await requestJob(t1, open.body.data.id)).status).toBe(422);
      await t1.post(`/pose-sessions/${open.body.data.id}/cancel`, { reason: 'USER_CANCELLED' });
      expect((await requestJob(t2, sid)).status).toBe(404);
      expect((await requestJob(p1, sid)).status).toBe(403);
      expect((await requestJob(admin, sid)).status).toBe(403);
    });
  });

  describe('Worker 실행·저장', () => {
    it('요청: 좌표 chunk 참조 + 고정 모델 → 별도의 불변 분류 결과, 좌표 출처 CLIENT_MODEL 유지, 세션·수행 기록 변경 없음', async () => {
      const perfBefore = await t.prisma.exercisePerformance.count();
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      const { outcome, seen } = await runJob(job, (req) => clsResponse(req, { predictedExerciseType: 'LATERAL_ARM_RAISE' }));
      expect(outcome).toBe('succeeded');
      expect(seen!.classificationInput).toMatchObject({ motionSessionId: sid, captureView: 'LEFT_SIDE', landmarkSource: 'CLIENT_MODEL', modelId: MODEL_ID, modelPackageChecksum: MODEL_SUM });
      expect(seen!.exerciseInput).toBeUndefined();
      const r = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job } });
      expect(r).toMatchObject({ analysisType: 'EXERCISE_CLASSIFICATION', engineKind: 'AI_MODEL', modelName: MODEL_ID, classificationModelId: MODEL_ID, classificationModelChecksum: MODEL_SUM, classificationStatus: 'CLASSIFIED', predictedExerciseType: 'LATERAL_ARM_RAISE', exerciseType: null, captureView: 'LEFT_SIDE' });
      expect((r.details as Record<string, unknown>).inputSource).toBe('CLIENT_MODEL');
      await expect(t.prisma.analysisResult.update({ where: { id: r.id }, data: { classificationStatus: 'UNCERTAIN' } })).rejects.toThrow(/REMOVE_IMMUTABLE_RECORD/);
      const session = await t.prisma.motionSession.findUniqueOrThrow({ where: { id: sid } });
      expect(session.exerciseTemplateId).toBeNull(); // AI 예측으로 세션 운동을 바꾸지 않음
      expect(await t.prisma.exercisePerformance.count()).toBe(perfBefore);
    });

    it('불확실(UNCERTAIN)이면 예측 클래스 없음, 확정이 아닌데 클래스를 보낸 응답은 거부', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      expect((await runJob(job, (req) => clsResponse(req, { classificationStatus: 'UNCERTAIN', predictedExerciseType: 'IDLE' }))).outcome).toMatch(/^error:/);
      expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
      const sid2 = await completedSession();
      const job2 = (await requestJob(t1, sid2)).body.data.job.id;
      expect((await runJob(job2, (req) => clsResponse(req, { classificationStatus: 'UNCERTAIN', predictedExerciseType: null, recommendedNextAction: 'SELECT_EXERCISE_MANUALLY' }))).outcome).toBe('succeeded');
      expect(await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job2 } })).toMatchObject({ classificationStatus: 'UNCERTAIN', predictedExerciseType: null });
    });

    it('다른 모델로 실행된 응답·좌표 출처를 SERVER_MODEL로 바꾼 응답·진단 필드 → 저장 안 함', async () => {
      for (const over of [{ classificationModelChecksum: 'b'.repeat(64) }, { inputSource: 'SERVER_MODEL' as const }, { diagnosis: 'NORMAL' } as never]) {
        const sid = await completedSession();
        const job = (await requestJob(t1, sid)).body.data.job.id;
        const { outcome } = await runJob(job, (req) => clsResponse(req, over));
        expect(String(outcome)).toMatch(/^error:/);
        expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
      }
    });

    it('분석 중 좌표 저장 동의 철회 → 결과 저장 안 함', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      const { outcome } = await runJob(job, async (req) => {
        await t.prisma.consent.updateMany({ where: { patientId: W.p1.patientId!, consentType: 'LANDMARK_DATA_STORAGE', status: 'GRANTED' }, data: { status: 'REVOKED', revokedAt: new Date() } });
        return clsResponse(req);
      });
      await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
      expect(outcome).toBe('error:CONSENT_REVOKED');
      expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
    });
  });

  describe('확인·검토·공개·STEP 10 연동', () => {
    it('예측 수용: 같은 종류의 분석 정의가 있는 운동만, 측면·촬영 방향 검증, 이력은 추가만', async () => {
      const { resultId } = await classified();
      const bad = await t1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'CONFIRMED_PREDICTION', exerciseTemplateId: elbowTemplateId, analyzedBodySide: 'RIGHT' });
      expect(bad.status).toBe(400); // 왼쪽 측면 촬영인데 오른쪽 측정(정의가 RIGHT_SIDE만 허용)
      const ok = await t1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'CONFIRMED_PREDICTION', exerciseTemplateId: elbowTemplateId, analyzedBodySide: 'LEFT', note: '확인' });
      expect(ok.status).toBe(200);
      expect(ok.body.data.latestConfirmation).toMatchObject({ decision: 'CONFIRMED_PREDICTION', exerciseType: 'ELBOW_FLEXION_EXTENSION', analyzedBodySide: 'LEFT', predictedExerciseType: 'ELBOW_FLEXION_EXTENSION' });
      const c = await t.prisma.exerciseClassificationConfirmation.findFirstOrThrow({ where: { analysisResultId: resultId } });
      await expect(t.prisma.exerciseClassificationConfirmation.update({ where: { id: c.id }, data: { note: 'x' } })).rejects.toThrow(/REMOVE_IMMUTABLE_RECORD/);
    });

    it('예측과 다른 운동은 「수용」할 수 없고 수동 선택(MANUAL_SELECTION)으로 기록, 예측 거부는 운동 없음', async () => {
      const { resultId } = await classified({ predictedExerciseType: 'LATERAL_ARM_RAISE' });
      expect((await t1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'CONFIRMED_PREDICTION', exerciseTemplateId: elbowTemplateId, analyzedBodySide: 'LEFT' })).status).toBe(400);
      const manual = await t1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'MANUAL_SELECTION', exerciseTemplateId: elbowTemplateId, analyzedBodySide: 'LEFT' });
      expect(manual.status).toBe(200);
      expect((await t1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'REJECTED_PREDICTION', exerciseTemplateId: elbowTemplateId })).status).toBe(400);
      expect((await t1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'REJECTED_PREDICTION' })).status).toBe(200);
    });

    it('세션에 지정된 운동과 예측이 다르면 EXERCISE_TYPE_MISMATCH 표시(자동 변경 없음)', async () => {
      const { resultId, sid } = await classified({ predictedExerciseType: 'KNEE_FLEXION_EXTENSION' }, { exerciseTemplateId: elbowTemplateId, analyzedBodySide: 'LEFT' });
      const d = await t1.get(`/exercise-classification-results/${resultId}`);
      expect(d.body.data).toMatchObject({ assignedExerciseType: 'ELBOW_FLEXION_EXTENSION', assignedMatch: 'EXERCISE_TYPE_MISMATCH', predictedExerciseType: 'KNEE_FLEXION_EXTENSION', syntheticTrainingOnly: true });
      expect((await t.prisma.motionSession.findUniqueOrThrow({ where: { id: sid } })).exerciseTemplateId).toBe(elbowTemplateId);
    });

    it('확인한 운동·측면으로 STEP 10 동작 분석 작업 생성(세션 행은 바뀌지 않음), 거부 확인·다른 세션 확인은 사용 불가', async () => {
      const { resultId, sid } = await classified();
      const rejected = await t1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'REJECTED_PREDICTION' });
      const rejectedId = rejected.body.data.latestConfirmation.id;
      const motion = (extra: Record<string, unknown>) => t1.post('/analysis/jobs', { analysisType: 'MOTION_ANALYSIS', patientId: W.p1.patientId, motionSessionId: sid, ...extra }, { headers: { 'Idempotency-Key': idem() } });
      expect((await motion({})).status).toBe(422); // 운동 미지정
      expect((await motion({ classificationConfirmationId: rejectedId })).status).toBe(400);
      const ok = await t1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'CONFIRMED_PREDICTION', exerciseTemplateId: elbowTemplateId, analyzedBodySide: 'LEFT' });
      const r = await motion({ classificationConfirmationId: ok.body.data.latestConfirmation.id });
      expect(r.status).toBe(202);
      const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: r.body.data.job.id } });
      expect(job.inputPayload).toMatchObject({ exerciseType: 'ELBOW_FLEXION_EXTENSION', analyzedBodySide: 'LEFT', classificationConfirmationId: ok.body.data.latestConfirmation.id });
      expect((await t.prisma.motionSession.findUniqueOrThrow({ where: { id: sid } })).exerciseTemplateId).toBeNull();
      const other = await classified();
      const otherOk = await t1.post(`/exercise-classification-results/${other.resultId}/confirmations`, { decision: 'CONFIRMED_PREDICTION', exerciseTemplateId: elbowTemplateId, analyzedBodySide: 'LEFT' });
      expect((await motion({ classificationConfirmationId: otherOk.body.data.latestConfirmation.id })).status).toBe(400);
    });

    it('검토 전 공개 불가 → 검토 → 공개 → 환자 조회, 비담당·다른 환자 404, ADMIN 403, 동의 철회 시 404', async () => {
      const { resultId } = await classified();
      expect((await p1.get(`/exercise-classification-results/${resultId}`)).status).toBe(404);
      expect((await t1.post(`/exercise-classification-results/${resultId}/publications`, {})).status).toBe(409);
      expect((await t1.post(`/exercise-classification-results/${resultId}/reviews`, { decision: 'REVIEWED' })).status).toBe(200);
      expect((await t1.post(`/exercise-classification-results/${resultId}/publications`, {})).status).toBe(200);
      const mine = await p1.get('/patients/me/exercise-classification-results');
      expect(mine.body.data.map((x: { id: string }) => x.id)).toContain(resultId);
      expect((await p1.get(`/exercise-classification-results/${resultId}/windows`)).body.data.length).toBe(FIXTURE.windowPredictions.length);
      expect((await t2.get(`/exercise-classification-results/${resultId}`)).status).toBe(404);
      expect((await admin.get(`/exercise-classification-results/${resultId}`)).status).toBe(403);
      expect((await p1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'REJECTED_PREDICTION' })).status).toBe(403);
      await p1.post('/patients/me/consents/LANDMARK_DATA_STORAGE/revoke', {});
      expect((await t1.get(`/exercise-classification-results/${resultId}`)).status).toBe(404);
      await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
    });

    it.each(['AI_PROCESSING', 'LANDMARK_DATA_STORAGE'])('%s 동의 철회: 치료사 목록은 기록만 남고 값은 비운다 → 재동의하면 다시 보임', async (consent) => {
      const { resultId } = await classified();
      expect((await t1.post(`/exercise-classification-results/${resultId}/confirmations`, { decision: 'REJECTED_PREDICTION' })).status).toBe(200);
      const row = async () => (await t1.get(`/patients/${W.p1.patientId}/exercise-classification-results`)).body.data.find((r: { id: string }) => r.id === resultId);
      const before = await row();
      expect(before.predictedExerciseType).toBe('ELBOW_FLEXION_EXTENSION');
      expect(before.latestConfirmation).not.toBeNull();
      await p1.post(`/patients/me/consents/${consent}/revoke`, {});
      try {
        const hidden = await row();
        expect(hidden).toMatchObject({ valuesHidden: true, predictedExerciseType: null, predictedScore: null, latestConfirmation: null, createdAt: before.createdAt });
        expect(JSON.stringify(hidden)).not.toContain('ELBOW_FLEXION_EXTENSION');
      } finally {
        await grantAll(p1, [consent]);
      }
      expect(await row()).toEqual(before);
    });

    it('모델 정보 API: ADMIN·치료사 조회 가능(개인정보·모델 파일 없음), 환자 403', async () => {
      models.value = { ...models.value, models: [{ modelId: MODEL_ID, modelVersion: '0.1.0', architecture: 'CNN1D', promotionStatus: 'EXPERIMENTAL', trainingDataSource: ['SYNTHETIC'], packageChecksum: MODEL_SUM, verification: 'OK', serving: true, metadata: { modelId: MODEL_ID }, evaluation: { testWindow: { macroF1: 0.8 } } }] };
      const a = await admin.get('/ai-models/exercise-classification');
      expect(a.status).toBe(200);
      expect(a.body.data.models[0]).toMatchObject({ modelId: MODEL_ID, serving: true });
      expect((await t1.get('/ai-models/exercise-classification/0.1.0/evaluation')).body.data).toMatchObject({ testWindow: { macroF1: 0.8 } });
      expect((await admin.get('/ai-models/exercise-classification/9.9.9')).status).toBe(404);
      expect((await p1.get('/ai-models/exercise-classification')).status).toBe(403);
    });

    it('평가 요약 API: 관리자만 조회(치료사·환자 403)', async () => {
      const a = await admin.get('/ai-models/evaluations');
      expect(a.status).toBe(200);
      expect(a.body.data.items[0]).toMatchObject({ value: 0.8 });
      expect((await t1.get('/ai-models/evaluations')).status).toBe(403);
      expect((await p1.get('/ai-models/evaluations')).status).toBe(403);
    });
  });
});
