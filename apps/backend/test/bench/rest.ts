/**
 * STEP 20 REST API 부하 — 서버는 별도 프로세스(dist/main.js), 부하는 이 프로세스(Node fetch, Keep-Alive).
 *
 *   TEST_DATABASE_URL=…_test BENCH_REDIS_URL=… node --import tsx test/bench/rest.ts [동시 수 목록=1,10,25,50] [결과 건수=10000]
 *
 * 닫힌 방식(closed loop): 동시 수만큼의 작업자가 응답을 받는 즉시 다음 요청을 보낸다. 끝점마다 BENCH_MS(기본 6초).
 * 읽기 API만 잰다. 결과 수가 응답에 영향을 주므로 합성 결과를 미리 채운다. 응답 본문은 저장하지 않는다.
 */
import type { TestApp } from '../auth/helpers.js';
import { truncateAll } from '../database/test-db.js';
import { daysAgo, world, type AgentApp } from '../agent/helpers.js';
import { addPatients, growResults } from '../perf/grow.js';
import { prismaClient, remoteClient, startServer, stats, writeResult } from './common.js';

const LEVELS = (process.argv[2] ?? '1,10,25,50').split(',').map(Number);
const SCALE = Number(process.argv[3] ?? 10_000);
const MS = Number(process.env.BENCH_MS ?? 6000);
const prisma = prismaClient();
await truncateAll(prisma);
const server = await startServer(14203, { LIVE_STORE: 'memory', REDIS_URL: process.env.BENCH_REDIS_URL!, KNOWLEDGE_ENABLED: 'false' });
try {
  const proxy = { prisma, app: { getHttpServer: () => server.base } } as unknown as TestApp;
  const w = await world(proxy as AgentApp);
  const r = w.records.p1;
  const sample = [(await r.posture(daysAgo(1))).id, (await r.motion(daysAgo(1))).id, (await r.gait(daysAgo(1))).id];
  await addPatients(prisma, { organizationId: w.a.id, therapistId: w.m.lead.therapistId!, patients: 100 });
  await growResults(prisma, { organizationId: w.a.id, membershipId: w.m.lead.membershipId, patientId: w.m.p1.patientId!, patients: 100, sample }, SCALE);
  const pid = w.m.p1.patientId!;
  const lead = await remoteClient(server.base, w.m.lead.email);
  const cookie = [...lead.jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
  const endpoints: [string, string][] = [
    ['health', '/health/live'],
    ['me', '/auth/me'],
    ['patients', '/patients?limit=20'],
    ['therapist-overview', '/analytics/therapist/overview?period=LAST_30_DAYS'],
    ['patient-overview', `/patients/${pid}/analytics/overview?period=LAST_90_DAYS`],
    ['timeline', `/patients/${pid}/analytics/timeline?period=ALL`],
    ['reports', '/reports?page=1&pageSize=20'],
  ];
  for (const [name, url] of endpoints) {
    const first = await fetch(`${server.base}/api/v1${url}`, { headers: { cookie } });
    if (!first.ok) throw new Error(`${name} ${first.status} ${await first.text()}`);
    await first.text();
    for (const c of LEVELS) {
      const startedAt = new Date().toISOString();
      const before = await server.metrics();
      const ms: number[] = [];
      const bad: Record<string, number> = {};
      let bytes = 0;
      const t0 = performance.now();
      await Promise.all(Array.from({ length: c }, async () => {
        while (performance.now() - t0 < MS) {
          const at = performance.now();
          try {
            const res = await fetch(`${server.base}/api/v1${url}`, { headers: { cookie }, signal: AbortSignal.timeout(10_000) });
            bytes += (await res.arrayBuffer()).byteLength;
            if (res.ok) ms.push(performance.now() - at);
            else bad[res.status] = (bad[res.status] ?? 0) + 1;
          } catch (e) { const k = (e as Error).name; bad[k] = (bad[k] ?? 0) + 1; }
        }
      }));
      const took = performance.now() - t0;
      const after = await server.metrics();
      const failed = Object.values(bad).reduce((a, b) => a + b, 0);
      const metrics = { requests: ms.length + failed, succeeded: ms.length, failed, failures: bad, errorRate: Math.round((failed / (ms.length + failed)) * 1e5) / 1e5, requestsPerSecond: Math.round((ms.length / took) * 1e4) / 10, meanResponseBytes: Math.round(bytes / Math.max(1, ms.length)), serverCpuCores: Math.round(((after.cpuSeconds! - before.cpuSeconds!) / (took / 1000)) * 100) / 100, serverLoopLagP99Ms: after.eventLoopLagP99Ms };
      writeResult({ engine: 'rest', name: `${name}-c${c}`, startedAt, sampleCount: ms.length + failed, config: { endpoint: name, concurrency: c, durationMs: MS, analysisResults: SCALE, patients: 100, loop: 'closed' }, metrics, latency: { response: stats(ms) }, memory: { serverRssMb: after.rssMb }, limitations: ['서버, 부하 생성기, PostgreSQL이 같은 PC(4코어)에서 실행됐다(loopback). 운영 처리량이 아니다.', '합성 데이터, 읽기 API만 쟀다.'] });
      console.log(name, c, metrics.requestsPerSecond, 'rps', JSON.stringify(stats(ms)), failed ? JSON.stringify(bad) : '');
    }
  }
} finally {
  await server.stop();
  await prisma.$disconnect();
}
process.exit(0);
