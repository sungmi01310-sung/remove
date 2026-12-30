import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import path from 'node:path';
import { LiveAnalysisGateway } from '../../../src/live-analysis/live-analysis.gateway.js';
import { frameBatches, repsAngle } from '../synthetic-motion.js';
import { acquire, as, batchPayload, connect, createPoseApp, emit, grantAll, LIVE_CONSENTS, liveSession, listen, setTestEnv, setupLiveWorld, sleep, subscribe, ticket, type TestApp } from '../helpers.js';

setTestEnv({ POSE_MAX_ACTIVE_SESSIONS_PER_USER: '10', LIVE_MAX_CONNECTIONS_PER_USER: '4', LOG_LEVEL: 'error', ...(process.env.LIVE_STORE ? { LIVE_STORE: process.env.LIVE_STORE, REDIS_URL: process.env.REDIS_TEST_URL ?? '' } : {}) });

/**
 * STEP 13 부하·메모리 측정(자동화 클라이언트 — 실제 사람 사용자가 아님).
 * - 서버와 클라이언트가 같은 Node 프로세스에서 실행된다(이 개발 PC 1대). RTT에는 클라이언트 직렬화·이벤트 루프 경쟁이 포함된다.
 * - 클라이언트 1개 = Writer 1개: 10 fps 촬영을 가정해 5프레임 Batch를 초당 2회 전송(합성 팔꿈치 동작, 33 Landmark).
 * - 단계: 1·5·10·25·50·100. 오류율 > 1% 또는 ACK p95 > 500 ms면 그 단계에서 중단하고 더 높은 단계는 실행하지 않는다.
 * - 결과는 docs/assets/step13/load/에 JSON으로 저장한다(실행한 단계만).
 */
const LEVELS = (process.env.LIVE_LOAD_LEVELS ?? '1,5,10,25,50,100').split(',').map(Number);
const DURATION_MS = Number(process.env.LIVE_LOAD_DURATION_MS ?? 20_000);
const OUT_DIR = path.resolve(import.meta.dirname, '../../../../../docs/assets/step13/load');

const pct = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 100) / 100;
};
const mb = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10;

