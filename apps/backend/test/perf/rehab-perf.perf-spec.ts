import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { addDays, toDbDate } from '../../src/common/time/dates.js';
import { hashPassword } from '../../src/auth/services/password.service.js';
import { Client, createApp, PASSWORD, setTestEnv, type TestApp } from '../auth/helpers.js';

setTestEnv({ APP_FIXED_NOW: '2027-01-13T03:00:00.000Z' });

/**
 * 합성 데이터 기반 성능 측정(테스트 DB 전용). 결과는 개발 PC 기준이며 운영 성능 보장이 아니다.
 * - 규모: 기관 2곳 × 환자 600명(합 1,200), 치료사 10명/기관, 진행 중 계획 300개/기관, 일정 41일치, 과거 수행 세션·기록 수천 건
 * - 측정: 엔드포인트별 30회 순차 호출 평균·p95(ms), 요청 1회당 DB 쿼리 수(pg Client.query 호출 수, 인증·세션 검증 쿼리 포함)
 * - 대량 적재 직후에는 ANALYZE 전/후를 함께 기록한다(통계 미갱신 시 실행 계획 차이 확인).
 */
const PATIENTS_PER_ORG = 600;
const THERAPISTS_PER_ORG = 10;
const PLANS_PER_ORG = 300;
const RUNS = 30;
const TODAY = '2027-01-13';

let queries = 0;
const original = Reflect.get(pg.Client.prototype, 'query') as (...a: unknown[]) => unknown;
(pg.Client.prototype as unknown as { query: (...a: unknown[]) => unknown }).query = function (this: pg.Client, ...args: unknown[]) {
  queries++;
  return original.apply(this, args);
};

