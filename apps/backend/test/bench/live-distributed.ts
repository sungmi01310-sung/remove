/**
 * STEP 20 실시간 분석 부하 — 서버 2개(별도 프로세스, 포트 14201·14202) + 실제 Redis, 부하 생성기는 이 프로세스.
 *
 *   TEST_DATABASE_URL=…_test BENCH_REDIS_URL=redis://127.0.0.1:16379/7 tsx test/bench/live-distributed.ts levels|faults|soak [값]
 *     levels 1,10,25,50,100   단계별 부하(단계당 BENCH_LEVEL_MS, 기본 30초)
 *     soak 30                 25연결로 30분
 *     faults                  서버 중단·재시작, Redis 연결 끊김, 인수, 동의 철회, 로그아웃
 *
 * 클라이언트 1개 = 환자 1명 = Writer 1개(10 fps, 5프레임 Batch를 초당 2회, 33 Landmark 합성 동작).
 * Writer는 두 서버에 번갈아 붙고, 치료사 Monitor는 반대편 서버에 붙어 Redis Adapter를 거친 지연을 잰다.
 * Redis 장애는 공유 Redis를 멈추지 않고, 서버와 Redis 사이에 둔 TCP 중계기를 끊어 만든다.
 */
import net from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { LiveFrame, LiveMetricsEvent } from '@remove/shared-types';
import type { Socket } from 'socket.io-client';
import type { TestApp } from '../auth/helpers.js';
import { acquire, batchPayload, connect, elbowExercise, emit, grantAll, LIVE_CONSENTS, liveSession, poseWorld, subscribe, ticket, waitFor, type Client } from '../live/helpers.js';
import { elbowPose, repsAngle } from '../live/synthetic-motion.js';
import { prismaClient, remoteClient, sleep, startServer, stats, writeResult, type Server } from './common.js';

const REDIS = process.env.BENCH_REDIS_URL;
if (!REDIS) throw new Error('BENCH_REDIS_URL 필요');
const [mode = 'levels', arg] = process.argv.slice(2);
const PORTS = [14201, 14202] as const;
const LEVEL_MS = Number(process.env.BENCH_LEVEL_MS ?? 30_000);
const MAX_MONITORS = 10;
const WITH = process.env.BENCH_ALONGSIDE; // 함께 돌린 작업(예: 로컬 LLM 추론)을 결과에 남긴다
const LIMITS = [
  ...(WITH ? [`측정하는 동안 같은 PC에서 함께 돌린 작업: ${WITH}`] : []),
  '자동화 클라이언트와 합성 좌표. 실제 사용자·카메라·외부 네트워크가 아니다(loopback).',
  '서버 2개, 부하 생성기, PostgreSQL, Redis가 같은 PC(4코어)를 나눠 쓴다. 서버 한 대의 최대 처리량이 아니다.',
];

// ── Redis 중계기 ─────────────────────────────
const target = new URL(REDIS);
const pipes = new Set<net.Socket>();
let cut = false;
const proxy = net.createServer((c) => {
  if (cut) return void c.destroy();
  const u = net.connect(Number(target.port || 6379), target.hostname);
  for (const [a, b] of [[c, u], [u, c]] as const) {
    pipes.add(a);
    a.pipe(b);
    a.on('error', () => b.destroy());
    a.on('close', () => (pipes.delete(a), b.destroy()));
  }
});
await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
const redisUrl = `redis://127.0.0.1:${(proxy.address() as net.AddressInfo).port}${target.pathname}`;
const cutRedis = (on: boolean) => {
  cut = on;
  if (on) for (const s of pipes) s.destroy();
};

const serverEnv = (i: number) => ({
  LIVE_STORE: 'redis', REDIS_URL: redisUrl, LIVE_SESSION_MAX_SECONDS: '3600', LIVE_INSTANCE_ID: `bench-${i}`,
  LIVE_MAX_CONNECTIONS_PER_USER: '10', POSE_MAX_ACTIVE_SESSIONS_PER_USER: '10', LIVE_SOCKET_TICKET_TTL_SECONDS: '120',
});
const prisma = prismaClient();
const servers: Server[] = [];
const t = { prisma } as unknown as TestApp;

