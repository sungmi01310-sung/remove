import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AnalysisExecuteRequest, AnalysisExecuteResponse, PostureAnalysisOutput } from '@remove/shared-types';
import { comparePosture } from '../../src/posture-results/posture-results.service.js';
import { TEST_INTERNAL_TOKEN, idem, okResponse, processorWith, publisherWith, recordingQueue, stubAi } from '../pipeline/helpers.js';
import { as, batch, Client, createBody, createPoseApp, grantAll, poseWorld, setTestEnv, type MemoryStorage, type TestApp } from './helpers.js';

setTestEnv({ AI_INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN, AI_JOB_MAX_ATTEMPTS: '1', POSE_MAX_ACTIVE_SESSIONS_PER_USER: '5' });

/**
 * STEP 09 자세 분석 작업·결과 API — 실제 PostgreSQL. 저장소는 메모리 테스트 더블, AI 서버 호출은 스텁(테스트 더블)이며
 * 스텁 응답은 실제 엔진이 만든 계약 Fixture(합성 좌표 결과)를 사용한다. 실제 FastAPI·Redis·RustFS 경로는 pipeline-spec(CI)에서 검증.
 */
const FIXTURE = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../packages/shared-types/contracts/fixtures/valid/posture-analysis-output.json'), 'utf8')).payload as PostureAnalysisOutput;