describe('성능 측정(합성 데이터)', () => {
  let t: TestApp;
  const counts: Record<string, number> = {};
  const results: Array<{ endpoint: string; avgMs: number; p95Ms: number; maxMs: number; queriesPerRequest: number }> = [];

  async function seedOrg(label: string) {
    const p = t.prisma;
    const org = await p.organization.create({ data: { name: `Perf ${label}`, slug: `perf-${label}-${randomUUID().slice(0, 6)}`, isDemo: true } });
    const hash = await hashPassword(PASSWORD);
    const mkUser = (role: string, i: number) => ({ id: randomUUID(), email: `perf-${label}-${role}-${i}-${randomUUID().slice(0, 4)}@example.test`, displayName: `${role} ${i}`, passwordHash: hash, status: 'ACTIVE' as const });
    const tUsers = Array.from({ length: THERAPISTS_PER_ORG }, (_, i) => mkUser('t', i));
    const pUsers = Array.from({ length: PATIENTS_PER_ORG }, (_, i) => mkUser('p', i));
    const aUser = mkUser('a', 0);
    await p.user.createMany({ data: [...tUsers, ...pUsers, aUser] });
    const tm = tUsers.map((u) => ({ id: randomUUID(), organizationId: org.id, userId: u.id, role: 'THERAPIST' as const, status: 'ACTIVE' as const }));
    const pm = pUsers.map((u) => ({ id: randomUUID(), organizationId: org.id, userId: u.id, role: 'PATIENT' as const, status: 'ACTIVE' as const }));
    await p.membership.createMany({ data: [...tm, ...pm, { organizationId: org.id, userId: aUser.id, role: 'ADMIN', status: 'ACTIVE' }] });
    const therapists = tm.map((m, i) => ({ id: randomUUID(), organizationId: org.id, membershipId: m.id, therapistCode: `T-${label}-${i}`, displayName: `치료사 ${i}` }));
    await p.therapist.createMany({ data: therapists });
    const patients = pm.map((m, i) => ({ id: randomUUID(), organizationId: org.id, membershipId: m.id, patientCode: `P-${label}-${String(i).padStart(4, '0')}`, displayName: `환자 ${i}` }));
    await p.patient.createMany({ data: patients });
    await p.careAssignment.createMany({ data: patients.map((pt, i) => ({ organizationId: org.id, patientId: pt.id, therapistId: therapists[i % THERAPISTS_PER_ORG]!.id })) });
    const head = await p.exercise.create({ data: { organizationId: org.id, code: `PERF_${label.toUpperCase()}`, title: '성능 운동', category: 'STRENGTHENING', bodyRegion: 'KNEE', status: 'PUBLISHED', latestPublishedVersion: 1 } });
    const ver = await p.exerciseTemplate.create({ data: { organizationId: org.id, exerciseId: head.id, createdByUserId: tUsers[0]!.id, exerciseCode: head.code, name: head.title, category: 'STRENGTHENING', analysisType: 'REPETITION_COUNT', requiredLandmarks: [], analysisConfig: {}, versionStatus: 'PUBLISHED', publishedAt: new Date() } });
    const start = addDays(TODAY, -20);
    const end = addDays(TODAY, 20);
    const plans = patients.slice(0, PLANS_PER_ORG).map((pt, i) => ({ id: randomUUID(), organizationId: org.id, patientId: pt.id, therapistId: therapists[i % THERAPISTS_PER_ORG]!.id, title: `계획 ${i}`, status: 'ACTIVE' as const, startDate: toDbDate(start), endDate: toDbDate(end), activatedAt: new Date('2026-12-24T00:00:00Z') }));
    await p.rehabPlan.createMany({ data: plans });
    const items = plans.map((pl) => ({ id: randomUUID(), organizationId: org.id, rehabPlanId: pl.id, exerciseTemplateId: ver.id, sortOrder: 0, targetType: 'REPETITION' as const, targetSets: 2, targetRepetitions: 10, scheduleDays: [1, 2, 3, 4, 5, 6, 7], analysisConfigSnapshot: {} }));
    await p.rehabPlanItem.createMany({ data: items });
    const versions = plans.map((pl, i) => ({
      id: randomUUID(),
      organizationId: org.id,
      rehabPlanId: pl.id,
      version: 1,
      createdByMembershipId: tm[0]!.id,
      snapshot: { title: pl.title, startDate: start, endDate: end, exercises: [{ itemId: items[i]!.id, orderIndex: 0, exerciseVersionId: ver.id, title: '성능 운동', targetType: 'REPETITION', targetSets: 2, targetRepetitions: 10, targetDurationSeconds: null, restDurationSeconds: null, scheduleDays: [1, 2, 3, 4, 5, 6, 7], therapistInstruction: null }] },
    }));
    await p.rehabPlanVersion.createMany({ data: versions });
    const schedules: Array<Record<string, unknown>> = [];
    const sessions: Array<Record<string, unknown>> = [];
    const perfs: Array<Record<string, unknown>> = [];
    plans.forEach((pl, i) => {
      for (let d = 0; d <= 40; d++) {
        const date = addDays(start, d);
        const past = date < TODAY;
        const done = past && d % 5 !== 3;
        const sid = randomUUID();
        schedules.push({ id: sid, organizationId: org.id, patientId: pl.patientId, rehabPlanId: pl.id, rehabPlanVersionId: versions[i]!.id, scheduledDate: toDbDate(date), timezone: 'Asia/Seoul', status: done ? 'COMPLETED' : 'SCHEDULED', completedAt: done ? new Date(`${date}T02:00:00Z`) : null });
        if (done && d % 2 === 0) {
          const sessId = randomUUID();
          sessions.push({ id: sessId, organizationId: org.id, patientId: pl.patientId, rehabPlanId: pl.id, rehabPlanVersionId: versions[i]!.id, exerciseScheduleId: sid, status: 'COMPLETED', startedAt: new Date(`${date}T01:00:00Z`), endedAt: new Date(`${date}T01:20:00Z`), clientRequestId: `perf-${sessId}` });
          perfs.push({ organizationId: org.id, exerciseSessionId: sessId, rehabPlanId: pl.id, rehabPlanItemId: items[i]!.id, exerciseVersionId: ver.id, targetTypeSnapshot: 'REPETITION', targetSetsSnapshot: 2, targetRepetitionsSnapshot: 10, completedSets: 2, completedRepetitions: 10, completionStatus: 'COMPLETED', clientRequestId: `perf-${sessId}-0` });
        }
      }
    });
    for (let i = 0; i < schedules.length; i += 5000) await p.exerciseSchedule.createMany({ data: schedules.slice(i, i + 5000) as never });
    for (let i = 0; i < sessions.length; i += 5000) await p.exerciseSession.createMany({ data: sessions.slice(i, i + 5000) as never });
    for (let i = 0; i < perfs.length; i += 5000) await p.exercisePerformance.createMany({ data: perfs.slice(i, i + 5000) as never });
    await p.patientCheckIn.createMany({ data: patients.slice(0, PLANS_PER_ORG).map((pt, i) => ({ organizationId: org.id, patientId: pt.id, discomfortScore: i % 10, recordedAt: new Date('2027-01-12T02:00:00Z'), clientRequestId: `perf-ci-${pt.id}` })) });
    return { org, therapistEmail: tUsers[0]!.email, adminEmail: aUser.email, patientEmail: pUsers[0]!.email, patientId: patients[0]!.id, planId: plans[0]!.id, schedules: schedules.length, sessions: sessions.length, perfs: perfs.length };
  }

  async function measure(c: Client, endpoint: string, path: string) {
    const times: number[] = [];
    let q = 0;
    for (let i = 0; i < RUNS; i++) {
      const before = queries;
      const t0 = performance.now();
      const r = await c.get(path);
      times.push(performance.now() - t0);
      q += queries - before;
      expect(r.status).toBe(200);
    }
    times.sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    results.push({ endpoint, avgMs: +avg.toFixed(1), p95Ms: +times[Math.ceil(times.length * 0.95) - 1]!.toFixed(1), maxMs: +times[times.length - 1]!.toFixed(1), queriesPerRequest: +(q / RUNS).toFixed(1) });
  }

  beforeAll(async () => {
    t = await createApp();
  }, 600_000);
  afterAll(async () => {
    const out = { measuredAt: new Date().toISOString(), environment: { node: process.version, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model, cpus: os.cpus().length, memoryGb: Math.round(os.totalmem() / 1e9), database: 'PostgreSQL (local, remove_test)', runsPerEndpoint: RUNS, note: '앱·DB 동일 PC, 순차 호출(동시성 없음), 인증 가드·세션 검증 포함' }, counts, results };
    const file = path.resolve(import.meta.dirname, '..', '..', 'test-results', 'rehab-perf.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 2));
    await t.close();
  });

  it('합성 데이터 생성 후 주요 API 응답 시간·쿼리 수 측정', async () => {
    const A = await seedOrg('a');
    await seedOrg('b'); // 다른 기관 데이터(격리·통계 규모용)
    for (const [k, model] of Object.entries({ organizations: t.prisma.organization, patients: t.prisma.patient, rehabPlans: t.prisma.rehabPlan, exerciseSchedules: t.prisma.exerciseSchedule, exerciseSessions: t.prisma.exerciseSession, exercisePerformances: t.prisma.exercisePerformance, patientCheckIns: t.prisma.patientCheckIn })) {
      counts[k] = await (model as { count: () => Promise<number> }).count();
    }
    const therapist = new Client(t.app);
    expect((await therapist.login(A.therapistEmail)).status).toBe(200);
    const admin = new Client(t.app);
    expect((await admin.login(A.adminEmail)).status).toBe(200);
    const patient = new Client(t.app);
    expect((await patient.login(A.patientEmail)).status).toBe(200);

    await measure(therapist, '[기준] GET /auth/me (인증·세션 검증만)', '/auth/me');
    // 변경 전후 비교: 대량 적재 직후(통계 미갱신) vs ANALYZE 이후 — 플래너 통계가 실행 계획에 미치는 영향
    await measure(therapist, '[ANALYZE 전] GET /patients (치료사)', '/patients?limit=20');
    await t.prisma.$executeRawUnsafe('ANALYZE');
    await measure(therapist, 'GET /patients (치료사, 담당 60명 중 20건)', '/patients?limit=20');
    await measure(therapist, 'GET /patients?search=0012 (치료사 검색)', '/patients?search=0012');
    await measure(admin, 'GET /patients (관리자, 600명 중 20건)', '/patients?limit=20&page=5');
    await measure(therapist, 'GET /patients/:id (임상 상세)', `/patients/${A.patientId}`);
    await measure(therapist, 'GET /patients/:id/timeline', `/patients/${A.patientId}/timeline?limit=30`);
    await measure(therapist, 'GET /rehab-plans/:id (프로그램 상세)', `/rehab-plans/${A.planId}`);
    await measure(patient, 'GET /patients/me/schedules (14일)', '/patients/me/schedules');
    await measure(patient, 'GET /patients/me/schedules/today', '/patients/me/schedules/today');
    await measure(patient, 'GET /patients/me/progress (30일 이행률)', '/patients/me/progress');
    await measure(therapist, 'GET /therapists/me/dashboard (담당 60명 집계)', '/therapists/me/dashboard');
    await measure(admin, 'GET /organizations/:id/operational-summary', `/organizations/${A.org.id}/operational-summary`);
  }, 900_000);
});