const W = await poseWorld(t);
const templateId = await elbowExercise(t, W.o.id, W.t1.user.id);
for (const [i, p] of PORTS.entries()) servers.push(await startServer(p, serverEnv(i)));
const therapist = await remoteClient(servers[0]!.base, W.t1.email);

interface Peer { c: Client; id: string; email: string; side: number; socket: Socket; gen: number; epoch: number; motionId: string }
const pool: { c: Client; email: string }[] = [];

async function patients(n: number) {
  while (pool.length < n) {
    const m = await W.f.member(W.o.id, 'PATIENT');
    await W.f.assign(W.o.id, W.t1.therapistId!, m.patientId!);
    const c = await remoteClient(servers[0]!.base, m.email);
    await grantAll(c, [...LIVE_CONSENTS, 'LIVE_THERAPIST_MONITORING']);
    pool.push({ c, email: m.email });
  }
  return pool.slice(0, n);
}

async function peer(p: { c: Client; email: string }, side: number): Promise<Peer> {
  const { liveSessionId: id, motionSessionId: motionId } = await liveSession(p.c, templateId);
  const { socket } = await connect(servers[side]!.base, { ticket: await ticket(p.c) });
  await subscribe(socket, id);
  const g = await acquire(socket, id);
  if (!g.data) throw new Error(`acquire ${g.status} ${g.errorCode}`);
  return { ...p, id, side, socket, gen: g.data.sessionGeneration, epoch: g.data.streamEpoch, motionId };
}
/** 실시간 세션을 끝내고 촬영 기록도 취소한다(사용자당 진행 중 촬영 수 제한) */
async function finish(p: Peer) {
  p.socket.close();
  await p.c.post(`/live-analysis/sessions/${p.id}/stop`, {});
  const r = await p.c.post(`/pose-sessions/${p.motionId}/cancel`, {});
  if (r.status >= 300) throw new Error(`cancel ${r.status} ${JSON.stringify(r.body)}`);
}

const angle = repsAngle(1_000_000, 2000, 1000);
const frames = (k: number): LiveFrame[] => Array.from({ length: 5 }, (_, j) => {
  const n = k * 5 + j;
  return { frameSequence: n, captureTimestampMs: 1000 + n * 100, frameWidth: 1280, frameHeight: 720, landmarks: elbowPose(angle(n * 100) ?? 10) };
});

interface Collected { rtt: number[]; server: number[]; cross: number[]; same: number[]; sent: number; accepted: number; timeouts: number; rejected: Record<string, number> }
const blank = (): Collected => ({ rtt: [], server: [], cross: [], same: [], sent: 0, accepted: 0, timeouts: 0, rejected: {} });

