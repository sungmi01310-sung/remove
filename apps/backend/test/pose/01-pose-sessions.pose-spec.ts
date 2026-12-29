import { gunzipSync } from 'node:zlib';
import { maintenanceWith } from '../pipeline/helpers.js';
import { as, batch, Client, CONSENTS, createBody, createPoseApp, grantAll, model, poseWorld, setTestEnv, type MemoryStorage, type TestApp } from './helpers.js';

setTestEnv({ POSE_MAX_ACTIVE_SESSIONS_PER_USER: '2' });

/**
 * STEP 08 좌표 기록 API — 실제 PostgreSQL + 전체 Nest 앱. 저장소는 메모리 테스트 더블.
 * 좌표는 테스트가 만든 합성 배치이며 MediaPipe 모델 출력이 아니다(모델 통합 검증과 구분).
 */
describe('Pose 좌표 기록 세션 API', () => {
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
  });
  afterAll(() => t.close());

  const start = async (c: Client, over: Record<string, unknown> = {}) => {
    const r = await c.post('/pose-sessions', createBody(over));
    if (r.status !== 201) throw new Error(`start failed ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data as { id: string; status: string; inferenceSource: string };
  };
  const cancelAll = async () => {
    await t.prisma.motionSession.updateMany({ where: { sessionKind: 'POSE_CAPTURE', status: { in: ['CREATED', 'IN_PROGRESS'] } }, data: { status: 'CANCELLED', expiresAt: null } });
  };

  describe('세션 생성 — 동의·모델·권한', () => {
    it('동의 3종(카메라·AI 처리·좌표 저장)이 모두 있어야 시작할 수 있다', async () => {
      const none = await p1.post('/pose-sessions', createBody());
      expect(none.status).toBe(403);
      expect(none.body.error.code).toBe('CONSENT_REQUIRED');
      await grantAll(p1, ['CAMERA', 'AI_PROCESSING']);
      const partial = await p1.post('/pose-sessions', createBody());
      expect(partial.status).toBe(403);
      expect(partial.body.error.details[0].reason).toBe('LANDMARK_DATA_STORAGE');
      await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
      const s = await start(p1);
      expect(s.status).toBe('RECORDING');
      expect(s.inferenceSource).toBe('CLIENT_MODEL');
      expect(await t.prisma.auditLog.count({ where: { action: 'POSE_SESSION_STARTED', resourceId: s.id } })).toBe(1);
      await cancelAll();
    });

    it('클라이언트는 출처(SERVER_MODEL)·환자 외 필드를 지정할 수 없다(400)', async () => {
      const r = await p1.post('/pose-sessions', { ...createBody(), inferenceSource: 'SERVER_MODEL' });
      expect(r.status).toBe(400);
    });

    it('서버가 모르는 모델 체크섬·버전은 거부한다(422 POSE_MODEL_UNVERIFIED)', async () => {
      const bad = await p1.post('/pose-sessions', createBody({ model: model({ checksum: 'a'.repeat(64) }) }));
      expect(bad.status).toBe(422);
      expect(bad.body.error.code).toBe('POSE_MODEL_UNVERIFIED');
      const mismatch = await p1.post('/pose-sessions', createBody({ model: model({ variant: 'FULL' }) })); // LITE 체크섬 + FULL 표기
      expect(mismatch.status).toBe(422);
      const sdk = await p1.post('/pose-sessions', createBody({ model: model({ sdkVersion: '0.0.1' }) }));
      expect(sdk.status).toBe(422);
    });

    it('같은 clientRequestId 재전송은 같은 세션을 반환한다', async () => {
      const body = createBody();
      const a = await p1.post('/pose-sessions', body);
      const b = await p1.post('/pose-sessions', body);
      expect(a.status).toBe(201);
      expect(b.body.data.id).toBe(a.body.data.id);
      await cancelAll();
    });

    it('사용자별 동시 진행 세션 수를 제한한다(409 POSE_SESSION_LIMIT)', async () => {
      await start(p1);
      await start(p1);
      const third = await p1.post('/pose-sessions', createBody());
      expect(third.status).toBe(409);
      expect(third.body.error.code).toBe('POSE_SESSION_LIMIT');
      await cancelAll();
    });

    it('ADMIN은 기록을 만들거나 볼 수 없다(403)', async () => {
      expect((await admin.post('/pose-sessions', createBody({ patientId: W.p1.patientId }))).status).toBe(403);
      expect((await admin.get(`/patients/${W.p1.patientId}/pose-sessions`)).status).toBe(403);
    });

    it('담당 치료사만 환자 기록을 시작할 수 있다(비담당 404, patientId 필수)', async () => {
      const s = await start(t1, { patientId: W.p1.patientId });
      expect(s.status).toBe('RECORDING');
      expect((await t2.post('/pose-sessions', createBody({ patientId: W.p1.patientId }))).status).toBe(404);
      expect((await t1.post('/pose-sessions', createBody())).status).toBe(400);
      expect((await t1.post('/pose-sessions', createBody({ patientId: W.pb.patientId }))).status).toBe(404); // 다른 기관
      await cancelAll();
    });

    it('환자는 다른 환자 ID로 기록을 만들 수 없다', async () => {
      expect((await p1.post('/pose-sessions', createBody({ patientId: W.p2.patientId }))).status).toBe(404);
    });
  });

  describe('좌표 배치 — 검증·멱등·순서', () => {
    let sid: string;
    beforeEach(async () => {
      await cancelAll();
      sid = (await start(p1)).id;
    });

    it('배치를 gzip JSON으로 저장하고 DB에는 메타데이터만 둔다', async () => {
      const b = batch(1, 30, { noPoseAt: [3, 4] }); // 기본 JSON 한도(100kb)를 넘는 크기
      expect(Buffer.byteLength(JSON.stringify(b))).toBeGreaterThan(100 * 1024);
      const r = await p1.post(`/pose-sessions/${sid}/landmark-batches`, b);
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ sequenceNumber: 1, frameCount: 30, replayed: false, storedFrameCount: 30 });
      const art = await t.prisma.motionSeriesArtifact.findFirstOrThrow({ where: { motionSessionId: sid } });
      expect(art).toMatchObject({ format: 'JSON_GZ', sequenceNumber: 1, inferenceSource: 'CLIENT_MODEL', frameCount: 30, coordinateSystem: 'NORMALIZED_AND_WORLD' });
      expect(art.byteSize!).toBeLessThan(art.rawByteSize!);
      expect(art.storageKey).toMatch(new RegExp(`^organizations/${W.o.id}/motion-sessions/${sid}/chunks/000001-`));
      const stored = JSON.parse(gunzipSync(t.storage.objects.get(art.storageKey)!).toString());
      expect(stored.frames).toHaveLength(30);
      expect(stored.frames[3].normalized).toBeNull();
      const s = await t.prisma.motionSession.findUniqueOrThrow({ where: { id: sid } });
      expect(s.storedFrameCount).toBe(30);
      expect(s.qualitySummary).toMatchObject({ detectedFrameCount: 28, flags: { NO_POSE: 2 } });
    });

    it('프레임 1개 배치(느린 추론)·긴 간격 배치도 저장(샘플링 주기 > 0 — DB CHECK)', async () => {
      const one = batch(1, 1);
      const r = await p1.post(`/pose-sessions/${sid}/landmark-batches`, one);
      expect(r.status).toBe(200);
      const two = batch(2, 2, { startIndex: 1 });
      two.frames[1]!.relativeTimeMs = 590_000; // 590초 간격(세션 최대 600초 이내) → 0.00으로 반올림되지 않게
      two.lastTimestampMs = 590_000;
      expect((await p1.post(`/pose-sessions/${sid}/landmark-batches`, two)).status).toBe(200);
      const arts = await t.prisma.motionSeriesArtifact.findMany({ where: { motionSessionId: sid }, orderBy: { sequenceNumber: 'asc' } });
      expect(arts[0]!.sampleRate).toBe(10); // 설정된 기록 FPS(명목값)
      expect(arts[1]!.sampleRate).toBeGreaterThan(0);
    });

    it('같은 batchId·같은 내용 재전송은 replayed(중복 저장 없음), 다른 내용은 409', async () => {
      const b = batch(1);
      await p1.post(`/pose-sessions/${sid}/landmark-batches`, b);
      const again = await p1.post(`/pose-sessions/${sid}/landmark-batches`, b);
      expect(again.status).toBe(200);
      expect(again.body.data.replayed).toBe(true);
      expect(await t.prisma.motionSeriesArtifact.count({ where: { motionSessionId: sid } })).toBe(1);
      const changed = structuredClone(b);
      changed.frames[0]!.inferenceDurationMs = 11;
      const conflict = await p1.post(`/pose-sessions/${sid}/landmark-batches`, changed);
      expect(conflict.status).toBe(409);
      expect(conflict.body.error.code).toBe('POSE_BATCH_CONFLICT');
      const otherIdSameSeq = await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1));
      expect(otherIdSameSeq.status).toBe(409);
    });

    it('배치 번호가 건너뛰면 409 POSE_BATCH_OUT_OF_ORDER', async () => {
      const r = await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(2));
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('POSE_BATCH_OUT_OF_ORDER');
      expect(r.body.error.details[0].reason).toBe('expected_1');
    });

    it.each([
      ['관절 32개', (b: ReturnType<typeof batch>) => b.frames[0]!.normalized!.pop()],
      ['정의되지 않은 필드', (b: ReturnType<typeof batch>) => Object.assign(b, { score: 99 })],
      ['프레임 정의 외 필드', (b: ReturnType<typeof batch>) => Object.assign(b.frames[0]!, { accuracy: 0.9 })],
      ['미검출인데 좌표 존재', (b: ReturnType<typeof batch>) => Object.assign(b.frames[1]!, { detectedPoseCount: 0, qualityFlags: ['NO_POSE'] })],
      ['시간 역행', (b: ReturnType<typeof batch>) => (b.frames[2]!.relativeTimeMs = 0)],
      ['visibility 범위 밖', (b: ReturnType<typeof batch>) => (b.frames[0]!.normalized![0]![3] = 1.5)],
      ['문자열 좌표', (b: ReturnType<typeof batch>) => ((b.frames[0]!.normalized![0] as unknown[])[0] = '0.5')],
      ['알 수 없는 품질 플래그', (b: ReturnType<typeof batch>) => (b.frames[0]!.qualityFlags = ['GOOD_POSTURE' as never])],
      ['frameCount 불일치', (b: ReturnType<typeof batch>) => (b.frameCount = 3)],
      ['다중 인물', (b: ReturnType<typeof batch>) => (b.frames[0]!.detectedPoseCount = 2)],
    ])('잘못된 배치 거부(400): %s', async (_name, mutate) => {
      const b = batch(1);
      mutate(b);
      const r = await p1.post(`/pose-sessions/${sid}/landmark-batches`, b);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('POSE_BATCH_INVALID');
      expect(await t.prisma.motionSeriesArtifact.count({ where: { motionSessionId: sid } })).toBe(0);
    });

    it('배치당 최대 프레임 수를 넘으면 400', async () => {
      const r = await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1, 61));
      expect(r.status).toBe(400);
    });

    it('세션을 만든 사용자만 배치를 보낼 수 있다(다른 환자·담당 치료사도 404)', async () => {
      expect((await p2.post(`/pose-sessions/${sid}/landmark-batches`, batch(1))).status).toBe(404);
      expect((await t1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1))).status).toBe(404);
      expect((await admin.post(`/pose-sessions/${sid}/landmark-batches`, batch(1))).status).toBe(403);
    });

    it('저장소 실패 시 503, DB 메타데이터를 남기지 않는다', async () => {
      t.storage.failPut = true;
      try {
        const r = await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1));
        expect(r.status).toBe(503);
        expect(r.body.error.code).toBe('STORAGE_UNAVAILABLE');
      } finally {
        t.storage.failPut = false;
      }
      expect(await t.prisma.motionSeriesArtifact.count({ where: { motionSessionId: sid } })).toBe(0);
      expect((await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1))).status).toBe(200); // 재시도 가능
    });

    it('CSRF 토큰 없는 배치 전송은 거부한다', async () => {
      const r = await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1), { csrf: null });
      expect(r.status).toBe(403);
    });
  });

  describe('완료·취소·만료·동의 철회', () => {
    beforeEach(cancelAll);

    it('마지막 배치 번호가 서버와 다르면 완료할 수 없고, 완료 후 배치는 거부된다', async () => {
      const sid = (await start(p1)).id;
      await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1));
      await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(2));
      const stats = { inferenceFrameCount: 600, detectedFrameCount: 590, droppedFrameCount: 12, recordedFrameCount: 20, averageInferenceFps: 24.5, averageInferenceDurationMs: 9.1, p95InferenceDurationMs: 12.2, averageRenderFps: 24.5, segmentCount: 1 };
      const early = await p1.post(`/pose-sessions/${sid}/complete`, { lastSequenceNumber: 3, clientStats: stats });
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('POSE_BATCHES_INCOMPLETE');
      const done = await p1.post(`/pose-sessions/${sid}/complete`, { lastSequenceNumber: 2, clientStats: stats });
      expect(done.status).toBe(200);
      expect(done.body.data).toMatchObject({ status: 'COMPLETED', storedBatchCount: 2, storedFrameCount: 20, clientStats: { provenance: 'CLIENT_REPORTED', averageInferenceFps: 24.5 } });
      const again = await p1.post(`/pose-sessions/${sid}/complete`, { lastSequenceNumber: 2, clientStats: stats });
      expect(again.status).toBe(200); // 멱등
      const late = await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(3));
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe('POSE_SESSION_NOT_ACTIVE');
      expect(await t.prisma.auditLog.count({ where: { action: 'POSE_SESSION_COMPLETED', resourceId: sid } })).toBe(1);
    });

    it('배치 없이 완료할 수 없다', async () => {
      const sid = (await start(p1)).id;
      const r = await p1.post(`/pose-sessions/${sid}/complete`, { lastSequenceNumber: 0, clientStats: { inferenceFrameCount: 0, detectedFrameCount: 0, droppedFrameCount: 0, recordedFrameCount: 0, averageInferenceFps: 0, averageInferenceDurationMs: 0, p95InferenceDurationMs: 0, averageRenderFps: 0, segmentCount: 0 } });
      expect(r.status).toBe(409);
    });

    it('취소하면 저장된 좌표 Chunk를 삭제한다', async () => {
      const sid = (await start(p1)).id;
      await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1));
      const key = (await t.prisma.motionSeriesArtifact.findFirstOrThrow({ where: { motionSessionId: sid } })).storageKey;
      expect(t.storage.objects.has(key)).toBe(true);
      const r = await p1.post(`/pose-sessions/${sid}/cancel`, { reason: 'USER_CANCELLED' });
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ status: 'CANCELLED', failureReason: 'USER_CANCELLED' });
      expect(t.storage.objects.has(key)).toBe(false);
      expect((await t.prisma.motionSeriesArtifact.findFirstOrThrow({ where: { motionSessionId: sid } })).deletedAt).not.toBeNull();
      expect((await p1.get(`/pose-sessions/${sid}/chunks/1`)).status).toBe(404);
    });

    it('좌표 저장 동의를 철회하면 진행 중 기록이 중단되고 이후 배치는 거부된다', async () => {
      const sid = (await start(p1)).id;
      await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1));
      await p1.post('/patients/me/consents/LANDMARK_DATA_STORAGE/revoke', {});
      const s = await t.prisma.motionSession.findUniqueOrThrow({ where: { id: sid } });
      expect(s.status).toBe('CANCELLED');
      expect(s.failureReason).toBe('CONSENT_REVOKED');
      expect((await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(2))).status).toBe(409);
      expect((await p1.post('/pose-sessions', createBody())).status).toBe(403);
      await grantAll(p1, ['LANDMARK_DATA_STORAGE']);
    });

    it('임대가 지난 세션은 배치를 거부하고 정리 작업이 FAILED(EXPIRED)로 종료한다', async () => {
      const sid = (await start(p1)).id;
      await t.prisma.motionSession.update({ where: { id: sid }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const r = await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1));
      expect(r.status).toBe(409);
      expect(r.body.error.details[0].reason).toBe('EXPIRED');
      const res = await maintenanceWith(t.prisma).expirePoseSessions();
      expect(res.expired).toBeGreaterThanOrEqual(1);
      expect((await t.prisma.motionSession.findUniqueOrThrow({ where: { id: sid } })).status).toBe('FAILED');
    });

    it('DB 트리거: 종료된 세션에는 Chunk 행을 추가할 수 없다(서비스 우회 방어)', async () => {
      const sid = (await start(p1)).id;
      await p1.post(`/pose-sessions/${sid}/cancel`, {});
      await expect(
        t.prisma.motionSeriesArtifact.create({
          data: { organizationId: W.o.id, motionSessionId: sid, storageKey: `organizations/${W.o.id}/motion-sessions/${sid}/chunks/x`, format: 'JSON_GZ', schemaVersion: '1.0', coordinateSystem: 'NORMALIZED_AND_WORLD', sampleRate: 10, frameCount: 1, sequenceNumber: 1, batchId: crypto.randomUUID(), payloadHash: 'a'.repeat(64), segmentIndex: 0, firstTimestampMs: 0, lastTimestampMs: 0, byteSize: 1, rawByteSize: 1, inferenceSource: 'CLIENT_MODEL' },
        }),
      ).rejects.toThrow(/REMOVE_POSE_SESSION_CLOSED/);
    });
  });

  describe('조회 권한', () => {
    let sid: string;
    beforeAll(async () => {
      await cancelAll();
      sid = (await start(p1)).id;
      await p1.post(`/pose-sessions/${sid}/landmark-batches`, batch(1));
    });

    it('환자 본인·담당 치료사는 Chunk 원본을 볼 수 있고 열람은 감사 로그에 남는다', async () => {
      const mine = await p1.get(`/pose-sessions/${sid}/chunks/1`);
      expect(mine.status).toBe(200);
      expect(mine.body.data.frames).toHaveLength(10);
      const th = await t1.get(`/pose-sessions/${sid}/chunks/1`);
      expect(th.status).toBe(200);
      expect(await t.prisma.auditLog.count({ where: { action: 'POSE_DATA_VIEWED', resourceId: sid } })).toBe(2);
    });

    it('비담당 치료사·다른 환자는 404, ADMIN은 403', async () => {
      expect((await t2.get(`/pose-sessions/${sid}`)).status).toBe(404);
      expect((await t2.get(`/pose-sessions/${sid}/chunks/1`)).status).toBe(404);
      expect((await p2.get(`/pose-sessions/${sid}`)).status).toBe(404);
      expect((await admin.get(`/pose-sessions/${sid}`)).status).toBe(403);
      expect((await admin.get(`/pose-sessions/${sid}/chunks/1`)).status).toBe(403);
      expect((await t2.get(`/patients/${W.p1.patientId}/pose-sessions`)).status).toBe(404);
    });

    it('목록: 환자 본인(me)·담당 치료사', async () => {
      const mine = await p1.get('/patients/me/pose-sessions');
      expect(mine.status).toBe(200);
      expect(mine.body.data.some((s: { id: string }) => s.id === sid)).toBe(true);
      const th = await t1.get(`/patients/${W.p1.patientId}/pose-sessions`);
      expect(th.body.data.some((s: { id: string }) => s.id === sid)).toBe(true);
    });

    it('비활성화된 치료사 Membership은 즉시 접근이 차단된다', async () => {
      const t1b = await as(t, W.t1.email);
      await t.prisma.membership.update({ where: { id: W.t1.membershipId }, data: { status: 'INACTIVE' } });
      try {
        const r = await t1b.get(`/pose-sessions/${sid}`);
        expect([401, 403]).toContain(r.status);
        expect(r.body.data).toBeUndefined();
        expect((await t1b.post('/pose-sessions', createBody({ patientId: W.p1.patientId }))).status).toBeGreaterThanOrEqual(401);
      } finally {
        await t.prisma.membership.update({ where: { id: W.t1.membershipId }, data: { status: 'ACTIVE' } });
      }
    });

    it('동의 목록 상수는 생성 API 요구 사항과 같다', () => {
      expect([...CONSENTS]).toEqual(['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE']);
    });
  });
});
