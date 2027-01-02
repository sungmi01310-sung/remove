import { syntheticRecords } from '../../prisma/synthetic-records.js';
import { LiveAnalysisGateway } from '../../src/live-analysis/live-analysis.gateway.js';
import type { LiveStore } from '../../src/live-analysis/live-store.js';
import { LIVE_SERVER_EVENTS } from '@remove/shared-types';
import { PASSWORD } from '../auth/helpers.js';
import { batch as poseBatch } from '../pose/helpers.js';
import { frameBatches, repsAngle } from './synthetic-motion.js';
import {
  acquire,
  as,
  batchPayload,
  connect,
  connectAs,
  createPoseApp,
  emit,
  evt,
  grantAll,
  LIVE_CONSENTS,
  liveSession,
  listen,
  setTestEnv,
  setupLiveWorld,
  sleep,
  stream,
  subscribe,
  ticket,
  issuedTickets,
  waitFor,
  type TestApp,
} from './helpers.js';

setTestEnv({ POSE_MAX_ACTIVE_SESSIONS_PER_USER: '10', LIVE_SOCKET_TICKET_TTL_SECONDS: '5', LIVE_MAX_BATCHES_PER_SECOND: '50', ...(process.env.LIVE_STORE ? { LIVE_STORE: process.env.LIVE_STORE } : {}) });

/**
 * STEP 13 실시간 분석 — 실제 Socket.IO(WebSocket) 통합 시나리오 01~30.
 * 서버: 전체 Nest 앱(실제 PostgreSQL 테스트 DB), 클라이언트: socket.io-client. 좌표는 합성 동작.
 */