/** durationMs 동안 실제 촬영 속도로 보낸다 */
async function drive(peers: Peer[], durationMs: number, col: () => Collected) {
  const sentAt = new Map<string, number>(); // 세션:마지막 프레임 시각 → 보낸 시각
  const t0 = performance.now();
  const monitors: Socket[] = [];
  const watched = peers.slice(0, MAX_MONITORS);
  for (const side of [0, 1]) {
    const mine = watched.filter((p) => p.side !== side);
    if (!mine.length) continue;
    const m = await connect(servers[side]!.base, { ticket: await ticket(therapist) });
    for (const p of mine) await subscribe(m.socket, p.id);
    m.socket.on('live:metrics', (e: LiveMetricsEvent) => {
      const at = sentAt.get(`${e.liveSessionId}:${e.points.at(-1)?.t}`);
      if (at) col().cross.push(performance.now() - at);
    });
    monitors.push(m.socket);
  }
  for (const p of peers) p.socket.on('live:metrics', (e: LiveMetricsEvent) => {
    const at = sentAt.get(`${e.liveSessionId}:${e.points.at(-1)?.t}`);
    if (at) col().same.push(performance.now() - at);
  });
  await Promise.all(peers.map(async (p, i) => {
    const offset = (i * 500) / peers.length;
    await sleep(offset);
    const start = performance.now();
    for (let k = 0; performance.now() - t0 < durationMs; k++) {
      const f = frames(k);
      const at = performance.now();
      const key = `${p.id}:${f.at(-1)!.captureTimestampMs}`;
      sentAt.set(key, at);
      const c = col();
      c.sent++;
      try {
        const a = await emit<{ serverProcessingMs: number }>(p.socket, 'live:frame-batch', batchPayload(p.id, p.gen, p.epoch, k + 1, f), 5000);
        if (a.status === 'ACCEPTED') { c.accepted++; c.rtt.push(performance.now() - at); c.server.push(a.data!.serverProcessingMs); }
        else c.rejected[a.errorCode ?? a.status] = (c.rejected[a.errorCode ?? a.status] ?? 0) + 1;
      } catch { c.timeouts++; }
      setTimeout(() => sentAt.delete(key), 5000).unref();
      const wait = start + (k + 1) * 500 - performance.now();
      if (wait > 0) await sleep(wait);
    }
  }));
  const took = performance.now() - t0;
  await sleep(300);
  for (const m of monitors) m.close();
  return took;
}

const both = async () => Promise.all(servers.map((s) => s.metrics()));
const errors = (c: Collected) => c.timeouts + Object.values(c.rejected).reduce((a, b) => a + b, 0);
const view = (c: Collected, ms: number, n: number) => ({
  connections: n, batchesSent: c.sent, accepted: c.accepted, timeouts: c.timeouts, rejected: c.rejected,
  errorRate: c.sent ? Math.round((errors(c) / c.sent) * 1e5) / 1e5 : null,
  batchesPerSecond: Math.round((c.accepted / ms) * 1e4) / 10, targetBatchesPerSecond: n * 2,
});
const latencyOf = (c: Collected) => ({ ackRtt: stats(c.rtt), serverProcessing: stats(c.server), metricsSameInstance: stats(c.same), metricsAcrossInstances: stats(c.cross) });

async function levels() {
  for (const n of (arg ?? '1,10,25,50,100').split(',').map(Number)) {
    const startedAt = new Date().toISOString();
    const ps = await patients(n);
    const t0 = performance.now();
    const peers = await Promise.all(ps.map((p, i) => peer(p, i % 2)));
    const setupMs = performance.now() - t0;
    const c = blank();
    const before = await both();
    const lag = monitorEventLoopDelay({ resolution: 10 });
    lag.enable();
    const ms = await drive(peers, LEVEL_MS, () => c);
    lag.disable();
    const after = await both();
    for (const p of peers) await finish(p);
    const file = writeResult({
      engine: 'websocket', name: `levels-${n}`, startedAt, sampleCount: c.sent,
      config: { scenario: 'levels', connections: n, instances: 2, store: 'redis', fps: 10, framesPerBatch: 5, durationMs: LEVEL_MS, monitors: Math.min(n, MAX_MONITORS) },
      metrics: { ...view(c, ms, n), setupMs: Math.round(setupMs), generatorLoopDelayP99Ms: Math.round(lag.percentile(99) / 1e4) / 100, serverCpuCores: after.map((a, i) => Math.round(((a.cpuSeconds! - before[i]!.cpuSeconds!) / (ms / 1000)) * 100) / 100), serverLoopLagP99Ms: after.map((a) => a.eventLoopLagP99Ms) },
      latency: latencyOf(c), memory: { serverRssMbBefore: before.map((b) => b.rssMb), serverRssMbAfter: after.map((a) => a.rssMb) }, limitations: LIMITS,
    });
    console.log(n, JSON.stringify(view(c, ms, n)), JSON.stringify(latencyOf(c).ackRtt), JSON.stringify(latencyOf(c).metricsAcrossInstances), file);
    if (errors(c) / c.sent > 0.01 || (stats(c.rtt)?.p95Ms ?? 1e9) > 500) { console.log('중단 기준 도달'); break; }
  }
}

