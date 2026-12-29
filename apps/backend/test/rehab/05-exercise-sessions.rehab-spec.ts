import { randomUUID } from 'node:crypto';
import { as, createApp, createPlan, FIXED_NOW, setTestEnv, todaySchedule, world, type TestApp } from './helpers.js';

setTestEnv({ APP_FIXED_NOW: FIXED_NOW });

describe('환자 운동 수행: 세션 · 기록 · 멱등성 · Snapshot', () => {
  let t: TestApp;
  let W: Awaited<ReturnType<typeof world>>;
  let planId: string;

  beforeAll(async () => {
    t = await createApp();
    W = await world(t);
    const therapist = await as(t, W.A.t1.email);
    planId = (await createPlan(therapist, W.A.p1.patientId!, [W.A.ex1.versionId, W.A.ex2.versionId], { activate: true })).id;
    const tb = await as(t, W.B.t1.email);
    await createPlan(tb, W.B.p1.patientId!, [W.B.ex1.versionId], { activate: true });
  });
  afterAll(() => t.close());

  it('오늘의 운동: 기관 시간대 기준 오늘(2027-01-13) 일정과 항목', async () => {
    const p = await as(t, W.A.p1.email);
    const today = await todaySchedule(p);
    expect(today.state).toBe('HAS_SCHEDULE');
    expect(today.schedules).toHaveLength(1);
    expect(today.schedules[0]!.exercises).toHaveLength(2);
    const waiting = await as(t, W.A.p3.email);
    expect((await todaySchedule(waiting)).state).toBe('WAITING_FOR_PLAN');
  });

  it('세션 시작 멱등: 같은 clientRequestId 재전송·동시 요청에도 세션 1개', async () => {
    const p = await as(t, W.A.p1.email);
    const scheduleId = (await todaySchedule(p)).schedules[0]!.id;
    const key = randomUUID();
    const [a, b] = await Promise.all([
      p.post('/exercise-sessions/start', { exerciseScheduleId: scheduleId, clientRequestId: key }),
      p.post('/exercise-sessions/start', { exerciseScheduleId: scheduleId, clientRequestId: key }),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.data.id).toBe(b.body.data.id);
    // 다른 키로 다시 시작해도 진행 중 세션을 이어서 반환(중복 생성 없음)
    const c = await p.post('/exercise-sessions/start', { exerciseScheduleId: scheduleId, clientRequestId: randomUUID() });
    expect(c.body.data.id).toBe(a.body.data.id);
    expect(await t.prisma.exerciseSession.count({ where: { exerciseScheduleId: scheduleId } })).toBe(1);
    expect((await t.prisma.exerciseSchedule.findUniqueOrThrow({ where: { id: scheduleId } })).status).toBe('IN_PROGRESS');
  });

  it('source=AI·patientId·임의 점수 필드는 400(서버가 MANUAL·본인으로 결정)', async () => {
    const p = await as(t, W.A.p1.email);
    const scheduleId = (await todaySchedule(p)).schedules[0]!.id;
    expect((await p.post('/exercise-sessions/start', { exerciseScheduleId: scheduleId, clientRequestId: randomUUID(), source: 'AI' })).status).toBe(400);
    const session = (await p.post('/exercise-sessions/start', { exerciseScheduleId: scheduleId, clientRequestId: randomUUID() })).body.data;
    const item = session.exercises[0].itemId;
    expect((await p.post(`/exercise-sessions/${session.id}/performances`, { rehabPlanItemId: item, completionStatus: 'COMPLETED', completedRepetitions: 10, clientRequestId: randomUUID(), aiScore: 99 })).status).toBe(400);
    expect((await p.post(`/exercise-sessions/${session.id}/performances`, { rehabPlanItemId: item, completionStatus: 'COMPLETED', completedRepetitions: 10, clientRequestId: randomUUID(), patientId: W.A.p2.patientId })).status).toBe(400);
  });

  it('음수·범위 밖 입력 400, 계획에 없는 항목 422', async () => {
    const p = await as(t, W.A.p1.email);
    const session = (await p.post('/exercise-sessions/start', { exerciseScheduleId: (await todaySchedule(p)).schedules[0]!.id, clientRequestId: randomUUID() })).body.data;
    const item = session.exercises[0].itemId;
    expect((await p.post(`/exercise-sessions/${session.id}/performances`, { rehabPlanItemId: item, completionStatus: 'COMPLETED', completedRepetitions: -1, clientRequestId: randomUUID() })).status).toBe(400);
    expect((await p.post(`/exercise-sessions/${session.id}/performances`, { rehabPlanItemId: item, completionStatus: 'COMPLETED', durationSeconds: 99999, clientRequestId: randomUUID() })).status).toBe(400);
    const wrong = await p.post(`/exercise-sessions/${session.id}/performances`, { rehabPlanItemId: randomUUID(), completionStatus: 'COMPLETED', completedRepetitions: 1, clientRequestId: randomUUID() });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.code).toBe('EXERCISE_SESSION_INVALID');
  });

  it('다른 환자·다른 기관의 세션 접근 404', async () => {
    const owner = await as(t, W.A.p1.email);
    const session = (await owner.post('/exercise-sessions/start', { exerciseScheduleId: (await todaySchedule(owner)).schedules[0]!.id, clientRequestId: randomUUID() })).body.data;
    for (const email of [W.A.p2.email, W.B.p1.email]) {
      const other = await as(t, email);
      expect((await other.get(`/exercise-sessions/${session.id}`)).status).toBe(404);
      expect((await other.post(`/exercise-sessions/${session.id}/performances`, { rehabPlanItemId: session.exercises[0].itemId, completionStatus: 'COMPLETED', completedRepetitions: 1, clientRequestId: randomUUID() })).status).toBe(404);
    }
    const bSchedule = await t.prisma.exerciseSchedule.findFirstOrThrow({ where: { patientId: W.B.p1.patientId! } });
    expect((await owner.post('/exercise-sessions/start', { exerciseScheduleId: bSchedule.id, clientRequestId: randomUUID() })).status).toBe(404);
    const admin = await as(t, W.A.admin.email);
    expect((await admin.get(`/exercise-sessions/${session.id}`)).status).toBe(403);
  });

  it('기록 중복 방지: 같은 키 재전송 1행, 같은 항목 재기록은 갱신 → 부분 완료 → 일정 PARTIALLY_COMPLETED', async () => {
    const p = await as(t, W.A.p1.email);
    const session = (await p.post('/exercise-sessions/start', { exerciseScheduleId: (await todaySchedule(p)).schedules[0]!.id, clientRequestId: randomUUID() })).body.data;
    const item = session.exercises[0].itemId;
    const key = randomUUID();
    const body = { rehabPlanItemId: item, completionStatus: 'PARTIAL', completedSets: 1, completedRepetitions: 6, clientRequestId: key };
    await Promise.all([p.post(`/exercise-sessions/${session.id}/performances`, body), p.post(`/exercise-sessions/${session.id}/performances`, body)]);
    const fixed = await p.post(`/exercise-sessions/${session.id}/performances`, { ...body, completedRepetitions: 7, clientRequestId: randomUUID() });
    expect(fixed.body.data.performances).toHaveLength(1);
    expect(fixed.body.data.performances[0]).toEqual(expect.objectContaining({ completedRepetitions: 7, targetRepetitions: 10, source: 'MANUAL' }));
    const done = await p.post(`/exercise-sessions/${session.id}/complete`, {});
    expect(done.body.data.status).toBe('COMPLETED');
    expect((await t.prisma.exerciseSchedule.findUniqueOrThrow({ where: { id: session.exerciseScheduleId } })).status).toBe('PARTIALLY_COMPLETED');
    // 완료 재요청 멱등, 종료 세션 기록 409, DB 트리거도 수정 거부
    expect((await p.post(`/exercise-sessions/${session.id}/complete`, {})).status).toBe(201);
    const late = await p.post(`/exercise-sessions/${session.id}/performances`, { ...body, clientRequestId: randomUUID() });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('EXERCISE_SESSION_ALREADY_COMPLETED');
    const perf = await t.prisma.exercisePerformance.findFirstOrThrow({ where: { exerciseSessionId: session.id } });
    await expect(t.prisma.exercisePerformance.update({ where: { id: perf.id }, data: { completedRepetitions: 100 } })).rejects.toThrow(/REMOVE_PERFORMANCE_IMMUTABLE/);
    // 완료된 일정은 다시 시작할 수 없다
    expect((await p.post('/exercise-sessions/start', { exerciseScheduleId: session.exerciseScheduleId, clientRequestId: randomUUID() })).status).toBe(409);
  });

  it('계획 변경 후에도 과거 기록의 목표 Snapshot은 그대로, 완료된 일정은 보존', async () => {
    const therapist = await as(t, W.A.t1.email);
    const plan = (await therapist.get(`/rehab-plans/${planId}`)).body.data;
    const r = await therapist.patch(`/rehab-plans/${planId}/exercises/${plan.exercises[0].id}`, { revision: plan.revision, changeReason: '목표 변경', changes: { targetRepetitions: 20 } });
    expect(r.body.data.version).toBe(2);
    const perf = await t.prisma.exercisePerformance.findFirstOrThrow({ where: { rehabPlanItemId: plan.exercises[0].id } });
    expect(perf.targetRepetitionsSnapshot).toBe(10);
    const todaySched = await t.prisma.exerciseSchedule.findFirstOrThrow({ where: { rehabPlanId: planId, scheduledDate: new Date('2027-01-13T00:00:00Z') } });
    const v1 = await t.prisma.rehabPlanVersion.findFirstOrThrow({ where: { rehabPlanId: planId, version: 1 } });
    expect(todaySched.status).toBe('PARTIALLY_COMPLETED');
    expect(todaySched.rehabPlanVersionId).toBe(v1.id);
    const future = await t.prisma.exerciseSchedule.findFirstOrThrow({ where: { rehabPlanId: planId, scheduledDate: new Date('2027-01-14T00:00:00Z') } });
    expect(future.rehabPlanVersionId).not.toBe(v1.id);
  });

  it('중단·건너뛰기: 중단 시 불편감 자기보고 기록, 건너뛰기는 미래 일정 거부', async () => {
    const tb = await as(t, W.B.p1.email);
    const today = await todaySchedule(tb);
    const session = (await tb.post('/exercise-sessions/start', { exerciseScheduleId: today.schedules[0]!.id, clientRequestId: randomUUID() })).body.data;
    const aborted = await tb.post(`/exercise-sessions/${session.id}/abort`, { reason: '불편감', discomfortScore: 6, requestsTherapistReview: true, clientRequestId: randomUUID() });
    expect(aborted.body.data.status).toBe('ABORTED');
    expect(await t.prisma.patientCheckIn.count({ where: { exerciseSessionId: session.id, requestsTherapistReview: true } })).toBe(1);
    expect((await t.prisma.exerciseSchedule.findUniqueOrThrow({ where: { id: today.schedules[0]!.id } })).status).toBe('SCHEDULED');
    const skipped = await tb.post(`/exercise-schedules/${today.schedules[0]!.id}/skip`, { reason: '컨디션' });
    expect(skipped.body.data.status).toBe('SKIPPED');
    expect((await tb.post(`/exercise-schedules/${today.schedules[0]!.id}/skip`, {})).body.data.status).toBe('SKIPPED');
    const future = await t.prisma.exerciseSchedule.findFirstOrThrow({ where: { patientId: W.B.p1.patientId!, scheduledDate: { gt: new Date('2027-01-13T00:00:00Z') } } });
    expect((await tb.post(`/exercise-schedules/${future.id}/skip`, {})).status).toBe(409);
  });

  it('비활성(일시중지) 계획의 일정은 시작할 수 없다', async () => {
    const therapist = await as(t, W.B.t1.email);
    const plan = await t.prisma.rehabPlan.findFirstOrThrow({ where: { patientId: W.B.p1.patientId!, status: 'ACTIVE' } });
    const tomorrow = await t.prisma.exerciseSchedule.findFirstOrThrow({ where: { rehabPlanId: plan.id, scheduledDate: new Date('2027-01-14T00:00:00Z') } });
    await therapist.post(`/rehab-plans/${plan.id}/pause`, { revision: plan.revision });
    const p = await as(t, W.B.p1.email);
    const r = await p.post('/exercise-sessions/start', { exerciseScheduleId: tomorrow.id, clientRequestId: randomUUID() });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('EXERCISE_SCHEDULE_NOT_AVAILABLE');
  });
});