describe('실시간 분석 부하·메모리 측정', () => {
  let t: TestApp;
  let base: string;
  let w: Awaited<ReturnType<typeof setupLiveWorld>>;
  let gateway: LiveAnalysisGateway;

  beforeAll(async () => {
    t = await createPoseApp();
    base = await listen(t);
    w = await setupLiveWorld(t);
    gateway = t.app.get(LiveAnalysisGateway);
  });
  afterAll(() => t.close());

  async function prepare(n: number) {
    const out: { liveSessionId: string; c: Awaited<ReturnType<typeof as>> }[] = [];
    for (let i = 0; i < n; i++) {
      const m = await w.W.f.member(w.W.o.id, 'PATIENT');
      await w.W.f.assign(w.W.o.id, w.W.t1.therapistId!, m.patientId!);
      const c = await as(t, m.email);
      await grantAll(c, LIVE_CONSENTS);
      const { liveSessionId } = await liveSession(c, w.templateId);
      out.push({ liveSessionId, c });
    }
    return out;
  }

  async function runLevel(n: number) {
    const clients = await prepare(n);
    // Ticket은 30초·1회용 — 준비(로그인·동의·세션 생성)가 길어도 만료되지 않도록 연결 직전에 발급
    const tickets = await Promise.all(clients.map((c) => ticket(c.c)));
    const conns = await Promise.all(clients.map((_, i) => connect(base, { ticket: tickets[i]! })));
    for (let i = 0; i < n; i++) {
      await subscribe(conns[i]!.socket, clients[i]!.liveSessionId);
      await acquire(conns[i]!.socket, clients[i]!.liveSessionId);
    }
    global.gc?.();
    const memBefore = process.memoryUsage();
    const rtts: number[] = [];
    const server: number[] = [];
    let sent = 0;
    let accepted = 0;
    let errors = 0;
    let dropped = 0;
    const batches = frameBatches(repsAngle(100, 2000, 1000), DURATION_MS + 2000, 10, 5);
    const t0 = performance.now();
    await Promise.all(
      conns.map(async (cn, i) => {
        await sleep((i * 500) / n); // 전송 시점 분산
        for (let k = 0; performance.now() - t0 < DURATION_MS && k < batches.length; k++) {
          const start = performance.now();
          sent += 1;
          try {
            const a = await emit<{ serverProcessingMs: number; droppedFrames: number }>(cn.socket, 'live:frame-batch', batchPayload(clients[i]!.liveSessionId, 1, 1, k + 1, batches[k]!), 5000);
            rtts.push(performance.now() - start);
            if (a.status === 'ACCEPTED') {
              accepted += 1;
              server.push(a.data!.serverProcessingMs);
            } else {
              errors += 1;
              if (a.errorCode === 'SERVER_PRESSURE') dropped += 5;
            }
          } catch {
            errors += 1;
          }
          const next = t0 + (i * 500) / n + (k + 1) * 500;
          const wait = next - performance.now();
          if (wait > 0) await sleep(wait);
        }
      }),
    );
    const elapsed = performance.now() - t0;
    const memAfter = process.memoryUsage();
    const runtimesDuring = gateway.runtimes.size;
    for (const cn of conns) cn.socket.close();
    await sleep(500);
    const result = {
      clients: n,
      durationMs: Math.round(elapsed),
      batchesSent: sent,
      batchesAccepted: accepted,
      errors,
      errorRate: sent ? Math.round((errors / sent) * 10000) / 10000 : null,
      framesPerSecondAccepted: Math.round(((accepted * 5) / elapsed) * 1000 * 10) / 10,
      ackRttMs: { p50: pct(rtts, 50), p95: pct(rtts, 95), p99: pct(rtts, 99), max: pct(rtts, 100) },
      serverProcessingMs: { p50: pct(server, 50), p95: pct(server, 95), p99: pct(server, 99) },
      backpressureDroppedFrames: dropped,
      memoryMb: { rssBefore: mb(memBefore.rss), rssAfter: mb(memAfter.rss), heapUsedBefore: mb(memBefore.heapUsed), heapUsedAfter: mb(memAfter.heapUsed) },
      writerRuntimesDuring: runtimesDuring,
      writerRuntimesAfterDisconnect: gateway.runtimes.size,
    };
    return result;
  }

  it('단계별 부하(불안정하면 중단)', async () => {
    const results: Awaited<ReturnType<typeof runLevel>>[] = [];
    let stoppedAt: { clients: number; reason: string } | null = null;
    for (const n of LEVELS) {
      const r = await runLevel(n);
      results.push(r);
      expect(r.writerRuntimesAfterDisconnect).toBe(0); // 연결 종료 후 세션 런타임이 남지 않는다
      if ((r.errorRate ?? 0) > 0.01 || (r.ackRttMs.p95 ?? 0) > 500) {
        stoppedAt = { clients: n, reason: (r.errorRate ?? 0) > 0.01 ? 'ERROR_RATE_ABOVE_1_PERCENT' : 'ACK_P95_ABOVE_500MS' };
        break;
      }
    }
    mkdirSync(OUT_DIR, { recursive: true });
    const report = {
      kind: 'AUTOMATED_SYNTHETIC_CLIENTS',
      note: '자동화 클라이언트(실제 사용자 아님). 서버·클라이언트 동일 프로세스, 단일 PC. 실행한 단계만 기록',
      store: process.env.LIVE_STORE ?? 'memory',
      environment: { node: process.version, platform: process.platform, cpus: cpus().length, cpuModel: cpus()[0]?.model ?? null, totalMemMb: mb(totalmem()), ci: Boolean(process.env.CI) },
      perClient: { fps: 10, framesPerBatch: 5, batchesPerSecond: 2, landmarks: 33 },
      durationPerLevelMs: DURATION_MS,
      stopRule: 'errorRate > 1% 또는 ACK p95 > 500 ms',
      stoppedAt,
      results,
      measuredAt: new Date().toISOString(),
    };
    writeFileSync(path.join(OUT_DIR, `load-${process.env.LIVE_STORE ?? 'memory'}-${process.env.CI ? 'ci' : 'local'}.json`), `${JSON.stringify(report, null, 2)}\n`);
    expect(results.length).toBeGreaterThan(0);
  });

  it('메모리: 10개 연결로 반복 연결·스트리밍·종료 5회 후 런타임 0, Heap 증가 기록', async () => {
    global.gc?.();
    const start = process.memoryUsage().heapUsed;
    const samples: number[] = [];
    for (let round = 0; round < 5; round++) {
      const r = await runLevel(10);
      expect(r.writerRuntimesAfterDisconnect).toBe(0);
      global.gc?.();
      samples.push(mb(process.memoryUsage().heapUsed));
    }
    const report = {
      kind: 'MEMORY_ROUNDS',
      note: '라운드마다 새 환자 10명·새 세션·새 연결(DB 픽스처가 계속 늘어난다 — Prisma 캐시 포함). --expose-gc 사용 여부: ' + Boolean(global.gc),
      heapUsedStartMb: mb(start),
      heapUsedAfterEachRoundMb: samples,
      liveSocketsAfter: gateway.opsStats().connections,
      writerRuntimesAfter: gateway.runtimes.size,
      sessionMetaCacheAfter: (gateway as unknown as { defCache: Map<string, unknown> }).defCache.size,
      measuredAt: new Date().toISOString(),
    };
    writeFileSync(path.join(OUT_DIR, `memory-${process.env.LIVE_STORE ?? 'memory'}-${process.env.CI ? 'ci' : 'local'}.json`), `${JSON.stringify(report, null, 2)}\n`);
    expect(gateway.runtimes.size).toBe(0);
    expect((gateway as unknown as { defCache: Map<string, unknown> }).defCache.size).toBe(0);
  });
});
