import { randomUUID } from 'node:crypto';
import type { Client } from '../auth/helpers.js';
import { as, createApp, createPlan, FIXED_NOW, setTestEnv, todaySchedule, world, type TestApp } from './helpers.js';

setTestEnv({ APP_FIXED_NOW: FIXED_NOW });

/**
 * STEP 06.5 권한 전수 점검: 기관 A 환자 P1(담당 T1)의 모든 리소스에 대해
 * 관계없는 사용자(다른 기관 ADMIN·THERAPIST·PATIENT, 같은 기관 비담당 T2, 다른 환자 P2, ADMIN의 임상 경로)가
 * 직접 API를 호출했을 때 2xx 응답이 하나도 없어야 한다(화면 차단과 무관한 Backend 검증).
 */
describe('권한 전수 점검(직접 API 호출)', () => {
  let t: TestApp;
  let W: Awaited<ReturnType<typeof world>>;
  const R: Record<string, string> = {};

  beforeAll(async () => {
    t = await createApp();
    W = await world(t);
    const t1 = await as(t, W.A.t1.email);
    const plan = await createPlan(t1, W.A.p1.patientId!, [W.A.ex1.versionId], { activate: true });
    R.plan = plan.id;
    R.item = plan.exercises[0]!.id;
    R.assessment = (await t1.post(`/patients/${W.A.p1.patientId}/clinical-assessments`, { assessmentType: 'INITIAL', assessedAt: '2027-01-12', observedMovement: '관찰', therapistNote: 'NOTE-SECRET', visibility: 'PATIENT_VISIBLE' })).body.data.id;
    R.goal = (await t1.post(`/patients/${W.A.p1.patientId}/goals`, { title: '목표' })).body.data.id;
    R.feedback = (await t1.post(`/patients/${W.A.p1.patientId}/feedback`, { content: '내부 FEEDBACK-SECRET', visibility: 'INTERNAL' })).body.data.id;
    R.template = (await t1.post('/rehab-plan-templates', { title: 'T', items: [{ exerciseVersionId: W.A.ex1.versionId, targetRepetitions: 5 }] })).body.data.id;
    const p1 = await as(t, W.A.p1.email);
    const sched = (await todaySchedule(p1)).schedules[0]!;
    R.schedule = sched.id;
    R.session = (await p1.post('/exercise-sessions/start', { exerciseScheduleId: sched.id, clientRequestId: randomUUID() })).body.data.id;
    R.checkIn = (await p1.post('/patients/me/check-ins', { discomfortScore: 3, conditionNote: 'CHECKIN-SECRET', clientRequestId: randomUUID() })).body.data.id;
  }, 120_000);
  afterAll(() => t.close());

  const P = () => W.A.p1.patientId!;
  const reads = () => [
    `/patients/${P()}`,
    `/patients/${P()}/timeline`,
    `/patients/${P()}/assessments`,
    `/patients/${P()}/clinical-assessments`,
    `/clinical-assessments/${R.assessment}`,
    `/patients/${P()}/goals`,
    `/patients/${P()}/rehab-plans`,
    `/rehab-plans/${R.plan}`,
    `/rehab-plans/${R.plan}/versions`,
    `/patients/${P()}/schedules`,
    `/patients/${P()}/exercise-sessions`,
    `/exercise-sessions/${R.session}`,
    `/patients/${P()}/check-ins`,
    `/patients/${P()}/feedback`,
    `/patients/${P()}/progress`,
    `/patients/${P()}/consents`,
    `/patients/${P()}/analyses`,
  ];
  const writes = () => [
    ['post', `/patients/${P()}/clinical-assessments`, { assessmentType: 'INITIAL', assessedAt: '2027-01-12', observedMovement: 'x' }],
    ['patch', `/clinical-assessments/${R.assessment}`, { revision: 0, observedMovement: 'x' }],
    ['post', `/clinical-assessments/${R.assessment}/finalize`, { revision: 0 }],
    ['post', `/patients/${P()}/goals`, { title: 'x' }],
    ['patch', `/rehab-goals/${R.goal}/status`, { revision: 0, status: 'ACHIEVED' }],
    ['post', `/patients/${P()}/rehab-plans`, { title: 'x' }],
    ['patch', `/rehab-plans/${R.plan}`, { revision: 1, title: 'x', changeReason: 'x' }],
    ['post', `/rehab-plans/${R.plan}/pause`, { revision: 1 }],
    ['delete', `/rehab-plans/${R.plan}/exercises/${R.item}?revision=1&changeReason=x`, undefined],
    ['post', `/patients/${P()}/feedback`, { content: 'x' }],
    ['post', `/feedback/${R.feedback}/publish`, { revision: 0 }],
    ['post', `/check-ins/${R.checkIn}/acknowledge`, {}],
    ['post', `/exercise-sessions/${R.session}/performances`, { rehabPlanItemId: R.item, completionStatus: 'COMPLETED', completedRepetitions: 1, clientRequestId: randomUUID() }],
    ['post', `/exercise-sessions/${R.session}/complete`, {}],
    ['post', `/exercise-schedules/${R.schedule}/skip`, {}],
    ['post', `/patients/${P()}/assignments`, { therapistId: W.A.t2.therapistId }],
    ['patch', `/patients/${P()}/status`, { status: 'ON_HOLD' }],
    ['post', `/rehab-plan-templates/${R.template}/archive`, {}],
  ] as Array<['post' | 'patch' | 'delete', string, unknown]>;

  async function sweep(c: Client, label: string, skip: (path: string) => boolean = () => false) {
    const leaks: string[] = [];
    for (const path of reads()) {
      if (skip(path)) continue;
      const r = await c.get(path);
      if (r.status < 300) leaks.push(`GET ${path} → ${r.status}`);
    }
    for (const [m, path, body] of writes()) {
      if (skip(path)) continue;
      const r = m === 'delete' ? await c.del(path) : await c[m](path, body);
      if (r.status < 300) leaks.push(`${m.toUpperCase()} ${path} → ${r.status}`);
    }
    expect({ label, leaks }).toEqual({ label, leaks: [] });
  }

  it('다른 기관 ADMIN·THERAPIST·PATIENT: 모든 읽기·쓰기 거부', async () => {
    await sweep(await as(t, W.B.admin.email), 'B admin');
    await sweep(await as(t, W.B.t1.email), 'B therapist');
    await sweep(await as(t, W.B.p1.email), 'B patient');
  });

  it('같은 기관 비담당 치료사 T2: 모든 읽기·쓰기 거부', async () => {
    await sweep(await as(t, W.A.t2.email), 'A therapist2(비담당)');
  });

  it('같은 기관 다른 환자 P2: 모든 읽기·쓰기 거부', async () => {
    await sweep(await as(t, W.A.p2.email), 'A patient2');
  });

  it('같은 기관 ADMIN: 임상 읽기·쓰기 거부(운영 API 배정·상태·담당 이력만 허용)', async () => {
    const allowedForAdmin = (path: string) => path.endsWith('/assignments') || path.endsWith('/status') || path.endsWith('/timeline');
    await sweep(await as(t, W.A.admin.email), 'A admin', allowedForAdmin);
  });

  it('민감 필드 노출 점검: 환자 응답에 내부 메모·내부 피드백 없음, 관리자 운영 응답에 임상 필드 없음, passwordHash·tokenHash 없음', async () => {
    const p1 = await as(t, W.A.p1.email);
    const patientBodies = await Promise.all(
      [`/patients/${P()}`, `/patients/${P()}/clinical-assessments`, `/clinical-assessments/${R.assessment}`, '/patients/me/feedback', '/patients/me/rehab-plans', `/patients/${P()}/timeline`, '/patients/me/progress'].map(async (p) => JSON.stringify((await p1.get(p)).body)),
    );
    for (const b of patientBodies) expect(b).not.toMatch(/NOTE-SECRET|therapistNote|FEEDBACK-SECRET|passwordHash|tokenHash/);
    const admin = await as(t, W.A.admin.email);
    const adminBodies = await Promise.all([`/patients/${P()}/operational`, '/patients', `/patients/${P()}/timeline`, `/organizations/${W.A.org.id}/operational-summary`, `/patients/${P()}/assignments`].map(async (p) => JSON.stringify((await admin.get(p)).body)));
    for (const b of adminBodies) expect(b).not.toMatch(/NOTE-SECRET|CHECKIN-SECRET|FEEDBACK-SECRET|observedMovement|discomfortScore|completionRate|activePlanCount|lastActivityAt|passwordHash|tokenHash/);
    const t1 = await as(t, W.A.t1.email);
    const therapistBodies = await Promise.all([`/patients/${P()}`, '/patients', `/patients/${P()}/feedback`].map(async (p) => JSON.stringify((await t1.get(p)).body)));
    for (const b of therapistBodies) expect(b).not.toMatch(/passwordHash|tokenHash|email/);
  });

  it('비활성 Membership·비활성 사용자는 STEP 06 API에 접근할 수 없다(401/403)', async () => {
    const c = await as(t, W.A.t1.email);
    expect((await c.get(`/patients/${P()}`)).status).toBe(200);
    await t.prisma.membership.update({ where: { id: W.A.t1.membershipId }, data: { status: 'INACTIVE' } });
    const r = await c.get(`/patients/${P()}`);
    expect([401, 403]).toContain(r.status);
    await t.prisma.membership.update({ where: { id: W.A.t1.membershipId }, data: { status: 'ACTIVE' } });
    const p = await as(t, W.A.p1.email);
    await t.prisma.user.update({ where: { id: W.A.p1.user.id }, data: { status: 'INACTIVE' } });
    expect([401, 403]).toContain((await p.get('/patients/me/schedules/today')).status);
    await t.prisma.user.update({ where: { id: W.A.p1.user.id }, data: { status: 'ACTIVE' } });
  });

  it('CSRF 헤더 없는 STEP 06 변경 요청은 403', async () => {
    const c = await as(t, W.A.t1.email);
    const r = await c.post(`/patients/${P()}/goals`, { title: 'csrf' }, { csrf: null });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('AUTH_CSRF_INVALID');
  });
});
