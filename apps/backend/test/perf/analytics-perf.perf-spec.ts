import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { type AgentApp, createAgentApp, daysAgo, setAgentEnv, world, type World } from '../agent/helpers.js';
import { addPatients, growResults } from './grow.js';

/**
 * STEP 18 기록 통계 성능(합성 데이터, 테스트 DB 전용, 개발 PC 기준 — 운영 성능 보장이 아니다).
 * - 환자 100명(측정하는 치료사는 20명 담당), 결과는 최근 365일에 고르게. 결과 원문 크기는 계약 예시와 같다.
 * - 규모마다 화면별 API 시간(순차 RUNS회), 요청 1회의 SQL 수와 SQL 대기 시간, 응답 크기
 * - 비교: 원문을 모두 읽어 앱에서 계산하는 방식의 읽기 비용
 * ANALYTICS_SCALES=1000,10000 처럼 규모를 고른다.
 */
const SCALES = (process.env.ANALYTICS_SCALES ?? '1000,10000,100000').split(',').map(Number);
const RUNS = 20;
const PATIENTS = 100;
const OUT = path.resolve(import.meta.dirname, '../../test-results', `analytics-perf-${SCALES.join('-')}.json`);

let queries = 0;
let dbMs = 0;
const original = Reflect.get(pg.Client.prototype, 'query') as (...a: unknown[]) => unknown;
let slowest = { ms: 0, text: '', values: [] as unknown[] };
(pg.Client.prototype as unknown as { query: (...a: unknown[]) => unknown }).query = function (this: pg.Client, ...args: unknown[]) {
  queries += 1;
  const at = performance.now();
  const config = args[0] as { text?: string; values?: unknown[] };
  const done = () => {
    const ms = performance.now() - at;
    dbMs += ms;
    if (ms > slowest.ms && config.text) slowest = { ms, text: config.text, values: config.values ?? (Array.isArray(args[1]) ? args[1] : []) };
  };
  const last = args.at(-1);
  if (typeof last === 'function') args[args.length - 1] = (...a: unknown[]) => (done(), (last as (...x: unknown[]) => unknown)(...a));
  const r = original.apply(this, args);
  if (r instanceof Promise) void r.then(done, () => undefined);
  return r;
};
/** 실행 계획에서 표마다 어떤 방법으로 읽었는지만 모은다 */
interface Node {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Actual Rows': number;
  'Actual Loops': number;
  Plans?: Node[];
}
const scans = (n: Node): string[] => [...(n['Relation Name'] ? [`${n['Node Type']} ${n['Relation Name']}${n['Index Name'] ? ` (${n['Index Name']})` : ''} ${Math.round(n['Actual Rows'] * n['Actual Loops'])}행`] : []), ...(n.Plans ?? []).flatMap(scans)];
const q = (xs: number[], p: number) => {
  const s = xs.toSorted((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! * 10) / 10;
};

describe('기록 통계 성능', () => {
  let t: AgentApp;
  let w: World;
  const out: Record<string, unknown>[] = [];
  const plans: Record<string, unknown>[] = [];
  let sample: string[] = [];
  beforeAll(async () => {
    setAgentEnv();
    t = await createAgentApp();
    w = await world(t);
    const r = w.records.p1;
    sample = [(await r.posture(daysAgo(1))).id, (await r.motion(daysAgo(1))).id, (await r.gait(daysAgo(1))).id];
    // 환자 100명, 앞의 20명은 측정하는 치료사가 담당
    await addPatients(t.prisma, { organizationId: w.a.id, therapistId: w.m.lead.therapistId!, patients: PATIENTS });
  });
  afterAll(async () => {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), cpu: os.cpus()[0]?.model, memoryGb: Math.round(os.totalmem() / 2 ** 30), node: process.version, runs: RUNS, results: out, plans }, null, 2));
    await t.app.close();
  });

  const grow = (target: number) => growResults(t.prisma, { organizationId: w.a.id, membershipId: w.m.lead.membershipId, patientId: w.m.p1.patientId!, patients: PATIENTS, sample }, target);

  it.each(SCALES)('결과 %d건', async (scale) => {
    await grow(scale);
    const p = `/patients/${w.m.p1.patientId}/analytics`;
    const cases: [string, 'lead' | 'admin', string][] = [
      ['치료사 개요(30일)', 'lead', '/analytics/therapist/overview?period=LAST_30_DAYS'],
      ['환자 개요(90일)', 'lead', `${p}/overview?period=LAST_90_DAYS`],
      ['자세(90일)', 'lead', `${p}/posture?period=LAST_90_DAYS`],
      ['자세(전체)', 'lead', `${p}/posture?period=ALL`],
      ['보행(90일)', 'lead', `${p}/gait?period=LAST_90_DAYS`],
      ['데이터 품질(90일)', 'lead', `${p}/data-quality?period=LAST_90_DAYS`],
      ['타임라인(전체, 20건)', 'lead', `${p}/timeline?period=ALL`],
      ['지표 하나(전체, 월별)', 'lead', `${p}/metrics/SHOULDER_TILT_DEG?period=ALL`],
      ['관리자 운영(30일)', 'admin', '/admin/analytics/operations?period=LAST_30_DAYS'],
    ];
    for (const [name, who, url] of cases) {
      const ms: number[] = [];
      const db: number[] = [];
      slowest = { ms: 0, text: '', values: [] };
      let count = 0;
      let bytes = 0;
      for (let i = 0; i < RUNS + 2; i += 1) {
        queries = 0;
        dbMs = 0;
        const at = performance.now();
        const r = await w.c[who].get(url);
        const took = performance.now() - at;
        if (r.status !== 200) throw new Error(`${url} ${r.status} ${r.text}`);
        if (i < 2) continue; // 준비 호출
        ms.push(took);
        db.push(dbMs);
        count = queries;
        bytes = Buffer.byteLength(r.text);
      }
      out.push({ scale, name, p50Ms: q(ms, 0.5), p95Ms: q(ms, 0.95), dbP50Ms: q(db, 0.5), sql: count, responseKb: Math.round(bytes / 102.4) / 10 });
      const heavy = slowest;
      const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
      await client.connect();
      const e = (await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${heavy.text}`, heavy.values)) as { rows: { 'QUERY PLAN': { Plan: Node & { 'Shared Hit Blocks': number; 'Shared Read Blocks': number }; 'Execution Time': number; 'Planning Time': number }[] }[] };
      await client.end();
      const [plan] = e.rows[0]!['QUERY PLAN'];
      plans.push({ scale, name, planningMs: plan!['Planning Time'], executionMs: plan!['Execution Time'], buffers: plan!.Plan['Shared Hit Blocks'] + plan!.Plan['Shared Read Blocks'], scans: [...new Set(scans(plan!.Plan))] });
    }
    // 원문을 모두 읽어 앱에서 계산할 때 읽어야 하는 양(전체 기간 자세)
    const at = performance.now();
    const rows = await t.prisma.analysisResult.findMany({ where: { organizationId: w.a.id, patientId: w.m.p1.patientId!, analysisType: 'POSTURE_ANALYSIS' }, include: { motionSession: true, reviews: true } });
    out.push({ scale, name: '비교: 자세 원문 전부 읽기(전체)', p50Ms: Math.round((performance.now() - at) * 10) / 10, rows: rows.length, responseKb: Math.round(Buffer.byteLength(JSON.stringify(rows)) / 1024), rssMb: Math.round(process.memoryUsage().rss / 2 ** 20) });
  });
});