describe('실시간 분석 Socket.IO', () => {
  let t: TestApp;
  let base: string;
  let w: Awaited<ReturnType<typeof setupLiveWorld>>;

  /** 시나리오마다 독립 환자(동시 기록 수 제한·동의 상태가 섞이지 않게) — T1 담당 */
  async function freshPatient(consents: readonly string[] = LIVE_CONSENTS) {
    const m = await w.W.f.member(w.W.o.id, 'PATIENT');
    await w.W.f.assign(w.W.o.id, w.W.t1.therapistId!, m.patientId!);
    const c = await as(t, m.email);
    await grantAll(c, consents);
    return { c, m };
  }

  beforeAll(async () => {
    t = await createPoseApp();
    base = await listen(t);
    w = await setupLiveWorld(t);
  });
  afterAll(() => t.close());

  // ── 인증·Ticket ──────────────────────────────────────────────────────────

  it('01 Ticket 발급은 로그인·CSRF가 필요하다', async () => {
    const { Client } = await import('./helpers.js');
    const anon = new Client(t.app);
    expect((await anon.post('/live-analysis/socket-ticket')).status).toBe(401);
    const r = await w.p1.post('/live-analysis/socket-ticket', {}, { csrf: null });
    expect(r.status).toBe(403);
    const ok = await w.p1.post('/live-analysis/socket-ticket');
    expect(ok.status).toBe(200);
    expect(ok.body.data.transports).toEqual(['websocket']);
    expect(ok.body.data.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('02 ADMIN은 Ticket을 받을 수 없다(임상 실시간 데이터 접근 불가)', async () => {
    expect((await w.admin.post('/live-analysis/socket-ticket')).status).toBe(403);
  });

  it('03 Ticket 없는 연결 거부', async () => {
    await expect(connect(base, {})).rejects.toThrow('SOCKET_AUTH_REQUIRED');
  });

  it('04 URL Query의 Ticket은 사용하지 않고 거부', async () => {
    const tk = await ticket(w.p1);
    await expect(connect(base, { query: { ticket: tk } })).rejects.toThrow('SOCKET_AUTH_REQUIRED');
    // Query에 넣었던 Ticket은 소모되지 않았으므로 auth로는 사용 가능(서버가 URL 값을 읽지 않았다는 근거)
    const c = await connect(base, { ticket: tk });
    c.socket.close();
  });

  it('05 Ticket 재사용 거부', async () => {
    const tk = await ticket(w.p1);
    const a = await connect(base, { ticket: tk });
    await expect(connect(base, { ticket: tk })).rejects.toThrow('SOCKET_TICKET_EXPIRED');
    a.socket.close();
  });

  it('06 만료된 Ticket 거부(TTL 5초)', async () => {
    const tk = await ticket(w.p1);
    await sleep(5200);
    await expect(connect(base, { ticket: tk })).rejects.toThrow('SOCKET_TICKET_EXPIRED');
  });

  it('07 허용되지 않은 Origin·Origin 없음 거부', async () => {
    await expect(connect(base, { ticket: await ticket(w.p1), origin: 'http://evil.example' })).rejects.toThrow();
    await expect(connect(base, { ticket: await ticket(w.p1), origin: null })).rejects.toThrow();
  });

  // ── 세션 생성 ────────────────────────────────────────────────────────────

  it('08 원격 분석 동의(LIVE_REMOTE_ANALYSIS) 없이는 세션 생성 불가', async () => {
    const { c } = await freshPatient(['CAMERA', 'AI_PROCESSING', 'LANDMARK_DATA_STORAGE']);
    await expect(liveSession(c, w.templateId)).rejects.toThrow(/live session 4\d\d/);
  });

  it('09 세션 생성은 멱등, 다른 사용자의 기록으로는 404', async () => {
    const { c } = await freshPatient();
    const { motionSessionId, liveSessionId } = await liveSession(c, w.templateId);
    const again = await c.post('/live-analysis/sessions', { motionSessionId });
    expect(again.body.data.id).toBe(liveSessionId);
    const other = await freshPatient();
    expect((await other.c.post('/live-analysis/sessions', { motionSessionId })).status).toBe(404);
    expect((await w.t1.post('/live-analysis/sessions', { motionSessionId })).status).toBe(404);
  });

  // ── 스트리밍 ─────────────────────────────────────────────────────────────

  it('10 환자 Writer: 합성 5회 왕복 → 잠정 반복 5, Metric·반복 이벤트 수신', async () => {
    const { c } = await freshPatient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const ws = await connectAs(base, c);
    const sub = await subscribe(ws.socket, liveSessionId);
    expect(sub.status).toBe('OK');
    expect(sub.data!.role).toBe('WRITER');
    const a = await acquire(ws.socket, liveSessionId);
    expect(a.status).toBe('OK');
    expect(a.data!.sessionGeneration).toBe(1);
    const acks = await stream(ws.socket, liveSessionId, 1, 1, frameBatches(repsAngle(5), 12_500, 10, 5));
    expect(acks.every((x) => x.status === 'ACCEPTED')).toBe(true);
    await waitFor(() => ws.events.filter((e) => e.event === LIVE_SERVER_EVENTS.repetition).length >= 5);
    const reps = ws.events.filter((e) => e.event === LIVE_SERVER_EVENTS.repetition).map((e) => e.payload as { status: string; countedNumber: number; provisional: boolean });
    expect(reps.filter((r) => r.status === 'COMPLETED').map((r) => r.countedNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(reps.every((r) => r.provisional)).toBe(true);
    expect(ws.events.some((e) => e.event === LIVE_SERVER_EVENTS.metrics)).toBe(true);
    const snap = await emit<{ provisionalRepetitionCount: number; resultStage: string }>(ws.socket, 'live:request-snapshot', { schemaVersion: '1.0', eventId: evt(), liveSessionId });
    expect(snap.data!.provisionalRepetitionCount).toBe(5);
    expect(snap.data!.resultStage).toBe('PROVISIONAL');
    ws.socket.close();
  });

  it('11 Payload의 role·patientId·organizationId 주입은 거부(권한 근거로 쓰지 않음)', async () => {
    const { c } = await freshPatient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const ws = await connectAs(base, c);
    const r1 = await emit(ws.socket, 'live:subscribe', { schemaVersion: '1.0', eventId: evt(), liveSessionId, role: 'THERAPIST' });
    expect(r1.errorCode).toBe('INVALID_EVENT_PAYLOAD');
    const r2 = await emit(ws.socket, 'live:subscribe', { schemaVersion: '1.0', eventId: evt(), liveSessionId, patientId: w.W.p1.patientId, organizationId: w.W.o.id });
    expect(r2.errorCode).toBe('INVALID_EVENT_PAYLOAD');
    ws.socket.close();
  });

  it('12 잘못된 Batch(NaN·31프레임·Landmark 32개) 거부, 엔진 상태 불변', async () => {
    const { c } = await freshPatient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const ws = await connectAs(base, c);
    await subscribe(ws.socket, liveSessionId);
    await acquire(ws.socket, liveSessionId);
    const [b] = frameBatches(() => 20, 400, 10, 5);
    const nan = structuredClone(b!);
    nan[0]!.landmarks![13]![0] = Number.NaN; // JSON 직렬화 시 null → 튜플 검증 실패
    expect((await emit(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 1, nan))).errorCode).toBe('INVALID_FRAME_BATCH');
    const many = frameBatches(() => 20, 3100, 10, 31)[0]!;
    expect(many.length).toBe(31);
    expect((await emit(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 1, many))).errorCode).toBe('INVALID_FRAME_BATCH');
    const short = structuredClone(b!);
    short[0]!.landmarks = short[0]!.landmarks!.slice(0, 32);
    expect((await emit(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 1, short))).errorCode).toBe('INVALID_FRAME_BATCH');
    // 거부된 Batch는 Sequence를 소비하지 않는다
    expect((await emit(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 1, b!))).status).toBe('ACCEPTED');
    ws.socket.close();
  });

  it('13 중복(재전송) Batch는 DUPLICATE — 반복을 두 번 세지 않는다', async () => {
    const { c } = await freshPatient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const ws = await connectAs(base, c);
    await subscribe(ws.socket, liveSessionId);
    await acquire(ws.socket, liveSessionId);
    const batches = frameBatches(repsAngle(2), 5500, 10, 5);
    for (let i = 0; i < batches.length; i++) {
      const p = batchPayload(liveSessionId, 1, 1, i + 1, batches[i]!);
      expect((await emit(ws.socket, 'live:frame-batch', p)).status).toBe('ACCEPTED');
      expect((await emit(ws.socket, 'live:frame-batch', p)).status).toBe('DUPLICATE');
    }
    const snap = await emit<{ provisionalRepetitionCount: number; duplicateBatchCount: number }>(ws.socket, 'live:request-snapshot', { schemaVersion: '1.0', eventId: evt(), liveSessionId });
    expect(snap.data!.provisionalRepetitionCount).toBe(2);
    expect(snap.data!.duplicateBatchCount).toBe(batches.length);
    ws.socket.close();
  });

  it('14 Sequence 누락은 공백으로 기록하고 만들어 내지 않는다(진행 중 반복 INTERRUPTED)', async () => {
    const { c } = await freshPatient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const ws = await connectAs(base, c);
    await subscribe(ws.socket, liveSessionId);
    await acquire(ws.socket, liveSessionId);
    const batches = frameBatches(repsAngle(3), 7500, 10, 5);
    let seq = 1;
    for (let i = 0; i < batches.length; i++) {
      if (i >= 8 && i < 11) {
        seq += 1; // 2번째 반복 중간의 Batch 3개를 보내지 않음
        continue;
      }
      const a = await emit<{ gapBefore: number }>(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, seq++, batches[i]!));
      expect(a.status).toBe('ACCEPTED');
      if (i === 11) expect(a.data!.gapBefore).toBe(3);
    }
    const snap = await emit<{ provisionalRepetitionCount: number; missingSequenceCount: number }>(ws.socket, 'live:request-snapshot', { schemaVersion: '1.0', eventId: evt(), liveSessionId });
    expect(snap.data!.missingSequenceCount).toBe(3);
    expect(snap.data!.provisionalRepetitionCount).toBeLessThan(3);
    expect(ws.events.some((e) => e.event === LIVE_SERVER_EVENTS.repetition && (e.payload as { status: string }).status === 'INTERRUPTED')).toBe(true);
    ws.socket.close();
  });

  it('15·16 두 번째 Writer: takeover 없으면 WRITER_LEASE_HELD, takeover면 새 세대 — 이전 세대 Batch는 거부', async () => {
    const { c } = await freshPatient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const a = await connectAs(base, c);
    await subscribe(a.socket, liveSessionId);
    expect((await acquire(a.socket, liveSessionId)).data!.sessionGeneration).toBe(1);
    await stream(a.socket, liveSessionId, 1, 1, frameBatches(() => 15, 900, 10, 5));
    const b = await connectAs(base, c);
    await subscribe(b.socket, liveSessionId);
    expect((await acquire(b.socket, liveSessionId)).errorCode).toBe('WRITER_LEASE_HELD');
    const g2 = await acquire(b.socket, liveSessionId, true);
    expect(g2.data!.sessionGeneration).toBe(2);
    const [x] = frameBatches(() => 15, 400, 10, 5, 5000);
    const stale = await emit(a.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 3, x!));
    expect(['WRITER_LEASE_REQUIRED', 'STALE_STREAM_GENERATION', 'WRITER_LEASE_EXPIRED']).toContain(stale.errorCode);
    expect((await emit(b.socket, 'live:frame-batch', batchPayload(liveSessionId, 2, 1, 1, x!))).status).toBe('ACCEPTED');
    expect((await emit(b.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 2, x!))).errorCode).toBe('STALE_STREAM_GENERATION');
    const row = await t.prisma.liveAnalysisSession.findUniqueOrThrow({ where: { id: liveSessionId } });
    expect(row.sessionGeneration).toBe(2);
    a.socket.close();
    b.socket.close();
  });

  it('16-1 저장소가 잠시 응답하지 않으면 그동안의 Batch만 거부하고 Writer는 유지, 다른 연결이 넘겨받았으면 복구 뒤 회수(STEP 20)', async () => {
    const { c } = await freshPatient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const a = await connectAs(base, c);
    await subscribe(a.socket, liveSessionId);
    await acquire(a.socket, liveSessionId);
    const gw = t.app.get(LiveAnalysisGateway) as unknown as { store: LiveStore; runtimes: Map<string, { lastRenewAt: number }> };
    const [x, y, z] = frameBatches(() => 15, 1400, 10, 5);
    const due = () => { gw.runtimes.get(liveSessionId)!.lastRenewAt = 0; }; // 다음 Batch에서 권한을 다시 확인하게 한다
    const down = vi.spyOn(gw.store, 'renewWriter').mockRejectedValue(new Error('down'));
    due();
    expect((await emit(a.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 1, x!))).errorCode).toBe('LIVE_STORE_UNAVAILABLE');
    expect(gw.runtimes.has(liveSessionId)).toBe(true);
    down.mockRestore();
    expect((await emit(a.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 1, x!))).status).toBe('ACCEPTED'); // 거부된 Batch는 처리되지 않았다
    // 확인할 수 없던 사이에 다른 소유자가 넘겨받은 경우: 확인되자마자 회수, 그동안 받은 Batch 없음
    await gw.store.acquireWriter(liveSessionId, 'other:owner', 10_000, true, 0);
    const again = vi.spyOn(gw.store, 'renewWriter').mockRejectedValue(new Error('down'));
    due();
    expect((await emit(a.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 2, y!))).errorCode).toBe('LIVE_STORE_UNAVAILABLE');
    again.mockRestore();
    expect((await emit(a.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 2, z!))).errorCode).toBe('WRITER_LEASE_EXPIRED');
    expect(gw.runtimes.has(liveSessionId)).toBe(false);
    a.socket.close();
  });

  // ── 치료사 모니터링 ──────────────────────────────────────────────────────

  it('17 모니터링 동의 없으면 담당 치료사도 구독 불가', async () => {
    const { c } = await freshPatient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const m = await connectAs(base, w.t1);
    expect((await subscribe(m.socket, liveSessionId)).errorCode).toBe('LIVE_MONITORING_CONSENT_REQUIRED');
    m.socket.close();
  });

  it('18 모니터링 동의 후 담당 치료사는 Metric을 받되 원본 Landmark는 받지 않는다', async () => {
    const { c } = await freshPatient([...LIVE_CONSENTS, 'LIVE_THERAPIST_MONITORING']);
    const { liveSessionId } = await liveSession(c, w.templateId);
    const m = await connectAs(base, w.t1);
    const sub = await subscribe(m.socket, liveSessionId);
    expect(sub.data!.role).toBe('MONITOR');
    expect((await acquire(m.socket, liveSessionId)).errorCode).toBe('WRITER_LEASE_REQUIRED');
    const ws = await connectAs(base, c);
    await subscribe(ws.socket, liveSessionId);
    await acquire(ws.socket, liveSessionId);
    await stream(ws.socket, liveSessionId, 1, 1, frameBatches(repsAngle(2), 5500, 10, 5));
    await waitFor(() => m.events.some((e) => e.event === LIVE_SERVER_EVENTS.repetition));
    expect(m.events.some((e) => e.event === LIVE_SERVER_EVENTS.metrics)).toBe(true);
    const serialized = JSON.stringify(m.events);
    expect(serialized).not.toContain('landmarks');
    expect(serialized).not.toContain('frameWidth');
    const audit = await t.prisma.auditLog.count({ where: { action: 'LIVE_MONITORING_JOINED', resourceId: liveSessionId } });
    expect(audit).toBe(1);
    m.socket.close();
    ws.socket.close();
  });

  it('19·20 비담당 치료사·다른 기관 치료사·다른 환자는 구독 불가(존재 비공개)', async () => {
    const { c } = await freshPatient([...LIVE_CONSENTS, 'LIVE_THERAPIST_MONITORING']);
    const { liveSessionId } = await liveSession(c, w.templateId);
    const tb = await as(t, w.W.tb.email);
    const p2 = await as(t, w.W.p2.email);
    for (const who of [w.t2, tb, p2]) {
      const s = await connectAs(base, who);
      expect((await subscribe(s.socket, liveSessionId)).errorCode).toBe('LIVE_SESSION_NOT_FOUND');
      s.socket.close();
    }
  });

  // ── 권한 회수 ────────────────────────────────────────────────────────────

  async function streamingPair(extra: string[] = ['LIVE_THERAPIST_MONITORING']) {
    const fp = await freshPatient([...LIVE_CONSENTS, ...extra]);
    const { liveSessionId } = await liveSession(fp.c, w.templateId);
    const ws = await connectAs(base, fp.c);
    await subscribe(ws.socket, liveSessionId);
    await acquire(ws.socket, liveSessionId);
    await stream(ws.socket, liveSessionId, 1, 1, frameBatches(() => 15, 900, 10, 5));
    return { ...fp, liveSessionId, ws };
  }
  const disconnected = (s: { socket: { connected: boolean } }) => waitFor(() => !s.socket.connected, 5000);

  it('21 원격 분석 동의 철회 → Writer 즉시 회수·연결 종료, 세션 CONSENT_REVOKED', async () => {
    const { c, liveSessionId, ws } = await streamingPair([]);
    expect((await c.post('/patients/me/consents/LIVE_REMOTE_ANALYSIS/revoke')).status).toBeLessThan(300);
    expect(await disconnected(ws)).toBe(true);
    expect(ws.events.some((e) => e.event === LIVE_SERVER_EVENTS.accessRevoked && (e.payload as { reason: string }).reason === 'CONSENT_REVOKED')).toBe(true);
    const row = await t.prisma.liveAnalysisSession.findUniqueOrThrow({ where: { id: liveSessionId } });
    expect(row.status).toBe('CONSENT_REVOKED');
    // 새 Ticket으로 다시 연결해도 Writer가 될 수 없다
    const again = await connectAs(base, c);
    expect((await subscribe(again.socket, liveSessionId)).errorCode).toBe('LIVE_SESSION_NOT_ACTIVE');
    again.socket.close();
  });

  it('22 모니터링 동의 철회 → 치료사만 끊기고 환자 Writer는 계속', async () => {
    const { c, liveSessionId, ws } = await streamingPair();
    const m = await connectAs(base, w.t1);
    expect((await subscribe(m.socket, liveSessionId)).status).toBe('OK');
    await c.post('/patients/me/consents/LIVE_THERAPIST_MONITORING/revoke');
    expect(await disconnected(m)).toBe(true);
    expect(ws.socket.connected).toBe(true);
    const [x] = frameBatches(() => 15, 400, 10, 5, 9000);
    expect((await emit(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 3, x!))).status).toBe('ACCEPTED');
    ws.socket.close();
  });

  it('23 로그아웃 → 그 세션의 Socket 회수', async () => {
    const { c, ws } = await streamingPair([]);
    await c.post('/auth/logout');
    expect(await disconnected(ws)).toBe(true);
    expect(ws.events.some((e) => e.event === LIVE_SERVER_EVENTS.accessRevoked && (e.payload as { reason: string }).reason === 'SESSION_REVOKED')).toBe(true);
  });

  it('24 모든 기기 로그아웃·비밀번호 변경 → Socket 회수', async () => {
    const a = await streamingPair([]);
    await a.c.post('/auth/logout-all');
    expect(await disconnected(a.ws)).toBe(true);
    const b = await streamingPair([]);
    const r = await b.c.patch('/auth/password', { currentPassword: PASSWORD, newPassword: 'another long synthetic passphrase 42' });
    expect(r.status).toBe(200);
    expect(await disconnected(b.ws)).toBe(true);
    expect(a.ws.events.some((e) => e.event === LIVE_SERVER_EVENTS.accessRevoked)).toBe(true);
    expect(b.ws.events.some((e) => e.event === LIVE_SERVER_EVENTS.accessRevoked)).toBe(true);
  });

  it('25 담당 관계 종료 → 치료사 모니터 회수', async () => {
    const { m, liveSessionId, ws } = await streamingPair();
    const mon = await connectAs(base, w.t1);
    expect((await subscribe(mon.socket, liveSessionId)).status).toBe('OK');
    const asg = await t.prisma.careAssignment.findFirstOrThrow({ where: { patientId: m.patientId!, status: 'ACTIVE' } });
    expect((await w.admin.patch(`/patients/${m.patientId}/assignments/${asg.id}/end`, {})).status).toBe(200);
    expect(await disconnected(mon)).toBe(true);
    expect(mon.events.some((e) => e.event === LIVE_SERVER_EVENTS.accessRevoked && (e.payload as { reason: string }).reason === 'ASSIGNMENT_ENDED')).toBe(true);
    ws.socket.close();
  });

  // ── 일시정지·재연결·종료 ─────────────────────────────────────────────────

  it('26 일시정지 중 Batch 거부, 재개 후 새 epoch·Sequence 1부터', async () => {
    const { liveSessionId, ws } = await streamingPair([]);
    const p = await emit(ws.socket, 'live:pause', { schemaVersion: '1.0', eventId: evt(), liveSessionId, sessionGeneration: 1 });
    expect(p.status).toBe('OK');
    const [x] = frameBatches(() => 15, 400, 10, 5, 9000);
    expect((await emit(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 3, x!))).errorCode).toBe('LIVE_SESSION_NOT_ACTIVE');
    const r = await emit<{ streamEpoch: number; nextSequenceNumber: number }>(ws.socket, 'live:resume', { schemaVersion: '1.0', eventId: evt(), liveSessionId, sessionGeneration: 1 });
    expect(r.data).toEqual({ streamEpoch: 2, nextSequenceNumber: 1 });
    expect((await emit(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 3, x!))).errorCode).toBe('STALE_STREAM_GENERATION');
    expect((await emit(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 2, 1, x!))).status).toBe('ACCEPTED');
    expect(ws.events.some((e) => e.event === LIVE_SERVER_EVENTS.feedback && (e.payload as { feedbackType: string }).feedbackType === 'MEASUREMENT_PAUSED')).toBe(true);
    ws.socket.close();
  });

  it('27 재연결: 새 Ticket + Snapshot 복원(잠정 반복 수 유지), 새 세대에서 구간 재시작', async () => {
    const { c } = await freshPatient();
    const { liveSessionId } = await liveSession(c, w.templateId);
    const a = await connectAs(base, c);
    await subscribe(a.socket, liveSessionId);
    await acquire(a.socket, liveSessionId);
    await stream(a.socket, liveSessionId, 1, 1, frameBatches(repsAngle(2), 5500, 10, 5));
    a.socket.close();
    await sleep(300);
    const b = await connectAs(base, c);
    const sub = await subscribe(b.socket, liveSessionId);
    expect(sub.data!.snapshot.provisionalRepetitionCount).toBe(2);
    const g = await acquire(b.socket, liveSessionId);
    expect(g.data!.sessionGeneration).toBe(2);
    await stream(b.socket, liveSessionId, 2, 1, frameBatches(repsAngle(1), 3500, 10, 5, 20_000));
    const snap = await emit<{ provisionalRepetitionCount: number }>(b.socket, 'live:request-snapshot', { schemaVersion: '1.0', eventId: evt(), liveSessionId });
    expect(snap.data!.provisionalRepetitionCount).toBe(3);
    b.socket.close();
  });

  it('28 종료: COMPLETED·잠정 요약 저장, 구독자에게 session-ended, 프레임 단위 DB 행 없음, 환자는 확정 분석 요청 불가', async () => {
    const { c } = await freshPatient([...LIVE_CONSENTS, 'LIVE_THERAPIST_MONITORING']);
    const { liveSessionId } = await liveSession(c, w.templateId);
    const ws = await connectAs(base, c);
    await subscribe(ws.socket, liveSessionId);
    await acquire(ws.socket, liveSessionId);
    const mon = await connectAs(base, w.t1);
    await subscribe(mon.socket, liveSessionId);
    await stream(ws.socket, liveSessionId, 1, 1, frameBatches(repsAngle(3), 7500, 10, 5));
    const stop = await c.post(`/live-analysis/sessions/${liveSessionId}/stop`, { requestFinalAnalysis: true });
    expect(stop.status).toBe(200);
    expect(stop.body.data.status).toBe('COMPLETED');
    expect(stop.body.data.provisional.repetitionCount).toBe(3);
    expect(stop.body.data.final.aiJobId).toBeNull(); // 환자의 종료 요청으로는 확정 분석 작업을 만들지 않는다
    await waitFor(() => mon.events.some((e) => e.event === LIVE_SERVER_EVENTS.sessionEnded));
    expect(ws.events.some((e) => e.event === LIVE_SERVER_EVENTS.sessionEnded)).toBe(true);
    expect(mon.events.some((e) => e.event === LIVE_SERVER_EVENTS.sessionEnded)).toBe(true);
    expect((await c.post(`/live-analysis/sessions/${liveSessionId}/final-analysis`)).status).toBe(403);
    // 기록(POSE_CAPTURE)이 완료되지 않았으므로 치료사의 확정 분석은 기존 STEP 10 규칙대로 거부
    const fin = await w.t1.post(`/live-analysis/sessions/${liveSessionId}/final-analysis`);
    expect(fin.status).toBe(422);
    const events = await t.prisma.liveSessionEvent.count({ where: { liveSessionId } });
    expect(events).toBeLessThan(10); // 75프레임을 보냈지만 중요 이벤트만 저장
    const stopAgain = await c.post(`/live-analysis/sessions/${liveSessionId}/stop`, {});
    expect(stopAgain.body.data.status).toBe('COMPLETED'); // 멱등
    ws.socket.close();
    mon.socket.close();
  });

  it('28b 기록 완료 후 담당 치료사의 확정 분석 → 기존 STEP 10 MOTION_ANALYSIS 작업 생성, 다시 요청해도 같은 작업(멱등)', async () => {
    // 실시간 확인 동의(F) 없이도 담당 치료사는 확정 분석(STEP 10)을 요청할 수 있다
    const { c, m } = await freshPatient();
    const { motionSessionId, liveSessionId } = await liveSession(c, w.templateId);
    // 기존 STEP 08 기록 경로(HTTP 배치 저장)는 그대로 — 실시간 분석과 별개로 기록을 완료한다
    for (const seq of [1, 2]) expect((await c.post(`/pose-sessions/${motionSessionId}/landmark-batches`, poseBatch(seq))).status).toBeLessThan(300);
    const stats = { inferenceFrameCount: 20, detectedFrameCount: 20, droppedFrameCount: 0, recordedFrameCount: 20, averageInferenceFps: 20, averageInferenceDurationMs: 9, p95InferenceDurationMs: 11, averageRenderFps: 20, segmentCount: 1 };
    expect((await c.post(`/pose-sessions/${motionSessionId}/complete`, { lastSequenceNumber: 2, clientStats: stats })).status).toBe(200);
    // 실시간 세션이 진행 중이면 확정 분석 거부(먼저 종료)
    expect((await w.t1.post(`/live-analysis/sessions/${liveSessionId}/final-analysis`)).status).toBe(409);
    expect((await c.post(`/live-analysis/sessions/${liveSessionId}/stop`, {})).status).toBe(200);
    expect((await w.t2.post(`/live-analysis/sessions/${liveSessionId}/final-analysis`)).status).toBe(404); // 비담당
    const a = await w.t1.post(`/live-analysis/sessions/${liveSessionId}/final-analysis`);
    expect(a.status).toBe(202);
    const job = await t.prisma.aIJob.findUniqueOrThrow({ where: { id: a.body.data.aiJobId } });
    expect(job).toMatchObject({ jobType: 'MOTION_ANALYSIS', motionSessionId, patientId: m.patientId });
    const again = await w.t1.post(`/live-analysis/sessions/${liveSessionId}/final-analysis`);
    expect(again.body.data.aiJobId).toBe(a.body.data.aiJobId);
    expect(await t.prisma.aIJob.count({ where: { motionSessionId, jobType: 'MOTION_ANALYSIS' } })).toBe(1);
    // 요약(잠정 결과 포함)은 실시간 확인 동의(F)가 없으면 치료사에게 열리지 않는다 — 환자 본인은 확인
    expect((await w.t1.get(`/live-analysis/sessions/${liveSessionId}/summary`)).status).toBe(404);
    const ps = await c.get(`/live-analysis/sessions/${liveSessionId}/summary`);
    expect(ps.body.data.final).toMatchObject({ aiJobId: a.body.data.aiJobId, stage: 'FINAL_ANALYSIS_PENDING', repetitionCount: null });
    expect(await t.prisma.auditLog.count({ where: { action: 'LIVE_FINAL_ANALYSIS_REQUESTED', resourceId: liveSessionId } })).toBe(1);
  });

  it('28c 동의 철회 뒤의 요약: 확정 값은 분석 동의, 잠정 값은 AI 처리 동의가 있어야 보인다', async () => {
    const { c, m } = await freshPatient([...LIVE_CONSENTS, 'LIVE_THERAPIST_MONITORING']);
    const { liveSessionId } = await liveSession(c, w.templateId);
    const ws = await connectAs(base, c);
    await subscribe(ws.socket, liveSessionId);
    await acquire(ws.socket, liveSessionId);
    await stream(ws.socket, liveSessionId, 1, 1, frameBatches(repsAngle(3), 7500, 10, 5));
    expect((await c.post(`/live-analysis/sessions/${liveSessionId}/stop`, {})).status).toBe(200);
    ws.socket.close();
    // 확정 분석 결과(계약 예시 값)를 이 실시간 세션에 연결한다
    const made = await syntheticRecords(t.prisma, { organizationId: w.W.o.id, patientId: m.patientId!, therapist: { membershipId: w.W.t1.membershipId, therapistId: w.W.t1.therapistId!, userId: w.W.t1.user.id } }).motion(new Date(Date.now() - 60_000), { repetitions: 4 });
    await t.prisma.liveAnalysisSession.update({ where: { id: liveSessionId }, data: { finalAiJobId: made.aiJobId } });
    const summary = async () => (await w.t1.get(`/live-analysis/sessions/${liveSessionId}/summary`)).body.data;
    const before = await summary();
    expect(before.provisional.repetitionCount).toBe(3);
    expect(before.final).toMatchObject({ analysisResultId: made.id, repetitionCount: 4 });
    expect(before.differenceNotes).toEqual(['PROVISIONAL_AND_FINAL_COUNT_DIFFER']);
    const none = { analysisResultId: null, repetitionCount: null, minAngle: null, maxAngle: null, qualityStatus: null, algorithmVersion: null };

    await c.post('/patients/me/consents/LANDMARK_DATA_STORAGE/revoke', {});
    const noStorage = await summary();
    expect(noStorage.final).toMatchObject(none);
    expect(noStorage.provisional.repetitionCount).toBe(3); // 실시간 측정은 좌표를 저장하지 않는다
    expect(noStorage.differenceNotes).toEqual(['FINAL_CONSENT_REQUIRED']); // 두 값이 달랐다는 것도 알리지 않는다
    await grantAll(c, ['LANDMARK_DATA_STORAGE']);

    await c.post('/patients/me/consents/AI_PROCESSING/revoke', {});
    const noAi = await summary();
    expect(noAi.final).toMatchObject(none);
    expect(noAi.provisional).toMatchObject({ repetitionCount: null, minAngle: null, maxAngle: null });
    await grantAll(c, ['AI_PROCESSING']);
    expect(await summary()).toEqual(before);
  });

  it('29 연결당 Batch Rate Limit 초과분은 RATE_LIMIT_EXCEEDED(드롭 카운트)', async () => {
    const { liveSessionId, ws } = await streamingPair([]);
    const batches = frameBatches(() => 15, 12_000, 10, 1, 20_000);
    const acks = await Promise.all(batches.slice(0, 80).map((b, i) => emit(ws.socket, 'live:frame-batch', batchPayload(liveSessionId, 1, 1, 3 + i, b))));
    expect(acks.some((a) => a.errorCode === 'RATE_LIMIT_EXCEEDED')).toBe(true);
    expect(acks.some((a) => a.status === 'ACCEPTED')).toBe(true);
    ws.socket.close();
  });

  it('30 ADMIN 운영 지표: 연결·세션 수만(환자·임상 값 없음), 다른 역할은 403', async () => {
    const r = await w.admin.get('/live-analysis/ops/metrics');
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.data).sort()).toEqual(['connections', 'instanceId', 'monitorSubscriptions', 'queuePressureSessions', 'store', 'writerSessions']);
    expect((await w.t1.get('/live-analysis/ops/metrics')).status).toBe(403);
  });

  it('31 서버 로그·감사 로그에 Ticket·좌표가 남지 않는다', async () => {
    expect(issuedTickets.length).toBeGreaterThan(20);
    const logs = t.logs.join('\n');
    for (const tk of issuedTickets) expect(logs).not.toContain(tk);
    expect(logs).not.toContain('landmarks');
    const audits = await t.prisma.auditLog.findMany({ where: { resourceType: 'LiveAnalysisSession' }, select: { metadata: true } });
    const meta = JSON.stringify(audits);
    for (const tk of issuedTickets) expect(meta).not.toContain(tk);
    expect(meta).not.toContain('landmarks');
  });
});

