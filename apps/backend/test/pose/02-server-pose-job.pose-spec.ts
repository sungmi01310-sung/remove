import { randomUUID } from 'node:crypto';
import { POSE_MODEL_FILE_VERSION, POSE_MODEL_NAME, POSE_MODEL_SHA256, type AnalysisExecuteRequest, type AnalysisExecuteResponse } from '@remove/shared-types';
import { TEST_INTERNAL_TOKEN, idem, okResponse, processorWith, publisherWith, recordingQueue, stubAi } from '../pipeline/helpers.js';
import { as, createPoseApp, poseWorld, setTestEnv, type MemoryStorage, type TestApp } from './helpers.js';

setTestEnv({ AI_POSE_ENGINE_ENABLED: 'true', AI_INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN, AI_JOB_MAX_ATTEMPTS: '1' });

/**
 * STEP 08 서버 Pose 진단 작업(POSE_ESTIMATION) — API·Worker 처리기·DB 저장(실제 PostgreSQL).
 * AI 서버 호출은 스텁(테스트 더블)이며 아래 좌표는 형식 검증용 값이다(모델 출력 아님).
 * 실제 FastAPI + MediaPipe 실행은 CI의 Python 실제 모델 테스트·pipeline-spec에서 검증한다.
 */
describe('서버 Pose 진단 작업 (POSE_ESTIMATION)', () => {
  let t: TestApp & { storage: MemoryStorage };
  let W: Awaited<ReturnType<typeof poseWorld>>;

  beforeAll(async () => {
    t = await createPoseApp();
    W = await poseWorld(t);
  });
  afterAll(() => t.close());

  async function diagnosticFile(ownerUserId: string, mimeType = 'image/jpeg') {
    const id = randomUUID();
    return t.prisma.mediaAsset.create({
      data: {
        id,
        organizationId: W.o.id,
        ownerUserId,
        mediaType: mimeType.startsWith('image/') ? 'IMAGE' : 'DOCUMENT',
        bucket: 'remove-private',
        storageKey: `organizations/${W.o.id}/files/${id}`,
        mimeType,
        sizeBytes: 44100n,
        checksum: 'c8a830ed683c0276d713dd5aeda28f415f10cd6291972084a40d0d8b934ed62b',
        purpose: 'DIAGNOSTIC_TEST',
        status: 'READY',
        verifiedAt: new Date(),
      },
    });
  }

  const tuples = Array.from({ length: 33 }, (_, i) => [0.4 + i * 0.001, 0.5, -0.1, 0.99, 0.98] as [number, number, number, number, number]);
  const poseResponse = (req: AnalysisExecuteRequest, over: Partial<NonNullable<AnalysisExecuteResponse['pose']>> = {}): AnalysisExecuteResponse =>
    okResponse(req, {
      source: 'SYNTHETIC_TEST',
      engine: { name: 'mediapipe-pose-landmarker-image', version: '1.0.0', kind: 'AI_MODEL', modelName: POSE_MODEL_NAME, modelVersion: 'full/float16/1', device: 'cpu' },
      metrics: [{ code: 'POSE_LANDMARK_COUNT', value: 33, unit: 'count' }],
      qualityFlags: ['AUTHORIZED_TEST_INPUT', 'NOT_A_CLINICAL_RESULT'],
      pose: {
        inferenceSource: 'SERVER_MODEL',
        modelName: POSE_MODEL_NAME,
        modelVariant: 'FULL',
        modelFileVersion: POSE_MODEL_FILE_VERSION,
        modelChecksum: POSE_MODEL_SHA256.FULL,
        sdkVersion: '1.5.0',
        frameWidth: 1000,
        frameHeight: 667,
        detectedPoseCount: 1,
        normalized: tuples,
        world: tuples,
        qualityFlags: [],
        inferenceDurationMs: 41.7,
        ...over,
      },
    });

  async function queued(email: string, fileId: string) {
    const c = await as(t, email);
    const r = await c.post('/dev/ai/pose-estimation', { inputFileId: fileId }, { headers: { 'Idempotency-Key': idem() } });
    expect(r.status).toBe(202);
    await publisherWith(t.prisma).publishBatch(recordingQueue().queue);
    return { c, id: r.body.data.job.id as string };
  }

  it('작업 생성 → Worker가 입력 파일 참조만 전달 → 서버 좌표를 server_pose_results에 저장, 전용 조회 API로 반환', async () => {
    const file = await diagnosticFile(W.t1.user.id);
    const { c, id } = await queued(W.t1.email, file.id);
    let seen: AnalysisExecuteRequest | undefined;
    const outcome = await processorWith(t.prisma, stubAi(async (req) => ((seen = req), poseResponse(req)))).process({ aiJobId: id, organizationId: W.o.id, requestId: null, schemaVersion: '1.0' });
    expect(outcome).toBe('succeeded');
    expect(seen!.analysisType).toBe('POSE_ESTIMATION');
    expect(seen!.inputFile).toMatchObject({ key: file.storageKey, mimeType: 'image/jpeg' });
    expect(seen!.input).toBeUndefined();
    const saved = await t.prisma.serverPoseResult.findFirstOrThrow({ where: { aiJobId: id } });
    expect(saved).toMatchObject({ modelVariant: 'FULL', modelChecksum: POSE_MODEL_SHA256.FULL, detectedPoseCount: 1, frameWidth: 1000, inferenceDurationMs: 42 });
    expect(await t.prisma.analysisResult.count({ where: { aiJobId: id } })).toBe(0); // 환자 분석 결과와 분리
    const res = await c.get(`/dev/ai/pose-estimation/${id}/result`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ source: 'SERVER_MODEL', modelVariant: 'FULL', detectedPoseCount: 1 });
    expect(res.body.data.normalized).toHaveLength(33);
    expect((await c.get(`/analysis/jobs/${id}/result`)).status).toBe(404); // 일반 결과 API로는 제공하지 않음
  });

  it('미검출 결과는 좌표 null로 저장된다', async () => {
    const file = await diagnosticFile(W.t1.user.id);
    const { id } = await queued(W.t1.email, file.id);
    await processorWith(t.prisma, stubAi(async (req) => poseResponse(req, { detectedPoseCount: 0, normalized: null, world: null, qualityFlags: ['NO_POSE'] }))).process({ aiJobId: id, organizationId: W.o.id, requestId: null, schemaVersion: '1.0' });
    const saved = await t.prisma.serverPoseResult.findFirstOrThrow({ where: { aiJobId: id } });
    expect(saved.normalizedLandmarks).toBeNull();
    expect(saved.qualityFlags).toEqual(['NO_POSE']);
  });

  it('계약 위반 응답(알 수 없는 모델 체크섬)은 저장하지 않고 실패 처리한다', async () => {
    const file = await diagnosticFile(W.t1.user.id);
    const { id } = await queued(W.t1.email, file.id);
    await processorWith(t.prisma, stubAi(async (req) => poseResponse(req, { modelChecksum: 'b'.repeat(64) })))
      .process({ aiJobId: id, organizationId: W.o.id, requestId: null, schemaVersion: '1.0' })
      .catch(() => undefined);
    expect(await t.prisma.serverPoseResult.count({ where: { aiJobId: id } })).toBe(0);
    expect((await t.prisma.aIJob.findUniqueOrThrow({ where: { id } })).status).toBe('FAILED');
  });

  it('환자 역할·이미지가 아닌 파일·다른 사용자의 파일은 거부', async () => {
    const p = await as(t, W.p1.email);
    expect((await p.post('/dev/ai/pose-estimation', { inputFileId: randomUUID() })).status).toBe(403);
    const t1 = await as(t, W.t1.email);
    const text = await diagnosticFile(W.t1.user.id, 'text/plain');
    expect((await t1.post('/dev/ai/pose-estimation', { inputFileId: text.id })).status).toBe(422);
    const others = await diagnosticFile(W.t2.user.id);
    expect((await t1.post('/dev/ai/pose-estimation', { inputFileId: others.id })).status).toBe(404);
  });
});
