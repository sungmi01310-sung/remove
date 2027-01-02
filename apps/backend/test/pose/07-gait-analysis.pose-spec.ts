import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { AnalysisExecuteRequest, AnalysisExecuteResponse, GaitAnalysisOutput, GaitTimeSeries } from '@remove/shared-types';
import { AiIntegrationService } from '../../src/integrations/ai/ai-integration.service.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { TEST_INTERNAL_TOKEN, idem, okResponse, processorWith, publisherWith, recordingQueue, stubAi } from '../pipeline/helpers.js';
import { as, batch, Client, createBody, grantAll, MemoryStorage, poseWorld, setTestEnv, type TestApp } from './helpers.js';
import { createApp } from '../auth/helpers.js';

setTestEnv({ AI_INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN, AI_JOB_MAX_ATTEMPTS: '1', POSE_MAX_ACTIVE_SESSIONS_PER_USER: '8' });

/**
 * STEP 12 보행 분석(GAIT_ANALYSIS) 작업·Worker 검증·저장·결과 API·검토·공개·비교 — 실제 PostgreSQL(테스트 DB).
 * - AI 서버 호출은 스텁이다. 스텁 응답은 실제 gait-analysis 엔진이 Synthetic 좌표로 만든 계약 Fixture를 요청 대상
 *   (세션·좌표 출처·촬영 프로토콜)에 맞춰 식별자만 바꾼 것이다 — 실제 사람 보행 결과가 아니다.
 * - 실제 FastAPI 엔진 경로는 ai-server tests/integration/test_gait_api.py와 파이프라인 E2E 07에서 검증한다.
 */
const FIXTURE = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../packages/shared-types/contracts/fixtures/valid/gait-analysis-output.json'), 'utf8')).payload as GaitAnalysisOutput;
const SMALL_TS: GaitTimeSeries = {
  frames: { frameIndex: [0, 1, 2], timestampMs: [0, 33.3, 66.7], timestampValid: [true, true, true], poseDetected: [true, true, true], hipCenterValid: [true, true, true], trunkLeanDeg: [1, 1.1, 1.2], segmentId: [0, 0, 0] },
  grids: [],
  acceptedEventIds: [],
  units: { relative: 'BODY_SCALE_RATIO' },
};
const GAIT = { captureView: 'LEFT_SIDE', walkingDirection: 'IMAGE_LEFT_TO_RIGHT', walkingMode: 'OVERGROUND' };

