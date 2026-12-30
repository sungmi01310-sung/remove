import { LIVE_SERVER_EVENTS } from '@remove/shared-types';
import { frameBatches, repsAngle } from './synthetic-motion.js';
import {
  acquire,
  as,
  batchPayload,
  connect,
  createPoseApp,
  emit,
  evt,
  grantAll,
  LIVE_CONSENTS,
  liveSession,
  listen,
  setTestEnv,
  setupLiveWorld,
  stream,
  subscribe,
  ticket,
  waitFor,
  type TestApp,
} from './helpers.js';

const REDIS = process.env.REDIS_TEST_URL;
if (REDIS) setTestEnv({ POSE_MAX_ACTIVE_SESSIONS_PER_USER: '10', LIVE_STORE: 'redis', REDIS_URL: REDIS });

/**
 * 다중 인스턴스(같은 프로세스 안의 Nest 앱 2개 = 서버 2대, 서로 다른 포트) + 실제 Redis.
 * - 공유 Ticket 저장소(A에서 발급 → B에서 사용, 재사용 거부)
 * - @socket.io/redis-adapter: A의 Writer 결과를 B에 연결된 치료사가 받는다
 * - Writer Lease·Fencing: B에서 takeover → A의 이전 세대 런타임 폐기
 * - 회수 신호(Redis Pub/Sub): A에서 동의 철회 → B에 연결된 Socket 회수
 * 이 개발 PC에는 Redis가 없어 REDIS_TEST_URL이 있을 때(CI)만 실행한다.
 */
