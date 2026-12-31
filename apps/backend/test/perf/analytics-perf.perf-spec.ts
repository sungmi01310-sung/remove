import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { type AgentApp, createAgentApp, daysAgo, setAgentEnv, world, type World } from '../agent/helpers.js';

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
    await t.prisma.$executeRaw`WITH u AS (INSERT INTO users (id, email, display_name, password_hash, status, updated_at) SELECT gen_random_uuid(), 'perf-' || g || '@example.test', '환자 ' || g, 'x', 'ACTIVE', now() FROM generate_series(1, ${PATIENTS - 1}) g RETURNING id, email),
      m AS (INSERT INTO memberships (id, organization_id, user_id, role, status, updated_at) SELECT gen_random_uuid(), ${w.a.id}::uuid, id, 'PATIENT', 'ACTIVE', now() FROM u RETURNING id)
      INSERT INTO patients (id, organization_id, membership_id, patient_code, display_name, updated_at) SELECT gen_random_uuid(), ${w.a.id}::uuid, id, 'PF-' || row_number() OVER (), '환자', now() FROM m`;
    await t.prisma.$executeRaw`INSERT INTO care_assignments (id, organization_id, therapist_id, patient_id, status, updated_at) SELECT gen_random_uuid(), ${w.a.id}::uuid, ${w.m.lead.therapistId}::uuid, id, 'ACTIVE', now() FROM patients WHERE patient_code LIKE 'PF-%' ORDER BY patient_code LIMIT 19`;
  });
  afterAll(async () => {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), cpu: os.cpus()[0]?.model, memoryGb: Math.round(os.totalmem() / 2 ** 30), node: process.version, runs: RUNS, results: out, plans }, null, 2));
    await t.app.close();
  });

  /** 견본 결과 세 개를 복사해 목표 건수까지 채운다(세션·작업·실행·결과·검토) */
  async function grow(target: number) {
    const have = await t.prisma.analysisResult.count();
    for (let from = have; from < target; from += 10_000) {
      const n = Math.min(10_000, target - from);
      await t.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`CREATE TEMP TABLE plan ON COMMIT DROP AS
            SELECT gen_random_uuid() AS session_id, gen_random_uuid() AS job_id, gen_random_uuid() AS execution_id, gen_random_uuid() AS result_id, src.id AS src_id, src.motion_session_id AS src_session, src.ai_job_id AS src_job, src.execution_id AS src_execution, pt.id AS patient_id,
              now() - ((g * 7919) % 31536000) * interval '1 second' - interval '1 day' AS at, g
            FROM generate_series(${from}::int, ${from + n - 1}::int) g
            JOIN (SELECT *, row_number() OVER (ORDER BY id) - 1 AS k FROM analysis_results WHERE id = ANY(${sample}::uuid[])) src ON src.k = g % 3
            JOIN (SELECT id, row_number() OVER (ORDER BY (id = ${w.m.p1.patientId}::uuid) DESC, id) - 1 AS k FROM patients WHERE organization_id = ${w.a.id}::uuid AND (patient_code LIKE 'PF-%' OR id = ${w.m.p1.patientId}::uuid)) pt ON pt.k = (g / 3) % ${PATIENTS}`;
          const copy = async (table: string, alias: string, over: string, join: string) => {
            const cols = (await tx.$queryRawUnsafe<{ c: string }[]>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' AND is_generated = 'NEVER' ORDER BY ordinal_position`)).map((x) => x.c);
            const set = new Map(over.split(';').map((x) => x.split('=').map((y) => y.trim()) as [string, string]));
            await tx.$executeRawUnsafe(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(',')}) SELECT ${cols.map((c) => set.get(c) ?? `${alias}."${c}"`).join(',')} FROM plan p JOIN ${table} ${alias} ON ${alias}.id = p.${join}`);
          };
          await copy('motion_sessions', 's', "id=p.session_id;patient_id=p.patient_id;started_at=p.at;ended_at=p.at + interval '20 seconds';created_at=p.at;idempotency_key='pf-' || p.g", 'src_session');
          await copy('ai_jobs', 's', "id=p.job_id;patient_id=p.patient_id;motion_session_id=p.session_id;created_at=p.at;started_at=p.at;finished_at=p.at + interval '2 minutes';idempotency_key='pf-' || p.g", 'src_job');
          await copy('ai_executions', 's', "id=p.execution_id;ai_job_id=p.job_id;created_at=p.at;started_at=p.at;finished_at=p.at + interval '2 minutes'", 'src_execution');
          await copy('analysis_results', 's', "id=p.result_id;patient_id=p.patient_id;motion_session_id=p.session_id;ai_job_id=p.job_id;execution_id=p.execution_id;created_at=p.at + interval '2 minutes';time_series_object_key=CASE WHEN s.time_series_object_key IS NULL THEN NULL ELSE 'pf/' || p.g END", 'src_id');
          await tx.$executeRaw`INSERT INTO analysis_result_reviews (id, organization_id, analysis_result_id, reviewer_membership_id, decision, created_at) SELECT gen_random_uuid(), ${w.a.id}::uuid, result_id, ${w.m.lead.membershipId}::uuid, (CASE WHEN g % 20 = 0 THEN 'REJECTED' ELSE 'REVIEWED' END)::"analysis_review_status", at + interval '1 hour' FROM plan WHERE g % 10 <> 0`;
        },
        { timeout: 300_000, maxWait: 60_000 },
      );
    }
    await t.prisma.$executeRawUnsafe('ANALYZE');
  }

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