describe('보행 분석(GAIT_ANALYSIS)', () => {
  let t: TestApp & { storage: MemoryStorage };
  let W: Awaited<ReturnType<typeof poseWorld>>;
  let p1: Client;
  let t1: Client;
  let t2: Client;
  let admin: Client;

  beforeAll(async () => {
    const storage = new MemoryStorage();
    const fakeAi = { getCapabilities: async () => ({ capabilities: [] }) };
    const app = await createApp((b) => b.overrideProvider(StorageService).useValue(storage).overrideProvider(AiIntegrationService).useValue(fakeAi));
    t = Object.assign(app, { storage });
    W = await poseWorld(t);
    p1 = await as(t, W.p1.email);
    t1 = await as(t, W.t1.email);
    t2 = await as(t, W.t2.email);
    admin = await as(t, W.admin.email);
    await grantAll(p1);
  });
  afterAll(() => t.close());

  async function completedSession(over: Record<string, unknown> = GAIT) {
    const s = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, ...over }));
    if (s.status !== 201) throw new Error(`session ${s.status} ${JSON.stringify(s.body)}`);
    const id = s.body.data.id as string;
    await t1.post(`/pose-sessions/${id}/landmark-batches`, batch(1));
    const stats = { inferenceFrameCount: 10, detectedFrameCount: 10, droppedFrameCount: 0, recordedFrameCount: 10, averageInferenceFps: 20, averageInferenceDurationMs: 9, p95InferenceDurationMs: 11, averageRenderFps: 20, segmentCount: 1 };
    const done = await t1.post(`/pose-sessions/${id}/complete`, { lastSequenceNumber: 1, clientStats: stats });
    if (done.status !== 200) throw new Error(`complete ${done.status}`);
    return id;
  }

  const requestJob = (c: Client, motionSessionId: string, extra: Record<string, unknown> = {}, patientId = W.p1.patientId!) =>
    c.post('/analysis/jobs', { analysisType: 'GAIT_ANALYSIS', patientId, motionSessionId, ...extra }, { headers: { 'Idempotency-Key': idem() } });

  const gaitResponse = (req: AnalysisExecuteRequest, over: Partial<GaitAnalysisOutput> = {}, withTs = true): AnalysisExecuteResponse => {
    const inp = req.gaitInput!;
    return okResponse(req, {
      source: 'PATIENT_DATA',
      engine: { name: 'gait-analysis', version: '1.0.0', kind: 'GEOMETRY_ALGORITHM', modelName: null, modelVersion: null, device: 'cpu' },
      metrics: [{ code: 'ESTIMATED_STEP_COUNT', value: FIXTURE.stepSummary.estimatedStepCount ?? 0, unit: 'count' }],
      qualityFlags: ['NOT_A_DIAGNOSIS'],
      gait: {
        ...FIXTURE,
        motionSessionId: inp.motionSessionId,
        inputSource: inp.landmarkSource,
        captureProtocol: { ...FIXTURE.captureProtocol, captureView: inp.captureView, walkingDirection: inp.walkingDirection, walkingMode: inp.walkingMode, cameraMirrored: inp.cameraMirrored },
        timeSeries: withTs ? SMALL_TS : null,
        ...over,
      },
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

  async function analyzed(over: Partial<GaitAnalysisOutput> = {}, session: Record<string, unknown> = GAIT, withTs = true) {
    const sid = await completedSession(session);
    const job = (await requestJob(t1, sid)).body.data.job.id as string;
    const r = await runJob(job, (req) => gaitResponse(req, over, withTs));
    if (r.outcome !== 'succeeded') throw new Error(String(r.outcome));
    return { sid, job, resultId: (await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job } })).id };
  }

  describe('촬영 프로토콜·작업 생성', () => {
    it('보행 프로토콜 기록: 진행 방향·모드는 함께, 운동 지정과 배타, BACK은 보행 기록에서만', async () => {
      const ok = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'BACK', walkingDirection: 'AWAY_FROM_CAMERA', walkingMode: 'OVERGROUND' }));
      expect(ok.status).toBe(201);
      expect(ok.body.data).toMatchObject({ captureView: 'BACK', walkingDirection: 'AWAY_FROM_CAMERA', walkingMode: 'OVERGROUND' });
      await t1.post(`/pose-sessions/${ok.body.data.id}/cancel`, { reason: 'USER_CANCELLED' });
      expect((await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, walkingDirection: 'IMAGE_LEFT_TO_RIGHT' }))).status).toBe(400);
      expect((await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'BACK' }))).status).toBe(400);
      expect((await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, ...GAIT, exerciseTemplateId: randomUUID(), analyzedBodySide: 'LEFT' }))).status).toBe(400);
      expect((await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, ...GAIT, walkingMode: 'RUNNING' }))).status).toBe(400);
    });

    it('담당 치료사 202, 같은 세션·알고리즘 버전은 같은 작업, 진행 중 재분석 409, 프로토콜 없음 422, 미완료 422', async () => {
      const sid = await completedSession();
      const r = await requestJob(t1, sid);
      expect(r.status).toBe(202);
      const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: r.body.data.job.id } });
      expect(job).toMatchObject({ jobType: 'GAIT_ANALYSIS', motionSessionId: sid, configVersion: '1.0.0' });
      expect((await requestJob(t1, sid)).body.data).toMatchObject({ replayed: true, job: { id: job.id } });
      expect((await requestJob(t1, sid, { reanalyze: true })).status).toBe(409);
      const plain = await completedSession({ captureView: 'LEFT_SIDE' });
      const np = await requestJob(t1, plain);
      expect(np.status).toBe(422);
      expect(np.body.error.code).toBe('GAIT_PROTOCOL_NOT_SET');
      const open = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, ...GAIT }));
      const inc = await requestJob(t1, open.body.data.id);
      expect(inc.status).toBe(422);
      expect(inc.body.error.code).toBe('GAIT_SESSION_NOT_ANALYZABLE');
      await t1.post(`/pose-sessions/${open.body.data.id}/cancel`, { reason: 'USER_CANCELLED' });
    });

    it('권한: 비담당 404, 환자·ADMIN 403, 클라이언트가 기준·확인 ID 지정 불가 400, 동의 없음 거부', async () => {
      const sid = await completedSession();
      expect((await requestJob(t2, sid)).status).toBe(404);
      expect((await requestJob(p1, sid)).status).toBe(403);
      expect((await requestJob(admin, sid)).status).toBe(403);
      expect((await requestJob(t1, sid, { referenceMotionId: randomUUID() })).status).toBe(400);
      await t.prisma.consent.updateMany({ where: { patientId: W.p1.patientId!, consentType: 'LANDMARK_DATA_STORAGE', status: 'GRANTED' }, data: { status: 'REVOKED', revokedAt: new Date() } });
      const denied = await requestJob(t1, sid, { reanalyze: true });
      expect(denied.status).toBeGreaterThanOrEqual(400);
      expect(await t.prisma.aIJob.count({ where: { motionSessionId: sid, jobType: 'GAIT_ANALYSIS' } })).toBe(0);
      await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
    });
  });

  describe('Worker 실행·검증·저장', () => {
    it('요청: 세션의 촬영 프로토콜·좌표 출처 그대로, 결과 저장(보행 컬럼·설정 해시) + 시계열은 Object Storage(SHA-256)', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id as string;
      const { outcome, seen } = await runJob(job, (req) => gaitResponse(req));
      expect(outcome).toBe('succeeded');
      expect(seen!.gaitInput).toMatchObject({ motionSessionId: sid, ...GAIT, landmarkSource: 'CLIENT_MODEL', algorithmVersion: '1.0.0' });
      expect(seen!.gaitInput!.chunks.length).toBeGreaterThan(0);
      const res = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job } });
      expect(res).toMatchObject({ analysisType: 'GAIT_ANALYSIS', engineKind: 'GEOMETRY_ALGORITHM', modelName: null, walkingDirection: 'IMAGE_LEFT_TO_RIGHT', walkingMode: 'OVERGROUND', captureView: 'LEFT_SIDE', configurationHash: FIXTURE.algorithmConfigHash });
      expect((res.details as Record<string, unknown>).timeSeries).toBeUndefined();
      const obj = t.storage.objects.get(res.timeSeriesObjectKey!)!;
      expect(JSON.parse(gunzipSync(obj).toString('utf8')).timeSeries).toEqual(SMALL_TS);
      // 결과 불변(트리거)
      await expect(t.prisma.analysisResult.update({ where: { id: res.id }, data: { qualityStatus: 'VALID' } })).rejects.toThrow();
    });

    it('프로토콜 미지원 결과(UNSUPPORTED_PROTOCOL, 시계열 없음)도 결과로 저장 — 시계열 컬럼은 모두 비움', async () => {
      const unsupported: Partial<GaitAnalysisOutput> = {
        qualityStatus: 'UNSUPPORTED_PROTOCOL',
        events: [],
        eventSummary: { ...FIXTURE.eventSummary, candidateCount: 0, acceptedCount: 0, rejectedCount: 0, rejectionReasons: {} },
        stepSummary: { ...FIXTURE.stepSummary, observedContactCount: 0, leftObservedContactCount: 0, rightObservedContactCount: 0, estimatedStepCount: null, status: 'UNDETERMINED' },
        stepIntervals: [],
        strideSummary: { cycles: [], bySide: {} as GaitAnalysisOutput['strideSummary']['bySide'] },
        cadenceSummary: { ...FIXTURE.cadenceSummary, value: null, validStepIntervalCount: 0, unavailableReason: 'UNSUPPORTED_PROTOCOL' },
        metrics: [],
      };
      const { resultId } = await analyzed(unsupported, { captureView: 'FRONT', walkingDirection: 'TOWARDS_CAMERA', walkingMode: 'OVERGROUND' }, false);
      const r = await t.prisma.analysisResult.findUniqueOrThrow({ where: { id: resultId } });
      expect(r).toMatchObject({ qualityStatus: 'UNSUPPORTED_PROTOCOL', timeSeriesObjectKey: null, timeSeriesSha256: null, timeSeriesSizeBytes: null });
    });

    it('검증 실패 → 저장 안 함: 프로토콜 변조·점수 필드·cm 단위 Metric·좌표 출처 변조·걸음 수 불일치', async () => {
      const cases: Array<(req: AnalysisExecuteRequest) => AnalysisExecuteResponse> = [
        (req) => gaitResponse(req, { captureProtocol: { ...FIXTURE.captureProtocol, captureView: 'LEFT_SIDE', walkingDirection: 'IMAGE_RIGHT_TO_LEFT', walkingMode: 'OVERGROUND' } }),
        (req) => gaitResponse(req, { gaitScore: 87 } as unknown as Partial<GaitAnalysisOutput>),
        (req) => gaitResponse(req, { metrics: [...FIXTURE.metrics, { code: 'STEP_LENGTH_CM', value: 61, unit: 'ms' }] }),
        (req) => gaitResponse(req, { inputSource: 'SERVER_MODEL' }),
        (req) => gaitResponse(req, { stepSummary: { ...FIXTURE.stepSummary, estimatedStepCount: (FIXTURE.stepSummary.estimatedStepCount ?? 0) + 3 } }),
      ];
      for (const respond of cases) {
        const sid = await completedSession();
        const job = (await requestJob(t1, sid)).body.data.job.id as string;
        const { outcome } = await runJob(job, respond);
        expect(String(outcome)).toContain('error:');
        expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
        expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job } })).status).toBe('FAILED');
      }
    });

    it('분석 중 좌표 저장 동의 철회 → 결과 저장 안 함, 올린 시계열 객체는 정리', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id as string;
      const before = t.storage.deleted.length;
      const { outcome } = await runJob(job, async (req) => {
        await t.prisma.consent.updateMany({ where: { patientId: W.p1.patientId!, consentType: 'LANDMARK_DATA_STORAGE', status: 'GRANTED' }, data: { status: 'REVOKED', revokedAt: new Date() } });
        return gaitResponse(req);
      });
      await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
      expect(outcome).toBe('error:CONSENT_REVOKED');
      expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
      expect(t.storage.deleted.length).toBeGreaterThan(before);
    });

    it('저장소 업로드 실패 → 결과 저장 안 함(재시도 대상 오류)', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id as string;
      t.storage.failPut = true;
      const { outcome } = await runJob(job, (req) => gaitResponse(req));
      t.storage.failPut = false;
      expect(String(outcome)).toContain('GAIT_STORAGE_UNAVAILABLE');
      expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
    });
  });

  describe('결과 API·검토·공개·비교', () => {
    it('치료사 상세·이벤트·주기·Waveform·시계열(SHA-256 확인), 변조 시 503', async () => {
      const { resultId } = await analyzed();
      const d = await t1.get(`/gait-results/${resultId}`);
      expect(d.status).toBe(200);
      expect(d.body.data).toMatchObject({ id: resultId, walkingMode: 'OVERGROUND', estimatedStepCount: FIXTURE.stepSummary.estimatedStepCount, timeSeriesAvailable: true, publication: 'PRIVATE' });
      expect(d.body.data.analysis.timeSeries).toBeUndefined();
      expect((await t1.get(`/gait-results/${resultId}/events`)).body.data.events.length).toBe(FIXTURE.events.length);
      expect((await t1.get(`/gait-results/${resultId}/cycles`)).body.data.cycles.length).toBe(FIXTURE.strideSummary.cycles.length);
      expect((await t1.get(`/gait-results/${resultId}/waveforms`)).body.data.waveformSummary.points).toBe(101);
      const ts = await t1.get(`/gait-results/${resultId}/time-series`);
      expect(ts.status).toBe(200);
      expect(ts.body.data.timeSeries).toEqual(SMALL_TS);
      const row = await t.prisma.analysisResult.findUniqueOrThrow({ where: { id: resultId } });
      t.storage.objects.set(row.timeSeriesObjectKey!, Buffer.from('tampered'));
      expect((await t1.get(`/gait-results/${resultId}/time-series`)).status).toBe(503);
    });

    it('검토 전 공개 409 → 검토 → 공개 → 환자 조회, 비담당 404, ADMIN 403, 환자 미공개 404, 동의 철회 시 404', async () => {
      const { resultId } = await analyzed();
      expect((await p1.get(`/gait-results/${resultId}`)).status).toBe(404);
      const early = await t1.post(`/gait-results/${resultId}/publications`, {});
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('GAIT_REVIEW_REQUIRED');
      expect((await t1.post(`/gait-results/${resultId}/reviews`, { decision: 'REVIEWED', note: '촬영 조건 확인' })).status).toBe(200);
      expect((await t1.post(`/gait-results/${resultId}/publications`, {})).status).toBe(200);
      expect((await t1.get(`/gait-results/${resultId}`)).status).toBe(200); // 조회 감사(VIEWED)
      const mine = await p1.get('/patients/me/gait-results');
      expect(mine.body.data.items.map((x: { id: string }) => x.id)).toContain(resultId);
      expect((await p1.get(`/gait-results/${resultId}/events`)).status).toBe(200);
      expect((await p1.post(`/gait-results/${resultId}/reviews`, { decision: 'REVIEWED' })).status).toBe(403);
      expect((await t2.get(`/gait-results/${resultId}`)).status).toBe(404);
      expect((await admin.get(`/gait-results/${resultId}`)).status).toBe(403);
      expect((await admin.get(`/patients/${W.p1.patientId}/gait-results`)).status).toBe(403);
      await p1.post('/patients/me/consents/LANDMARK_DATA_STORAGE/revoke', {});
      expect((await t1.get(`/gait-results/${resultId}`)).status).toBe(404);
      expect((await p1.get('/patients/me/gait-results')).body.data.items).toEqual([]);
      await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
      const audits = await t.prisma.auditLog.findMany({ where: { resourceId: resultId, action: { in: ['GAIT_ANALYSIS_REVIEWED', 'GAIT_ANALYSIS_PUBLISHED', 'GAIT_ANALYSIS_VIEWED'] } } });
      expect(new Set(audits.map((a) => a.action))).toEqual(new Set(['GAIT_ANALYSIS_REVIEWED', 'GAIT_ANALYSIS_PUBLISHED', 'GAIT_ANALYSIS_VIEWED']));
      expect(JSON.stringify(audits)).not.toContain('촬영 조건 확인'); // 검토 메모 원문은 감사 로그에 남기지 않음
    });

    it.each(['AI_PROCESSING', 'LANDMARK_DATA_STORAGE'])('%s 동의 철회: 치료사 목록은 기록만 남고 값은 비운다 → 재동의하면 다시 보임', async (consent) => {
      const { resultId } = await analyzed();
      const list = async () => (await t1.get(`/patients/${W.p1.patientId}/gait-results`)).body.data;
      const row = async () => (await list()).items.find((r: { id: string }) => r.id === resultId);
      const [before, { total }] = [await row(), await list()];
      expect(before.cadenceStepsPerMin).not.toBeNull();
      expect(before.estimatedStepCount).not.toBeNull();
      await p1.post(`/patients/me/consents/${consent}/revoke`, {});
      try {
        // 유효 주기 수도 0이 아니라 null(0은 측정값으로 읽힌다)
        expect(await row()).toMatchObject({ valuesHidden: true, estimatedStepCount: null, cadenceStepsPerMin: null, meanStepTimeMs: null, leftMedianStrideTimeMs: null, rightMedianStrideTimeMs: null, validCycleCount: null, createdAt: before.createdAt });
        expect((await list()).total).toBe(total);
      } finally {
        await grantAll(p1, [consent]);
      }
      expect(await row()).toEqual(before);
    });

    it('목록 페이지(limit 상한 50), 이전 결과 비교: 같은 조건 COMPARABLE/LIMITED, 보행 모드 다르면 NOT_COMPARABLE', async () => {
      const a = await analyzed();
      const b = await analyzed();
      const page = await t1.get(`/patients/${W.p1.patientId}/gait-results?page=1&limit=2`);
      expect(page.status).toBe(200);
      expect(page.body.data).toMatchObject({ page: 1, limit: 2 });
      expect(page.body.data.items.length).toBe(2);
      expect((await t1.get(`/patients/${W.p1.patientId}/gait-results?limit=51`)).status).toBe(400);
      const cmp = await t1.get(`/gait-results/compare?currentId=${b.resultId}&previousId=${a.resultId}`);
      expect(cmp.status).toBe(200);
      expect(['COMPARABLE', 'COMPARISON_LIMITED']).toContain(cmp.body.data.status);
      expect(cmp.body.data.reasons).toContain('UNCALIBRATED_DISTANCE');
      const cad = cmp.body.data.metrics.find((m: { code: string }) => m.code === 'CADENCE_STEPS_PER_MIN');
      expect(cad.delta).toBe(0);
      const c = await analyzed({}, { ...GAIT, walkingMode: 'TREADMILL' });
      const cmp2 = await t1.get(`/gait-results/compare?currentId=${c.resultId}&previousId=${a.resultId}`);
      expect(cmp2.body.data.status).toBe('NOT_COMPARABLE');
      expect(cmp2.body.data.reasons).toContain('DIFFERENT_WALKING_MODE');
      // 고지 문구(note: '회복·악화…를 뜻하지 않습니다')를 제외한 상태·사유·Metric에 판정 표현이 없다
      expect(JSON.stringify({ ...cmp2.body.data, note: undefined })).not.toMatch(/improv|worse|recover|회복|악화/i);
      expect(cmp2.body.data.note).toContain('뜻하지 않습니다');
    });
  });
});