(REDIS ? describe : describe.skip)('실시간 분석 다중 인스턴스(Redis)', () => {
  let A: TestApp;
  let B: TestApp;
  let baseA: string;
  let baseB: string;
  let w: Awaited<ReturnType<typeof setupLiveWorld>>;

  beforeAll(async () => {
    A = await createPoseApp();
    B = await createPoseApp();
    baseA = await listen(A);
    baseB = await listen(B);
    w = await setupLiveWorld(A);
  });
  afterAll(async () => {
    await A.close();
    await B.close();
  });

  async function patient(extra: string[] = ['LIVE_THERAPIST_MONITORING']) {
    const m = await w.W.f.member(w.W.o.id, 'PATIENT');
    await w.W.f.assign(w.W.o.id, w.W.t1.therapistId!, m.patientId!);
    const c = await as(A, m.email);
    await grantAll(c, [...LIVE_CONSENTS, ...extra]);
    return { c, m };
  }

  it('M1 A에서 발급한 Ticket을 B에서 사용 — 다시 A에서 사용하면 거부(공유 1회 사용)', async () => {
    const tk = await ticket(w.p1);
    const b = await connect(baseB, { ticket: tk });
    await expect(connect(baseA, { ticket: tk })).rejects.toThrow('SOCKET_TICKET_EXPIRED');
    b.socket.close();
  });

  it('M2 A의 Writer → B의 치료사가 Metric·반복 이벤트를 받는다(Redis Adapter, 좌표 미포함)', async () => {
    const { c } = await patient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const writer = await connect(baseA, { ticket: await ticket(c) });
    const mon = await connect(baseB, { ticket: await ticket(w.t1) });
    expect((await subscribe(mon.socket, liveSessionId)).data!.role).toBe('MONITOR');
    await subscribe(writer.socket, liveSessionId);
    await acquire(writer.socket, liveSessionId);
    await stream(writer.socket, liveSessionId, 1, 1, frameBatches(repsAngle(2), 5500, 10, 5));
    expect(await waitFor(() => mon.events.filter((e) => e.event === LIVE_SERVER_EVENTS.repetition).length >= 2, 8000)).toBe(true);
    expect(mon.events.some((e) => e.event === LIVE_SERVER_EVENTS.metrics)).toBe(true);
    expect(JSON.stringify(mon.events)).not.toContain('landmarks');
    // B에서 요청한 Snapshot은 Redis에 저장된 A의 상태
    const snap = await emit<{ provisionalRepetitionCount: number }>(mon.socket, 'live:request-snapshot', { schemaVersion: '1.0', eventId: evt(), liveSessionId });
    expect(snap.data!.provisionalRepetitionCount).toBe(2);
    writer.socket.close();
    mon.socket.close();
  });

  it('M3 B에서 takeover → 새 세대, A의 이전 Writer는 Fencing(다음 Batch 거부)', async () => {
    const { c } = await patient([]);
    const { liveSessionId } = await liveSession(c, w.templateId);
    const a = await connect(baseA, { ticket: await ticket(c) });
    await subscribe(a.socket, liveSessionId);
    expect((await acquire(a.socket, liveSessionId)).data!.sessionGeneration).toBe(1);
    const b = await connect(baseB, { ticket: await ticket(c) });
    await subscribe(b.socket, liveSessionId);
    expect((await acquire(b.socket, liveSessionId)).errorCode).toBe('WRITER_LEASE_HELD');
    expect((await acquire(b.socket, liveSessionId, true)).data!.sessionGeneration).toBe(2);
    const [x] = frameBatches(() => 15, 400, 10, 5);
    await waitFor(async () => {
      const r = await emit(a.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 1, x!));
      return r.status === 'REJECTED';
    }, 5000, 100);
    const r = await emit(a.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 50, x!));
    expect(r.status).toBe('REJECTED');
    expect((await emit(b.socket, 'live:frame-batch', batchPayload(liveSessionId, 2, 1, 1, x!))).status).toBe('ACCEPTED');
    a.socket.close();
    b.socket.close();
  });

  it('M4 A에서 동의 철회 → B에 연결된 Writer·치료사 Socket 회수(Redis Pub/Sub)', async () => {
    const { c } = await patient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const writer = await connect(baseB, { ticket: await ticket(c) });
    await subscribe(writer.socket, liveSessionId);
    await acquire(writer.socket, liveSessionId);
    const mon = await connect(baseB, { ticket: await ticket(w.t1) });
    await subscribe(mon.socket, liveSessionId);
    expect((await c.post('/patients/me/consents/LIVE_THERAPIST_MONITORING/revoke')).status).toBeLessThan(300);
    expect(await waitFor(() => !mon.socket.connected, 5000)).toBe(true);
    expect(writer.socket.connected).toBe(true);
    expect((await c.post('/patients/me/consents/LIVE_REMOTE_ANALYSIS/revoke')).status).toBeLessThan(300);
    expect(await waitFor(() => !writer.socket.connected, 5000)).toBe(true);
    const row = await A.prisma.liveAnalysisSession.findUniqueOrThrow({ where: { id: liveSessionId } });
    expect(row.status).toBe('CONSENT_REVOKED');
  });

  it('M5 A에서 로그아웃 → B에 연결된 그 세션의 Socket 회수', async () => {
    const { c } = await patient([]);
    const s = await connect(baseB, { ticket: await ticket(c) });
    await c.post('/auth/logout');
    expect(await waitFor(() => !s.socket.connected, 5000)).toBe(true);
  });

  it('M6 A에서 종료 → B의 구독자에게 session-ended, B의 Writer 런타임 정리', async () => {
    const { c } = await patient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const writer = await connect(baseB, { ticket: await ticket(c) });
    await subscribe(writer.socket, liveSessionId);
    await acquire(writer.socket, liveSessionId);
    await stream(writer.socket, liveSessionId, 1, 1, frameBatches(repsAngle(1), 3500, 10, 5));
    const stop = await c.post(`/live-analysis/sessions/${liveSessionId}/stop`, {});
    expect(stop.body.data.provisional.repetitionCount).toBe(1);
    expect(await waitFor(() => writer.events.some((e) => e.event === LIVE_SERVER_EVENTS.sessionEnded), 5000)).toBe(true);
    const [x] = frameBatches(() => 15, 400, 10, 5, 9000);
    expect((await emit(writer.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 50, x!))).status).toBe('REJECTED');
    writer.socket.close();
  });
});
