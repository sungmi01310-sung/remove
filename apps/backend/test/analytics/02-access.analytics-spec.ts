import type { MeasurementAnalytics, MyAnalyticsOverview, TherapistAnalyticsOverview } from '@remove/shared-types';
import { type AgentApp, createAgentApp, daysAgo, get, publishResult, setAgentEnv, world, type World } from './helpers.js';

let t: AgentApp;
let w: World;
const T = 'SHOULDER_TILT_DEG';
const TABS = ['overview', 'posture', 'motion', 'gait', 'exercise', 'consultations', 'agent-results', 'data-quality', 'timeline', `metrics/${T}`, `compare?metricId=${T}`];

beforeAll(async () => {
  setAgentEnv();
  t = await createAgentApp();
  w = await world(t);
  for (const r of Object.values(w.records)) await r.standard();
});
afterAll(() => t.app.close());

describe('역할·기관·담당 관계', () => {
  it('담당 치료사만 환자 통계를 본다. 비담당·다른 기관은 없는 환자로, 환자·관리자는 역할로 막는다', async () => {
    for (const tab of TABS) {
      const path = `/patients/${w.m.p1.patientId}/analytics/${tab}`;
      expect([tab, (await w.c.lead.get(path)).status]).toEqual([tab, 200]);
      for (const [who, status] of [['other', 404], ['bLead', 404], ['p1', 403], ['p2', 403], ['admin', 403]] as const) {
        const r = await w.c[who].get(path);
        expect([tab, who, r.status]).toEqual([tab, who, status]);
        expect(JSON.stringify(r.body)).not.toMatch(/series|counts/);
      }
    }
  });
  it('치료사 개요는 담당 환자만 세고, 요청에 끼워 넣은 기관·환자는 거부한다', async () => {
    const v = await get<TherapistAnalyticsOverview>(w.c.lead, '/analytics/therapist/overview');
    expect(v.assignedPatients).toBe(1);
    expect(v.recentPatients.map((p) => p.patientId)).toEqual([w.m.p1.patientId]);
    expect((await w.c.lead.get(`/analytics/therapist/overview?organizationId=${w.b.id}`)).status).toBe(400);
    expect((await w.c.p1.get('/analytics/therapist/overview')).status).toBe(403);
  });
  it('담당 관계가 끝나면 바로 볼 수 없고 개요에서도 빠진다', async () => {
    await w.f.assign(w.a.id, w.m.other.therapistId!, w.m.p1.patientId!);
    expect((await w.c.other.get(`/patients/${w.m.p1.patientId}/analytics/overview`)).status).toBe(200);
    expect((await get<TherapistAnalyticsOverview>(w.c.other, '/analytics/therapist/overview')).assignedPatients).toBe(2);
    await t.prisma.careAssignment.updateMany({ where: { therapistId: w.m.other.therapistId!, patientId: w.m.p1.patientId! }, data: { status: 'ENDED', endedAt: new Date() } });
    expect((await w.c.other.get(`/patients/${w.m.p1.patientId}/analytics/overview`)).status).toBe(404);
    expect((await get<TherapistAnalyticsOverview>(w.c.other, '/analytics/therapist/overview')).assignedPatients).toBe(1);
  });
  it('환자는 공개된 본인 결과만 본다. 공개 뒤 검토에서 제외되면 다시 빠진다', async () => {
    const posture = () => get<MeasurementAnalytics>(w.c.p1, '/patients/me/analytics/metrics?source=POSTURE');
    expect((await posture()).series).toEqual([]);
    const mine = await w.records.p1.posture(daysAgo(1), { [T]: 2.5 });
    await publishResult(t.prisma, w.a.id, mine.id, w.m.lead.membershipId);
    const v = await posture();
    expect(v.series.flatMap((s) => s.points.map((p) => p.sourceId))).toEqual(expect.arrayContaining([mine.id]));
    expect(new Set(v.series.flatMap((s) => s.points.map((p) => p.sourceId))).size).toBe(1);
    const o = await get<MyAnalyticsOverview>(w.c.p1, '/patients/me/analytics/overview');
    expect(o.published).toEqual({ POSTURE: 1, MOTION: 0, GAIT: 0 });
    expect(o).not.toHaveProperty('consultations');
    expect((await get<MyAnalyticsOverview>(w.c.p2, '/patients/me/analytics/overview')).published.POSTURE).toBe(0);
    await t.prisma.analysisResultReview.create({ data: { organizationId: w.a.id, analysisResultId: mine.id, reviewerMembershipId: w.m.lead.membershipId, decision: 'REJECTED' } });
    expect((await posture()).series).toEqual([]);
    for (const who of ['lead', 'admin'] as const) expect((await w.c[who].get('/patients/me/analytics/overview')).status).toBe(403);
  });
  it('관리자는 운영 수치만 본다. 환자 식별 정보와 측정값이 없다', async () => {
    for (const p of ['operations', 'ai-jobs', 'model-status']) {
      const r = await w.c.admin.get(`/admin/analytics/${p}?period=ALL`);
      expect(r.status).toBe(200);
      const text = JSON.stringify(r.body);
      for (const secret of [w.m.p1.patientId!, w.m.p2.patientId!, w.m.lead.therapistId!, '테스트 환자', T, '뻐근']) expect(text).not.toContain(secret);
      expect((await w.c.lead.get(`/admin/analytics/${p}`)).status).toBe(403);
      expect((await w.c.p1.get(`/admin/analytics/${p}`)).status).toBe(403);
    }
  });
  it('로그인하지 않으면 401', async () => {
    const { Client } = await import('../agent/helpers.js');
    expect((await new Client(t.app).get(`/patients/${w.m.p1.patientId}/analytics/overview`)).status).toBe(401);
  });
});

describe('요청 검증', () => {
  const bad = ['period=YEAR', 'period=CUSTOM', 'period=CUSTOM&from=2026-02-30&to=2026-03-01', 'period=CUSTOM&from=2026-05-02&to=2026-05-01', 'period=CUSTOM&from=2099-01-01&to=2099-01-02', 'period=CUSTOM&from=2015-01-01&to=2026-01-01', 'sort=value', "period=ALL'%20OR%201=1"];
  it.each(bad)('%s → 400', async (q) => {
    expect((await w.c.lead.get(`/patients/${w.m.p1.patientId}/analytics/posture?${q}`)).status).toBe(400);
  });
  it('모르는 지표·잘못된 커서·한도 초과', async () => {
    const p = `/patients/${w.m.p1.patientId}/analytics`;
    expect((await w.c.lead.get(`${p}/metrics/HEALTH_SCORE`)).status).toBe(404);
    expect((await w.c.lead.get(`${p}/compare?metricId=x;DROP`)).status).toBe(400);
    expect((await w.c.lead.get(`${p}/timeline?cursor=zzz`)).status).toBe(400);
    expect((await w.c.lead.get(`${p}/timeline?limit=500`)).status).toBe(400);
    expect((await w.c.lead.get('/patients/not-a-uuid/analytics/overview')).status).toBe(400);
  });
  it('조회해도 AI 작업이 생기지 않는다', async () => {
    const before = [await t.prisma.aIJob.count(), await t.prisma.agentRun.count(), await t.prisma.analysisResult.count()];
    for (const tab of TABS) await w.c.lead.get(`/patients/${w.m.p1.patientId}/analytics/${tab}`);
    expect([await t.prisma.aIJob.count(), await t.prisma.agentRun.count(), await t.prisma.analysisResult.count()]).toEqual(before);
  });
});