async function soak(minutes: number) {
  const n = Number(process.env.BENCH_CONNECTIONS ?? 25);
  const startedAt = new Date().toISOString();
  const peers = await Promise.all((await patients(n)).map((p, i) => peer(p, i % 2)));
  const all: Collected[] = [];
  let cur = blank();
  const rows: Record<string, unknown>[] = [];
  const t0 = performance.now();
  const sample = async () => {
    const c = cur;
    cur = blank();
    all.push(c);
    const m = await both();
    rows.push({ minute: Math.round((performance.now() - t0) / 6000) / 10, accepted: c.accepted, errors: errors(c), ackP95Ms: stats(c.rtt)?.p95Ms ?? null, acrossP95Ms: stats(c.cross)?.p95Ms ?? null, rssMb: m.map((x) => x.rssMb), heapUsedMb: m.map((x) => x.heapUsedMb) });
    console.log(JSON.stringify(rows.at(-1)));
  };
  const timer = setInterval(() => void sample(), 60_000);
  const ms = await drive(peers, minutes * 60_000, () => cur);
  clearInterval(timer);
  await sample();
  const sum = all.reduce((a, c) => {
    for (const k of ['rtt', 'server', 'cross', 'same'] as const) for (const x of c[k]) a[k].push(x);
    a.sent += c.sent; a.accepted += c.accepted; a.timeouts += c.timeouts;
    for (const [k, v] of Object.entries(c.rejected)) a.rejected[k] = (a.rejected[k] ?? 0) + v;
    return a;
  }, blank());
  for (const p of peers) await finish(p);
  await sleep(5000);
  const end = await both();
  console.log(writeResult({
    engine: 'websocket', name: `soak-${n}-${minutes}min${WITH ? `-with-${process.env.BENCH_ALONGSIDE_TAG ?? 'llm'}` : ''}`, startedAt, sampleCount: sum.sent,
    config: { scenario: 'soak', connections: n, instances: 2, store: 'redis', fps: 10, framesPerBatch: 5, minutes, alongside: WITH ?? null },
    metrics: { ...view(sum, ms, n), actualMinutes: Math.round(ms / 600) / 100, perMinute: rows, stillConnected: peers.length },
    latency: latencyOf(sum), memory: { rssMbFirstMinute: rows[0]!.rssMb, rssMbLastMinute: rows.at(-1)!.rssMb, rssMbAfterDisconnect: end.map((e) => e.rssMb) }, limitations: LIMITS,
  }));
}