describe('자세 분석(POSTURE_ANALYSIS) 작업·결과', () => {
  let t: TestApp & { storage: MemoryStorage };
  let W: Awaited<ReturnType<typeof poseWorld>>;
  let p1: Client;
  let p2: Client;
  let t1: Client;
  let t2: Client;
  let admin: Client;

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
  });
  afterAll(() => t.close());

  /** 담당 치료사가 환자 p1을 기록한 완료 세션 */
  async function completedSession(over: Record<string, unknown> = { captureView: 'FRONT' }, c: Client = t1, patientId: string | undefined = W.p1.patientId!) {
    const s = await c.post('/pose-sessions', createBody({ ...(patientId ? { patientId } : {}), ...over }));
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
    c.post('/analysis/jobs', { analysisType: 'POSTURE_ANALYSIS', patientId, motionSessionId, ...extra }, { headers: { 'Idempotency-Key': idem() } });

  const postureResponse = (req: AnalysisExecuteRequest, over: Partial<PostureAnalysisOutput> = {}): AnalysisExecuteResponse =>
    okResponse(req, {
      source: 'PATIENT_DATA',
      engine: { name: 'remove-posture-geometry', version: '1.0.0', kind: 'GEOMETRY_ALGORITHM', modelName: null, modelVersion: null, device: 'cpu' },
      metrics: [],
      qualityFlags: ['NOT_A_DIAGNOSIS'],
      posture: { ...FIXTURE, motionSessionId: req.postureInput!.motionSessionId, ...over },
    });

  async function runJob(jobId: string, respond: (req: AnalysisExecuteRequest) => Promise<AnalysisExecuteResponse> | AnalysisExecuteResponse) {
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    let seen: AnalysisExecuteRequest | undefined;
    let called = 0;
    const outcome = await processorWith(t.prisma, stubAi(async (req) => ((seen = req), called++, respond(req))))
      .process({ aiJobId: jobId, organizationId: W.o.id, requestId: null, schemaVersion: '1.0' })
      .catch((e: Error) => `error:${e.message}`);
    return { outcome, seen, called };
  }

  async function analyzedResult(over: Record<string, unknown> = { captureView: 'FRONT' }) {
    const sid = await completedSession(over);
    const job = (await requestJob(t1, sid)).body.data.job.id as string;
    const r = await runJob(job, (req) => postureResponse(req));
    if (r.outcome !== 'succeeded') throw new Error(String(r.outcome));
    return (await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job } })).id;
  }

  describe('작업 생성', () => {
    it('담당 치료사: 완료된 정면 세션 → 202, 같은 요청 재전송은 같은 작업(중복 결과 방지), 진행 중 재분석은 409', async () => {
      const sid = await completedSession();
      const a = await requestJob(t1, sid);
      expect(a.status).toBe(202);
      expect(a.body.data.job).toMatchObject({ jobType: 'POSTURE_ANALYSIS', status: 'PENDING', patientId: W.p1.patientId });
      const b = await requestJob(t1, sid);
      expect(b.body.data).toMatchObject({ replayed: true, job: { id: a.body.data.job.id } });
      const c = await requestJob(t1, sid, { reanalyze: true });
      expect(c.status).toBe(409);
      expect(c.body.error.details[0].reason).toBe('ANALYSIS_IN_PROGRESS');
      const row = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: a.body.data.job.id } });
      expect(row).toMatchObject({ motionSessionId: sid, configVersion: '1.0.0', assessmentId: null });
      expect(await t.prisma.outboxEvent.count({ where: { aggregateId: a.body.data.job.id } })).toBe(1);
    });

    it('분석할 수 없는 세션: 기록 중(미완료) · 촬영 방향 UNKNOWN → 422 POSTURE_SESSION_NOT_ANALYZABLE', async () => {
      const open = await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'FRONT' }));
      const r1 = await requestJob(t1, open.body.data.id);
      expect(r1.status).toBe(422);
      expect(r1.body.error.details[0].reason).toBe('SESSION_NOT_COMPLETED');
      await t1.post(`/pose-sessions/${open.body.data.id}/cancel`, {});
      const unknown = await completedSession({});
      const r2 = await requestJob(t1, unknown);
      expect(r2.status).toBe(422);
      expect(r2.body.error.details[0].reason).toBe('CAPTURE_VIEW_UNKNOWN');
    });

    it('권한: 비담당 치료사·다른 환자 ID 404, 환자·ADMIN 역할 403, 측면이 아닌데 바라보는 방향 지정 400', async () => {
      const sid = await completedSession();
      expect((await requestJob(t2, sid)).status).toBe(404);
      expect((await requestJob(t1, sid, {}, W.p2.patientId!)).status).toBe(404); // 세션의 환자와 다름
      expect((await requestJob(p1, sid)).status).toBe(403);
      expect((await requestJob(admin, sid)).status).toBe(403);
      expect((await t1.post('/pose-sessions', createBody({ patientId: W.p1.patientId, captureView: 'FRONT', facingDirection: 'IMAGE_LEFT' }))).status).toBe(400);
    });

    it('좌표 저장 동의 철회 후 신규 분석 요청 → 403 CONSENT_REQUIRED', async () => {
      const sid = await completedSession();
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
    it('Worker 요청: 저장된 chunk 참조(키·크기·gzip SHA-256)와 촬영 메타데이터만 전달 → 결과 저장(불변·출처 유지)', async () => {
      const sid = await completedSession({ captureView: 'FRONT' });
      const job = (await requestJob(t1, sid)).body.data.job.id;
      const { outcome, seen } = await runJob(job, (req) => postureResponse(req));
      expect(outcome).toBe('succeeded');
      const pi = seen!.postureInput!;
      expect(pi).toMatchObject({ motionSessionId: sid, captureView: 'FRONT', facingDirection: 'UNKNOWN', landmarkSource: 'CLIENT_MODEL', algorithmVersion: '1.0.0', cameraMirrored: true });
      expect(pi.chunks.map((c) => c.sequenceNumber)).toEqual([1, 2]);
      for (const c of pi.chunks) {
        const obj = t.storage.objects.get(c.key)!;
        expect(c.sizeBytes).toBe(obj.byteLength);
        expect(c.sha256).toBe(createHash('sha256').update(obj).digest('hex')); // AI 서버가 이 값으로 내려받은 바이트를 검증
      }
      expect(seen!.input).toBeUndefined();
      const r = await t.prisma.analysisResult.findFirstOrThrow({ where: { aiJobId: job } });
      expect(r).toMatchObject({ motionSessionId: sid, analysisType: 'POSTURE_ANALYSIS', engineKind: 'GEOMETRY_ALGORITHM', modelName: null, algorithmVersion: '1.0.0', captureView: 'FRONT', reviewStatus: 'NOT_REVIEWED' });
      expect((r.details as { provenance: { landmarkSource: string } }).provenance.landmarkSource).toBe('CLIENT_MODEL');
      // 결과 불변(STEP 07 트리거 유지)
      await expect(t.prisma.analysisResult.update({ where: { id: r.id }, data: { qualityStatus: 'SUFFICIENT_DATA' } })).rejects.toThrow(/REMOVE_IMMUTABLE_RECORD/);
    });

    it('대기 중 동의 철회 → 실행 직전 재검증으로 실패, AI 서버 호출 없음', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      await p1.post('/patients/me/consents/AI_PROCESSING/revoke', {});
      try {
        const { called } = await runJob(job, (req) => postureResponse(req));
        expect(called).toBe(0);
        expect(await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job } })).toMatchObject({ status: 'FAILED', errorCode: 'CONSENT_REVOKED' });
      } finally {
        await grantAll(p1, ['AI_PROCESSING']);
      }
    });

    it('분석 중 동의 철회 → 저장 직전 재검증(트랜잭션)으로 결과를 저장하지 않음', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      try {
        const { outcome } = await runJob(job, async (req) => {
          await t.prisma.consent.updateMany({ where: { patientId: W.p1.patientId!, consentType: 'LANDMARK_DATA_STORAGE', status: 'GRANTED' }, data: { status: 'REVOKED', revokedAt: new Date() } });
          return postureResponse(req);
        });
        expect(outcome).toBe('error:CONSENT_REVOKED');
        expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
        expect(await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job } })).toMatchObject({ status: 'FAILED', errorCode: 'CONSENT_REVOKED' });
      } finally {
        await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
      }
    });

    it('원본 좌표 출처를 SERVER_MODEL로 바꾼 응답·다른 세션 결과는 저장하지 않음', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      const { outcome } = await runJob(job, (req) => postureResponse(req, { provenance: { ...FIXTURE.provenance, landmarkSource: 'SERVER_MODEL' } }));
      expect(outcome).toBe('error:INPUT_MISMATCH');
      expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
    });

    it('계약 위반 응답(점수 필드·측정 불가인데 값 존재)은 거부', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      const bad = { ...FIXTURE.metrics[0]!, qualityStatus: 'UNAVAILABLE' as const };
      const { outcome } = await runJob(job, (req) => postureResponse(req, { metrics: [bad] }));
      expect(String(outcome)).toMatch(/^error:/);
      expect(await t.prisma.analysisResult.count({ where: { aiJobId: job } })).toBe(0);
    });

    it('세션 취소(좌표 삭제) 후 대기 작업 → POSTURE_INPUT_UNAVAILABLE', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      await t.prisma.motionSeriesArtifact.updateMany({ where: { motionSessionId: sid }, data: { deletedAt: new Date() } });
      const { called } = await runJob(job, (req) => postureResponse(req));
      expect(called).toBe(0);
      expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id: job } })).errorCode).toBe('POSTURE_INPUT_UNAVAILABLE');
    });

    it('재분석은 새 결과를 만들고 이전 결과를 보존', async () => {
      const sid = await completedSession();
      const j1 = (await requestJob(t1, sid)).body.data.job.id;
      await runJob(j1, (req) => postureResponse(req));
      const j2 = (await requestJob(t1, sid, { reanalyze: true })).body.data.job.id;
      await runJob(j2, (req) => postureResponse(req));
      expect(await t.prisma.analysisResult.count({ where: { motionSessionId: sid } })).toBe(2);
    });

    it('ADMIN은 작업 결과 API로 환자 측정값을 볼 수 없다(404)', async () => {
      const sid = await completedSession();
      const job = (await requestJob(t1, sid)).body.data.job.id;
      await runJob(job, (req) => postureResponse(req));
      // 역할은 허용(작업 상태 운영)되지만 환자 분석 리소스 정책에서 거부 → 존재를 숨기는 404(STEP 07 규칙)
      expect((await admin.get(`/analysis/jobs/${job}/result`)).status).toBe(404);
      expect((await t1.get(`/analysis/jobs/${job}/result`)).status).toBe(200);
    });
  });

  describe('검토·공개·조회', () => {
    it('검토 전 공개 불가 → REJECTED도 공개 불가 → REVIEWED 후 공개 → 환자 조회 가능, 검토 이력은 추가만', async () => {
      const id = await analyzedResult();
      expect((await p1.get(`/posture-results/${id}`)).status).toBe(404); // 미공개
      expect((await p1.get('/patients/me/posture-results')).body.data.some((r: { id: string }) => r.id === id)).toBe(false);
      const early = await t1.post(`/posture-results/${id}/publish`, {});
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('POSTURE_REVIEW_REQUIRED');
      await t1.post(`/posture-results/${id}/review`, { decision: 'REJECTED', note: '촬영 위치 확인 필요' });
      expect((await t1.post(`/posture-results/${id}/publish`, {})).status).toBe(409);
      const rev = await t1.post(`/posture-results/${id}/review`, { decision: 'REVIEWED', note: '재촬영 결과 확인' });
      expect(rev.body.data).toMatchObject({ reviewStatus: 'REVIEWED' });
      expect(rev.body.data.reviews.map((r: { decision: string }) => r.decision)).toEqual(['REJECTED', 'REVIEWED']);
      const pub = await t1.post(`/posture-results/${id}/publish`, {});
      expect(pub.status).toBe(200);
      expect(pub.body.data.publication).toBe('PUBLISHED');
      expect((await t1.post(`/posture-results/${id}/publish`, {})).status).toBe(200); // 멱등
      const mine = await p1.get(`/posture-results/${id}`);
      expect(mine.status).toBe(200);
      expect(mine.body.data.analysis.provenance).toMatchObject({ landmarkSource: 'CLIENT_MODEL', analysisSource: 'SERVER_GEOMETRY' });
      expect((await p1.get('/patients/me/posture-results')).body.data.some((r: { id: string }) => r.id === id)).toBe(true);
      // 원본 결과는 그대로(검토가 알고리즘 출력을 덮어쓰지 않음)
      const row = await t.prisma.analysisResult.findUniqueOrThrow({ where: { id } });
      expect(row.reviewStatus).toBe('NOT_REVIEWED');
      const review = await t.prisma.analysisResultReview.findFirstOrThrow({ where: { analysisResultId: id } });
      await expect(t.prisma.analysisResultReview.update({ where: { id: review.id }, data: { note: '변경' } })).rejects.toThrow(/REMOVE_IMMUTABLE_RECORD/);
      expect(await t.prisma.auditLog.count({ where: { resourceId: id, action: { in: ['POSTURE_RESULT_REVIEWED', 'POSTURE_RESULT_PUBLISHED'] } } })).toBe(3); // 검토 2 + 공개 1(재공개는 멱등)
    });

    it('접근 제한: 비담당 치료사·다른 환자 404, ADMIN 403', async () => {
      const id = await analyzedResult();
      expect((await t2.get(`/posture-results/${id}`)).status).toBe(404);
      expect((await t2.post(`/posture-results/${id}/review`, { decision: 'REVIEWED' })).status).toBe(404);
      expect((await t2.get(`/patients/${W.p1.patientId}/posture-results`)).status).toBe(404);
      expect((await p2.get(`/posture-results/${id}`)).status).toBe(404);
      expect((await admin.get(`/posture-results/${id}`)).status).toBe(403);
      expect((await admin.get(`/patients/${W.p1.patientId}/posture-results`)).status).toBe(403);
      expect((await t1.get(`/patients/${W.p1.patientId}/posture-results`)).body.data.some((r: { id: string }) => r.id === id)).toBe(true);
    });

    it.each(['AI_PROCESSING', 'LANDMARK_DATA_STORAGE'])('%s 동의 철회: 조회·비교·검토 404, 공개 403, 환자 목록 비움, 측정값 숨김 → 재동의하면 다시 보임', async (consent) => {
      const open = await analyzedResult();
      await t1.post(`/posture-results/${open}/review`, { decision: 'REVIEWED' });
      await t1.post(`/posture-results/${open}/publish`, {});
      const id = await analyzedResult();
      await t1.post(`/posture-results/${id}/review`, { decision: 'REVIEWED' });
      const { aiJobId } = await t.prisma.analysisResult.findUniqueOrThrow({ where: { id } });
      const listed = async () => (await t1.get(`/patients/${W.p1.patientId}/posture-results`)).body.data.find((r: { id: string }) => r.id === id);
      expect((await listed()).metrics.length).toBeGreaterThan(0);
      expect((await t1.get(`/analysis/jobs/${aiJobId}/result`)).status).toBe(200);
      await p1.post(`/patients/me/consents/${consent}/revoke`, {});
      try {
        for (const c of [t1, p1]) expect((await c.get(`/posture-results/${open}`)).status).toBe(404);
        expect((await t1.get(`/posture-results/compare?currentId=${id}&previousId=${open}`)).status).toBe(404);
        expect((await t1.post(`/posture-results/${id}/review`, { decision: 'REJECTED' })).status).toBe(404);
        expect((await t1.post(`/posture-results/${id}/publish`, {})).status).toBe(403); // 공개 시점 동의 재확인
        expect((await t1.post(`/posture-results/${open}/publish`, {})).status).toBe(404); // 이미 공개된 결과의 재요청도 내용을 주지 않는다
        expect((await t1.get(`/analysis/jobs/${aiJobId}/result`)).status).toBe(404);
        expect((await p1.get('/patients/me/posture-results')).body.data).toEqual([]);
        expect(await listed()).toMatchObject({ valuesHidden: true, metrics: [] }); // 치료사 목록: 기록이 있다는 것만
        expect(await t.prisma.analysisResultPublication.count({ where: { analysisResultId: id } })).toBe(0);
      } finally {
        await grantAll(p1, [consent]);
      }
      expect((await p1.get(`/posture-results/${open}`)).status).toBe(200);
      expect((await listed()).metrics.length).toBeGreaterThan(0);
    });

    it('이미 공개된 결과에 비담당 치료사가 공개를 다시 요청해도 404', async () => {
      const id = await analyzedResult();
      await t1.post(`/posture-results/${id}/review`, { decision: 'REVIEWED' });
      await t1.post(`/posture-results/${id}/publish`, {});
      expect((await t2.post(`/posture-results/${id}/publish`, {})).status).toBe(404);
    });

    it('비교: 같은 조건의 직전 결과와 비교(delta = current − previous), 의료적 해석 없음', async () => {
      const a = await analyzedResult();
      const b = await analyzedResult();
      const r = await t1.get(`/posture-results/compare?currentId=${b}&previousId=${a}`);
      expect(r.status).toBe(200);
      expect(r.body.data.reasons).toContain('CAMERA_POSITION_UNVERIFIED');
      const m = r.body.data.metrics.find((x: { code: string }) => x.code === 'SHOULDER_TILT_DEG');
      expect(m.delta).toBeCloseTo(m.currentValue - m.previousValue, 12);
      expect(r.body.data.note).toMatch(/치료 효과/);
      const auto = await t1.get(`/posture-results/compare?currentId=${b}`);
      expect(auto.body.data.previousId).toBe(a);
    });
  });

  describe('비교 규칙(순수 함수)', () => {
    const base = FIXTURE;
    it('촬영 방향이 다르면 NOT_COMPARABLE, delta 없음', () => {
      const side = { ...base, captureView: 'RIGHT_SIDE' as const };
      const r = comparePosture(base, side, 'a', 'b', 'REVIEWED', 'REVIEWED');
      expect(r.status).toBe('NOT_COMPARABLE');
      expect(r.reasons).toContain('DIFFERENT_CAPTURE_VIEW');
      expect(r.metrics.every((m) => m.delta === null)).toBe(true);
    });
    it('알고리즘 주 버전이 다르면 NOT_COMPARABLE, 세부 버전·모델 변형이 다르면 COMPARISON_LIMITED', () => {
      expect(comparePosture(base, { ...base, algorithmVersion: '2.0.0' }, 'a', 'b', 'REVIEWED', 'REVIEWED').reasons).toContain('INCOMPATIBLE_ALGORITHM_VERSION');
      const r = comparePosture(base, { ...base, algorithmVersion: '1.1.0', provenance: { ...base.provenance, poseModelVariant: 'LITE' } }, 'a', 'b', 'REVIEWED', 'REVIEWED');
      expect(r.status).toBe('COMPARISON_LIMITED');
      expect(r.reasons).toEqual(expect.arrayContaining(['DIFFERENT_ALGORITHM_VERSION', 'DIFFERENT_POSE_MODEL']));
    });
    it('측정 불가 값이 있으면 그 Metric은 NOT_COMPARABLE', () => {
      const cur = { ...base, metrics: base.metrics.map((m, i) => (i === 0 ? { ...m, value: null, qualityStatus: 'UNAVAILABLE' as const } : m)) };
      const r = comparePosture(base, cur, 'a', 'b', 'REVIEWED', 'REVIEWED');
      expect(r.metrics[0]).toMatchObject({ status: 'NOT_COMPARABLE', delta: null, reasons: ['VALUE_UNAVAILABLE'] });
    });
  });

  it('고유 ID 형식 확인용(임의 UUID는 404)', async () => {
    expect((await t1.get(`/posture-results/${randomUUID()}`)).status).toBe(404);
  });
});
