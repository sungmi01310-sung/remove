import { randomUUID } from 'node:crypto';
import { as, createApp, createPlan, FIXED_NOW, setTestEnv, world, type TestApp } from './helpers.js';

setTestEnv({ APP_FIXED_NOW: FIXED_NOW });

describe('진행률 · 자기보고 · 피드백 · 감사 로그', () => {
  let t: TestApp;
  let W: Awaited<ReturnType<typeof world>>;

  beforeAll(async () => {
    t = await createApp();
    W = await world(t);
  });
  afterAll(() => t.close());

  it('데이터가 없으면 completionRate=null(INSUFFICIENT_DATA) — 0%로 오인하지 않음', async () => {
    const p = await as(t, W.A.p1.email);
    const r = await p.get('/patients/me/progress');
    expect(r.body.data.adherence).toEqual(expect.objectContaining({ eligibleCount: 0, completionRate: null, dataStatus: 'INSUFFICIENT_DATA' }));
  });

  it('완료·부분완료·건너뜀·미수행·미래·취소 구분, 다른 기관·비담당 기록은 집계에 없음', async () => {
    const therapist = await as(t, W.A.t1.email);
    const plan = await createPlan(therapist, W.A.p1.patientId!, [W.A.ex1.versionId], { activate: true });
    // 과거 일정(01-10~01-12)을 직접 추가: 완료·부분완료·미수행 / 미래 하나 취소
    const v = await t.prisma.rehabPlanVersion.findFirstOrThrow({ where: { rehabPlanId: plan.id } });
    const mk = (d: string, status: 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'SCHEDULED' | 'SKIPPED') =>
      t.prisma.exerciseSchedule.create({
        data: {
          organizationId: W.A.org.id,
          patientId: W.A.p1.patientId!,
          rehabPlanId: plan.id,
          rehabPlanVersionId: v.id,
          scheduledDate: new Date(`${d}T00:00:00Z`),
          timezone: 'Asia/Seoul',
          status,
          completedAt: status === 'COMPLETED' || status === 'PARTIALLY_COMPLETED' ? new Date(`${d}T02:00:00Z`) : null,
          skippedAt: status === 'SKIPPED' ? new Date(`${d}T02:00:00Z`) : null,
        },
      });
    await mk('2027-01-09', 'SKIPPED');
    await mk('2027-01-10', 'COMPLETED');
    await mk('2027-01-11', 'PARTIALLY_COMPLETED');
    await mk('2027-01-12', 'SCHEDULED');
    await t.prisma.exerciseSchedule.updateMany({ where: { rehabPlanId: plan.id, scheduledDate: new Date('2027-01-20T00:00:00Z') }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'PLAN_CHANGED' } });
    // 다른 기관 환자 기록(집계에 포함되면 안 됨)
    const tb = await as(t, W.B.t1.email);
    await createPlan(tb, W.B.p1.patientId!, [W.B.ex1.versionId], { activate: true });

    const p = await as(t, W.A.p1.email);
    const a = (await p.get('/patients/me/progress?from=2027-01-09&to=2027-01-24')).body.data.adherence;
    expect(a).toEqual(
      expect.objectContaining({
        completedCount: 1,
        partialCount: 1,
        skippedCount: 1,
        missedCount: 1,
        pendingTodayCount: 1,
        cancelledCount: 1,
        eligibleCount: 4,
        completionRate: 25,
        partialRate: 25,
        dataStatus: 'OK',
      }),
    );
    expect(a.upcomingCount).toBe(10);
    // 기간 필터
    const narrow = (await p.get('/patients/me/progress?from=2027-01-10&to=2027-01-10')).body.data.adherence;
    expect(narrow).toEqual(expect.objectContaining({ eligibleCount: 1, completionRate: 100 }));
    // 치료사 집계는 담당 환자만
    const dash = (await therapist.get('/therapists/me/dashboard')).body.data;
    expect(dash.assignedPatientCount).toBe(1);
    expect(dash.todayScheduleCount).toBe(1);
    const t2 = await as(t, W.A.t2.email);
    expect((await t2.get('/therapists/me/dashboard')).body.data.todayScheduleCount).toBe(0);
    expect((await t2.get(`/patients/${W.A.p1.patientId}/progress`)).status).toBe(404);
  });

  it('오늘은 기관 시간대(Asia/Seoul) 기준 달력 날짜로 계산된다', async () => {
    const p = await as(t, W.A.p1.email);
    const today = (await p.get('/patients/me/schedules/today')).body.data;
    expect(today.date).toBe('2027-01-13');
    expect(today.timezone).toBe('Asia/Seoul');
  });

  describe('자기보고', () => {
    it('정상 기록(자기보고 표시) · 멱등 · 점수 범위 400 · 빈 기록 400', async () => {
      const p = await as(t, W.A.p1.email);
      const key = randomUUID();
      const r = await p.post('/patients/me/check-ins', { discomfortScore: 4, conditionNote: 'NOTE-PRIVATE-TEXT', requestsTherapistReview: true, clientRequestId: key });
      expect(r.status).toBe(201);
      expect(r.body.data.kind).toBe('PATIENT_SELF_REPORT');
      expect((await p.post('/patients/me/check-ins', { discomfortScore: 4, clientRequestId: key })).body.data.id).toBe(r.body.data.id);
      expect((await p.post('/patients/me/check-ins', { discomfortScore: 11, clientRequestId: randomUUID() })).status).toBe(400);
      expect((await p.post('/patients/me/check-ins', { perceivedDifficulty: 0, clientRequestId: randomUUID() })).status).toBe(400);
      expect((await p.post('/patients/me/check-ins', { clientRequestId: randomUUID() })).status).toBe(400);
    });

    it('다른 환자는 조회·작성할 수 없고(본인 경로만 존재), 담당 치료사만 조회·확인', async () => {
      const other = await as(t, W.A.p2.email);
      expect((await other.get('/patients/me/check-ins')).body.data).toHaveLength(0);
      expect((await other.get(`/patients/${W.A.p1.patientId}/check-ins`)).status).toBe(403);
      const therapist = await as(t, W.A.t1.email);
      const list = await therapist.get(`/patients/${W.A.p1.patientId}/check-ins`);
      expect(list.body.data[0].requestsTherapistReview).toBe(true);
      const ack = await therapist.post(`/check-ins/${list.body.data[0].id}/acknowledge`, {});
      expect(ack.body.data.acknowledgedAt).toBeTruthy();
      const t2 = await as(t, W.A.t2.email);
      expect((await t2.get(`/patients/${W.A.p1.patientId}/check-ins`)).status).toBe(404);
    });
  });

  describe('치료사 피드백', () => {
    it('초안은 환자에게 보이지 않고, 공개 후 보인다 / 내부 기록은 공개 불가 / 공개본 수정 불가', async () => {
      const therapist = await as(t, W.A.t1.email);
      const draft = (await therapist.post(`/patients/${W.A.p1.patientId}/feedback`, { content: '공개 예정 피드백 FB-TEXT' })).body.data;
      const internal = (await therapist.post(`/patients/${W.A.p1.patientId}/feedback`, { content: '내부 기록 INTERNAL-TEXT', visibility: 'INTERNAL' })).body.data;
      const patient = await as(t, W.A.p1.email);
      expect((await patient.get('/patients/me/feedback')).body.data).toHaveLength(0);
      expect((await therapist.post(`/feedback/${internal.id}/publish`, { revision: 0 })).status).toBe(409);
      const pub = await therapist.post(`/feedback/${draft.id}/publish`, { revision: 0 });
      expect(pub.body.data.status).toBe('PUBLISHED');
      const mine = (await patient.get('/patients/me/feedback')).body.data;
      expect(mine.map((f: { id: string }) => f.id)).toEqual([draft.id]);
      expect(JSON.stringify(mine)).not.toContain('INTERNAL-TEXT');
      expect((await therapist.patch(`/feedback/${draft.id}`, { revision: 1, content: '수정' })).status).toBe(409);
      expect((await patient.post(`/patients/${W.A.p1.patientId}/feedback`, { content: 'x' })).status).toBe(403);
    });
  });

  describe('감사 로그', () => {
    it('상태 변경 감사 로그가 남고, 자기보고·피드백·평가 원문은 metadata에 없다', async () => {
      const logs = await t.prisma.auditLog.findMany({ where: { organizationId: W.A.org.id } });
      const actions = new Set(logs.map((l) => l.action));
      for (const a of ['REHAB_PLAN_CREATED', 'REHAB_PLAN_ACTIVATED', 'CHECK_IN_RECORDED', 'FEEDBACK_CREATED', 'FEEDBACK_PUBLISHED']) expect(actions).toContain(a);
      const json = JSON.stringify(logs);
      expect(json).not.toMatch(/NOTE-PRIVATE-TEXT|FB-TEXT|INTERNAL-TEXT|discomfortScore/);
      expect(logs.filter((l) => l.action === 'CHECK_IN_RECORDED').every((l) => l.actorMembershipId === W.A.p1.membershipId)).toBe(true);
    });

    it('실패한 상태 전환은 성공 감사 로그를 남기지 않는다(트랜잭션 일관성)', async () => {
      const therapist = await as(t, W.A.t1.email);
      const plan = await t.prisma.rehabPlan.findFirstOrThrow({ where: { patientId: W.A.p1.patientId!, status: 'ACTIVE' } });
      const before = await t.prisma.auditLog.count({ where: { resourceId: plan.id, action: 'REHAB_PLAN_PAUSED' } });
      expect((await therapist.post(`/rehab-plans/${plan.id}/pause`, { revision: plan.revision + 99 })).status).toBe(409);
      expect(await t.prisma.auditLog.count({ where: { resourceId: plan.id, action: 'REHAB_PLAN_PAUSED' } })).toBe(before);
    });
  });

  it('AI 분석 API는 실제 연동 전까지 빈 목록 + NOT_CONNECTED(임의 결과 생성 없음), 관리자 404', async () => {
    const p = await as(t, W.A.p1.email);
    expect((await p.get(`/patients/${W.A.p1.patientId}/analyses`)).body.data).toEqual({ integrationStatus: 'NOT_CONNECTED', items: [] });
    const admin = await as(t, W.A.admin.email);
    expect((await admin.get(`/patients/${W.A.p1.patientId}/analyses`)).status).toBe(403);
  });
});