async function faults() {
  const startedAt = new Date().toISOString();
  const out: Record<string, unknown> = {};
  const [x] = [frames(0)];
  const ps = await patients(6);
  const rounds = 20;
  const since = async (f: () => Promise<unknown>, done: () => boolean | Promise<boolean>, max = 10_000) => {
    const at = performance.now();
    await f();
    const ok = await waitFor(done, max, 5);
    return ok ? performance.now() - at : null;
  };
  const collect = (v: (number | null)[]) => ({ attempts: v.length, succeeded: v.filter((a) => a !== null).length, latency: stats(v.filter((a) => a !== null)) });

  // 인수: B에서 넘겨받은 뒤 A의 이전 세대 Batch가 거부될 때까지
  const take: (number | null)[] = [];
  let staleAccepted = 0;
  for (let i = 0; i < rounds; i++) {
    const a = await peer(ps[0]!, 0);
    const b = (await connect(servers[1]!.base, { ticket: await ticket(ps[0]!.c) })).socket;
    await subscribe(b, a.id);
    let seq = 0;
    take.push(await since(async () => { const g = await acquire(b, a.id, true); if (g.data?.sessionGeneration !== a.gen + 1) throw new Error('takeover'); }, async () => {
      const r = await emit(a.socket, 'live:frame-batch', batchPayload(a.id, a.gen, a.epoch, ++seq, frames(seq)));
      if (r.status === 'ACCEPTED') staleAccepted++;
      return r.status === 'REJECTED';
    }));
    b.close();
    await finish(a);
  }
  out.takeover = { ...collect(take), staleBatchesAcceptedBeforeFence: staleAccepted };

  // 동의 철회: A에 요청 → B에 붙은 Writer가 끊길 때까지
  const revoke: (number | null)[] = [];
  for (let i = 0; i < rounds; i++) {
    const p = await peer(ps[1]!, 1);
    revoke.push(await since(() => p.c.post('/patients/me/consents/LIVE_REMOTE_ANALYSIS/revoke'), () => !p.socket.connected));
    p.socket.close();
    await p.c.post(`/pose-sessions/${p.motionId}/cancel`, {});
    await grantAll(p.c, ['LIVE_REMOTE_ANALYSIS']);
  }
  out.consentRevocation = collect(revoke);

  // 로그아웃: A에 요청 → B의 Socket이 끊길 때까지
  const logout: (number | null)[] = [];
  for (let i = 0; i < rounds; i++) {
    const c = await remoteClient(servers[0]!.base, ps[2]!.email);
    const s = (await connect(servers[1]!.base, { ticket: await ticket(c) })).socket;
    logout.push(await since(() => c.post('/auth/logout'), () => !s.connected));
    s.close();
  }
  out.logout = collect(logout);

  // Redis 끊김 5초: 그동안의 Batch 결과와, 복구 뒤 다시 저장·전송되기까지
  {
    const p = await peer(ps[3]!, 0);
    const mon = (await connect(servers[1]!.base, { ticket: await ticket(therapist) })).socket;
    await subscribe(mon, p.id);
    let lastT = 0; // 치료사 화면이 받은 가장 새 프레임 시각(끊긴 동안 쌓였다가 늦게 온 이벤트와 구분)
    mon.on('live:metrics', (e: LiveMetricsEvent) => { lastT = Math.max(lastT, e.points.at(-1)?.t ?? 0); });
    const during: Record<string, number> = {};
    let seq = 0;
    let seqBase = 0; // 새 Writer 세대는 Batch 번호를 1부터 다시 센다
    let leaseLost = 0;
    const send = async (into: Record<string, number>) => {
      const k = seq++;
      const r = await emit(p.socket, 'live:frame-batch', batchPayload(p.id, p.gen, p.epoch, k + 1 - seqBase, frames(k)), 2000).then((a) => (a.status === 'ACCEPTED' ? 'ACCEPTED' : (a.errorCode ?? a.status)), () => (p.socket.connected ? 'TIMEOUT' : 'DISCONNECTED'));
      into[r] = (into[r] ?? 0) + 1;
      return r;
    };
    for (let i = 0; i < 6; i++) { await send({}); await sleep(500); }
    cutRedis(true);
    const cutAt = performance.now();
    while (performance.now() - cutAt < 5000) { await send(during); await sleep(500); }
    const ticketDuring = await p.c.post('/live-analysis/socket-ticket').then((r) => r.status, () => 'ERROR');
    const restoreT = 1000 + seq * 500; // 복구 뒤에 보낸 프레임만 이 시각 이상이다
    cutRedis(false);
    const at = performance.now();
    const after: Record<string, number> = {};
    let recoveredMs: number | null = null;
    let usable = p;
    while (performance.now() - at < 30_000) {
      const g0 = usable.socket.connected && Object.keys(after).some((k) => k.startsWith('WRITER_LEASE')) ? await acquire(usable.socket, p.id, true).catch(() => null) : null;
      if (g0?.data) { p.gen = g0.data.sessionGeneration; p.epoch = g0.data.streamEpoch; seqBase = seq; for (const k of Object.keys(after)) if (k.startsWith('WRITER_LEASE')) { leaseLost += after[k]!; delete after[k]; } }
      if (!usable.socket.connected) {
        // 화면과 같은 방식: 새 Ticket으로 다시 연결하고 인수
        try {
          const s = (await connect(servers[0]!.base, { ticket: await ticket(p.c) })).socket;
          await subscribe(s, p.id);
          const g = await acquire(s, p.id, true);
          if (g.data) { usable = { ...p, socket: s, gen: g.data.sessionGeneration, epoch: g.data.streamEpoch }; p.socket = s; p.gen = usable.gen; p.epoch = usable.epoch; seqBase = seq; }
        } catch { /* 아직 복구 전 */ }
      } else await send(after);
      if (lastT >= restoreT || !mon.connected) { recoveredMs = performance.now() - at; break; }
      await sleep(200);
    }
    out.redisOutage5s = { batchesDuring: during, socketTicketStatusDuring: ticketDuring, batchesAfter: after, leaseRejectionsBeforeReacquire: leaseLost, monitorStillConnected: mon.connected, monitorReceivingAgainMs: recoveredMs === null ? null : Math.round(recoveredMs), writerStillConnected: p.socket.connected };
    p.socket.close(); mon.close();
  }

  // 서버 A 강제 종료 → B로 다시 연결해 이어 보내기 → A 재시작
  {
    const group = await Promise.all(ps.slice(3, 6).map((p) => peer(p, 0)));
    for (const p of group) for (let k = 0; k < 8; k++) await emit(p.socket, 'live:frame-batch', batchPayload(p.id, p.gen, p.epoch, k + 1, frames(k)));
    const at = performance.now();
    servers[0]!.proc.kill('SIGKILL');
    const back = await Promise.all(group.map(async (p) => {
      await waitFor(() => !p.socket.connected, 20_000, 5);
      const lost = performance.now() - at;
      const c = new (Object.getPrototypeOf(p.c).constructor as new (a: unknown) => Client)({ getHttpServer: () => servers[1]!.base });
      c.jar = p.c.jar;
      const s = (await connect(servers[1]!.base, { ticket: await ticket(c) })).socket;
      const snap = await subscribe(s, p.id);
      const g = await acquire(s, p.id, true);
      const r = await emit(s, 'live:frame-batch', batchPayload(p.id, g.data!.sessionGeneration, g.data!.streamEpoch, g.data!.nextSequenceNumber, x!));
      s.close();
      return { lost, resumed: performance.now() - at, status: r.status, generation: g.data!.sessionGeneration, stateVersionKept: (snap.data?.snapshot.stateVersion ?? 0) > 0 };
    }));
    const t1 = performance.now();
    servers[0] = await startServer(PORTS[0], serverEnv(0));
    out.instanceKill = { sessions: back.length, resumedOnOther: back.filter((b) => b.status === 'ACCEPTED').length, snapshotKept: back.filter((b) => b.stateVersionKept).length, detect: stats(back.map((b) => b.lost)), resume: stats(back.map((b) => b.resumed)), restartMs: Math.round(performance.now() - t1) };
  }
  console.log(JSON.stringify(out, null, 1));
  console.log(writeResult({ engine: 'websocket', name: 'faults', startedAt, sampleCount: rounds * 3 + 4, config: { scenario: 'faults', instances: 2, store: 'redis', rounds, redisOutageMs: 5000 }, metrics: out, limitations: [...LIMITS, 'Redis 장애는 서버와 Redis 사이 TCP 중계기를 끊어 만들었다. Redis 프로세스 자체의 재시작·데이터 손실은 다루지 않았다.'] }));
}

try {
  if (mode === 'levels') await levels();
  else if (mode === 'soak') await soak(Number(arg ?? 10));
  else if (mode === 'faults') await faults();
  else throw new Error(mode);
} finally {
  for (const s of servers) await s.stop();
  proxy.close();
  for (const s of pipes) s.destroy();
  await prisma.$disconnect();
}
process.exit(0);
