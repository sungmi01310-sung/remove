import { as, createApp, createPlan, FIXED_NOW, setTestEnv, world, type TestApp } from './helpers.js';

setTestEnv({ APP_FIXED_NOW: FIXED_NOW });

describe('재활 프로그램: 생성 · 상태 전환 · 버전 · 일정', () => {
  let t: TestApp;
  let W: Awaited<ReturnType<typeof world>>;

  beforeAll(async () => {
    t = await createApp();
    W = await world(t);
  });
  afterAll(() => t.close());

  const schedules = (planId: string) => t.prisma.exerciseSchedule.findMany({ where: { rehabPlanId: planId }, orderBy: { scheduledDate: 'asc' } });

  it('생성(DRAFT) → 활성화: v1 스냅샷 + 오늘 이후 요일 규칙 일정 생성 + 감사 로그', async () => {
    const c = await as(t, W.A.t1.email);
    const plan = await createPlan(c, W.A.p1.patientId!, [W.A.ex1.versionId, W.A.ex2.versionId], { scheduleDays: [[1, 3, 5], [3]] });
    expect(plan.status).toBe('DRAFT');
    expect(plan.exercises).toHaveLength(2);
    const a = await c.post(`/rehab-plans/${plan.id}/activate`, { revision: plan.revision });
    expect(a.status).toBe(201);
    expect(a.body.data).toEqual(expect.objectContaining({ status: 'ACTIVE', version: 1 }));
    // 2027-01-13(수)~01-24 중 월·수·금: 13,15,18,20,22 → 5건(과거 11일은 생성하지 않음)
    const s = await schedules(plan.id);
    expect(s.map((x) => x.scheduledDate.toISOString().slice(0, 10))).toEqual(['2027-01-13', '2027-01-15', '2027-01-18', '2027-01-20', '2027-01-22']);
    expect(await t.prisma.rehabPlanVersion.count({ where: { rehabPlanId: plan.id } })).toBe(1);
    expect(await t.prisma.auditLog.count({ where: { action: 'REHAB_PLAN_ACTIVATED', resourceId: plan.id } })).toBe(1);
    expect(a.body.data.allowedTransitions.sort()).toEqual(['cancel', 'complete', 'pause']);
  });

  it('한 환자에 진행 중 계획은 하나: 두 번째 활성화 409 + 일정·버전·감사 로그 롤백', async () => {
    const c = await as(t, W.A.t1.email);
    const second = await createPlan(c, W.A.p1.patientId!, [W.A.ex1.versionId]);
    const r = await c.post(`/rehab-plans/${second.id}/activate`, { revision: second.revision });
    expect(r.status).toBe(409);
    expect(await t.prisma.exerciseSchedule.count({ where: { rehabPlanId: second.id } })).toBe(0);
    expect(await t.prisma.rehabPlanVersion.count({ where: { rehabPlanId: second.id } })).toBe(0);
    expect(await t.prisma.auditLog.count({ where: { action: 'REHAB_PLAN_ACTIVATED', resourceId: second.id } })).toBe(0);
    expect((await t.prisma.rehabPlan.findUniqueOrThrow({ where: { id: second.id } })).status).toBe('DRAFT');
  });

  it('활성화 조건 검증: 운동 없음·날짜 없음·일정 없는 요일 → 422 REHAB_PLAN_NOT_READY', async () => {
    const c = await as(t, W.A.t1.email);
    const empty = (await c.post(`/patients/${W.A.p3.patientId}/rehab-plans`, { title: 'x' })).status;
    expect(empty).toBe(404); // P3는 T1 비담당
    const p = await c.post(`/patients/${W.A.p1.patientId}/rehab-plans`, { title: '빈 계획' });
    const r = await c.post(`/rehab-plans/${p.body.data.id}/activate`, { revision: 0 });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('REHAB_PLAN_NOT_READY');
    expect(r.body.error.details.map((d: { field: string }) => d.field).sort()).toEqual(['endDate', 'exercises', 'startDate']);
    // 2027-01-13~14(수·목)에 일요일만 → 생성될 일정 없음
    const noDays = await createPlan(c, W.A.p1.patientId!, [W.A.ex1.versionId], { startDate: '2027-01-13', endDate: '2027-01-14', scheduleDays: [[7]] });
    const r2 = await c.post(`/rehab-plans/${noDays.id}/activate`, { revision: noDays.revision });
    expect(r2.body.error.details).toEqual([{ field: 'scheduleDays', reason: 'noScheduleInPeriod' }]);
  });

  it('잘못된 날짜 범위·366일 초과·음수 목표 400', async () => {
    const c = await as(t, W.A.t1.email);
    const base = `/patients/${W.A.p1.patientId}/rehab-plans`;
    expect((await c.post(base, { title: 'x', startDate: '2027-02-01', endDate: '2027-01-01' })).status).toBe(400);
    expect((await c.post(base, { title: 'x', startDate: '2027-01-01', endDate: '2028-06-01' })).status).toBe(400);
    expect((await c.post(base, { title: 'x', startDate: '2027-02-30' })).status).toBe(400);
    expect((await c.post(base, { title: 'x', exercises: [{ exerciseVersionId: W.A.ex1.versionId, targetRepetitions: -1 }] })).status).toBe(400);
    expect((await c.post(base, { title: 'x', exercises: [{ exerciseVersionId: W.A.ex1.versionId, targetType: 'DURATION' }] })).status).toBe(400);
  });

  it('보관된 운동·다른 기관 운동 버전 배정 거부 422 EXERCISE_NOT_AVAILABLE', async () => {
    const c = await as(t, W.A.t1.email);
    for (const v of [W.A.archived.versionId, W.B.ex1.versionId]) {
      const r = await c.post(`/patients/${W.A.p1.patientId}/rehab-plans`, { title: 'x', exercises: [{ exerciseVersionId: v, targetRepetitions: 5 }] });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('EXERCISE_NOT_AVAILABLE');
    }
  });

  it('다른 기관 환자·비담당 환자 계획 생성 404, 관리자·환자 403', async () => {
    const c = await as(t, W.A.t1.email);
    expect((await c.post(`/patients/${W.B.p1.patientId}/rehab-plans`, { title: 'x' })).status).toBe(404);
    expect((await c.post(`/patients/${W.A.p2.patientId}/rehab-plans`, { title: 'x' })).status).toBe(404);
    for (const email of [W.A.admin.email, W.A.p1.email]) {
      const x = await as(t, email);
      expect((await x.post(`/patients/${W.A.p1.patientId}/rehab-plans`, { title: 'x' })).status).toBe(403);
    }
    const b = await as(t, W.B.t1.email);
    const plan = await t.prisma.rehabPlan.findFirstOrThrow({ where: { patientId: W.A.p1.patientId! } });
    expect((await b.get(`/rehab-plans/${plan.id}`)).status).toBe(404);
  });

  it('상태 전환: pause → resume → complete, 종료 후 재활성화·수정 409, 잘못된 전환 409', async () => {
    const c = await as(t, W.A.t2.email);
    let plan = await createPlan(c, W.A.p2.patientId!, [W.A.ex1.versionId], { activate: true });
    expect((await c.post(`/rehab-plans/${plan.id}/resume`, { revision: plan.revision })).body.error.code).toBe('REHAB_PLAN_INVALID_TRANSITION');
    const paused = await c.post(`/rehab-plans/${plan.id}/pause`, { revision: plan.revision });
    expect(paused.body.data.status).toBe('PAUSED');
    // 일시중지: 오늘 이후 미수행 일정 취소
    expect((await schedules(plan.id)).every((s) => s.status === 'CANCELLED' && s.cancelReason === 'PLAN_PAUSED')).toBe(true);
    const resumed = await c.post(`/rehab-plans/${plan.id}/resume`, { revision: paused.body.data.revision });
    expect(resumed.body.data.status).toBe('ACTIVE');
    const after = await schedules(plan.id);
    expect(after.every((s) => s.status === 'SCHEDULED')).toBe(true);
    // 재개해도 (계획, 날짜) 중복 일정이 생기지 않는다
    expect(new Set(after.map((s) => s.scheduledDate.toISOString())).size).toBe(after.length);
    plan = resumed.body.data;
    const done = await c.post(`/rehab-plans/${plan.id}/complete`, { revision: plan.revision });
    expect(done.body.data.status).toBe('COMPLETED');
    expect(done.body.data.allowedTransitions).toEqual([]);
    expect((await c.post(`/rehab-plans/${plan.id}/activate`, { revision: done.body.data.revision })).status).toBe(409);
    expect((await c.patch(`/rehab-plans/${plan.id}`, { revision: done.body.data.revision, title: 'x' })).status).toBe(409);
    // DB 트리거도 종료 상태 변경을 거부
    await expect(t.prisma.rehabPlan.update({ where: { id: plan.id }, data: { status: 'ACTIVE' } })).rejects.toThrow(/REMOVE_INVALID_STATE_TRANSITION/);
  });

  it('DRAFT 취소 가능, 취소 후 전환 불가', async () => {
    const c = await as(t, W.A.t2.email);
    const plan = await createPlan(c, W.A.p2.patientId!, [W.A.ex2.versionId]);
    const r = await c.post(`/rehab-plans/${plan.id}/cancel`, { revision: plan.revision });
    expect(r.body.data.status).toBe('CANCELLED');
    expect((await c.post(`/rehab-plans/${plan.id}/activate`, { revision: r.body.data.revision })).status).toBe(409);
  });

  it('활성 계획 변경: changeReason 필수, version 증가·이전 버전 보존, 미래 미수행 일정만 새 버전으로', async () => {
    const c = await as(t, W.A.t1.email);
    const plan = await t.prisma.rehabPlan.findFirstOrThrow({ where: { patientId: W.A.p1.patientId!, status: 'ACTIVE' }, include: { items: { where: { removedAt: null }, orderBy: { sortOrder: 'asc' } } } });
    const noReason = await c.patch(`/rehab-plans/${plan.id}`, { revision: plan.revision, title: '변경' });
    expect(noReason.status).toBe(400);
    const item = plan.items[0]!;
    const r = await c.patch(`/rehab-plans/${plan.id}/exercises/${item.id}`, { revision: plan.revision, changeReason: '목표 횟수 조정', changes: { targetRepetitions: 15, scheduleDays: [1, 2, 3, 4, 5, 6, 7] } });
    expect(r.status).toBe(200);
    expect(r.body.data.version).toBe(2);
    const versions = await c.get(`/rehab-plans/${plan.id}/versions`);
    expect(versions.body.data.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect(versions.body.data[1].snapshot.exercises[0].targetRepetitions).toBe(10);
    expect(versions.body.data[0].snapshot.exercises[0].targetRepetitions).toBe(15);
    const v2 = await t.prisma.rehabPlanVersion.findFirstOrThrow({ where: { rehabPlanId: plan.id, version: 2 } });
    const s = await schedules(plan.id);
    // 매일로 바뀌어 일정이 늘고, 모든 미수행 일정은 v2를 가리킨다
    expect(s.length).toBe(12);
    expect(s.every((x) => x.rehabPlanVersionId === v2.id)).toBe(true);
    // 버전 스냅샷은 append-only
    await expect(t.prisma.rehabPlanVersion.update({ where: { id: v2.id }, data: { changeReason: '조작' } })).rejects.toThrow(/REMOVE_APPEND_ONLY/);
  });

  it('동시 수정 충돌: 같은 revision으로 두 요청 → 하나만 성공, 나머지 409 REHAB_PLAN_VERSION_CONFLICT', async () => {
    const c1 = await as(t, W.A.t1.email);
    const plan = await createPlan(c1, W.A.p1.patientId!, [W.A.ex1.versionId]);
    const [a, b] = await Promise.all([
      c1.patch(`/rehab-plans/${plan.id}`, { revision: plan.revision, title: '치료사 1 수정' }),
      c1.patch(`/rehab-plans/${plan.id}`, { revision: plan.revision, title: '치료사 2 수정' }),
    ]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.error.code).toBe('REHAB_PLAN_VERSION_CONFLICT');
    expect((await t.prisma.rehabPlan.findUniqueOrThrow({ where: { id: plan.id } })).revision).toBe(plan.revision + 1);
  });

  it('항목 추가·순서 변경·제거(DRAFT는 물리 삭제, 순서 충돌 없음)', async () => {
    const c = await as(t, W.A.t1.email);
    let plan = await createPlan(c, W.A.p1.patientId!, [W.A.ex1.versionId]);
    const added = await c.post(`/rehab-plans/${plan.id}/exercises`, { revision: plan.revision, exercise: { exerciseVersionId: W.A.ex2.versionId, targetType: 'DURATION', targetDurationSeconds: 30, orderIndex: 0 } });
    expect(added.body.data.exercises.map((e: { exerciseVersionId: string }) => e.exerciseVersionId)).toEqual([W.A.ex2.versionId, W.A.ex1.versionId]);
    plan = added.body.data;
    const ids = plan.exercises.map((e) => e.id);
    const reordered = await c.patch(`/rehab-plans/${plan.id}/exercises/reorder`, { revision: plan.revision, itemIds: [...ids].reverse() });
    expect(reordered.body.data.exercises.map((e: { id: string }) => e.id)).toEqual([...ids].reverse());
    const removed = await c.del(`/rehab-plans/${plan.id}/exercises/${ids[0]}?revision=${reordered.body.data.revision}`);
    expect(removed.body.data.exercises).toHaveLength(1);
    expect(await t.prisma.rehabPlanItem.count({ where: { id: ids[0] } })).toBe(0);
  });

  it('템플릿으로 초안 생성: 항목 복사, 이후 템플릿 수정이 계획에 영향 없음', async () => {
    const c = await as(t, W.A.t1.email);
    const tpl = await c.post('/rehab-plan-templates', { title: '테스트 템플릿', defaultDurationDays: 14, items: [{ exerciseVersionId: W.A.ex1.versionId, targetRepetitions: 8 }] });
    expect(tpl.status).toBe(201);
    const plan = await c.post(`/patients/${W.A.p1.patientId}/rehab-plans/from-template`, { templateId: tpl.body.data.id, startDate: '2027-02-01' });
    expect(plan.status).toBe(201);
    expect(plan.body.data).toEqual(expect.objectContaining({ status: 'DRAFT', endDate: '2027-02-14', sourceTemplateId: tpl.body.data.id }));
    await c.patch(`/rehab-plan-templates/${tpl.body.data.id}`, { revision: tpl.body.data.revision, items: [{ exerciseVersionId: W.A.ex2.versionId, targetRepetitions: 3 }] });
    const again = await c.get(`/rehab-plans/${plan.body.data.id}`);
    expect(again.body.data.exercises[0]).toEqual(expect.objectContaining({ exerciseVersionId: W.A.ex1.versionId, targetRepetitions: 8 }));
    // 다른 치료사는 템플릿을 볼 수 있지만 수정할 수 없다
    const t2 = await as(t, W.A.t2.email);
    expect((await t2.get('/rehab-plan-templates')).body.data.some((x: { id: string; editable: boolean }) => x.id === tpl.body.data.id && !x.editable)).toBe(true);
    expect((await t2.post(`/rehab-plan-templates/${tpl.body.data.id}/archive`, {})).status).toBe(403);
  });

  it('운동 콘텐츠 버전: 발행본 수정 시 새 DRAFT 버전, 기존 계획의 운동 버전은 그대로, 발행본 DB 수정 거부', async () => {
    const c = await as(t, W.A.t1.email);
    const created = await c.post('/exercises', { code: `EX_${Date.now()}`, title: '버전 테스트', category: 'BALANCE', bodyRegion: 'ANKLE', instructions: 'v1 안내' });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe('DRAFT');
    const id = created.body.data.id;
    const pub = await c.post(`/exercises/${id}/publish`, {});
    expect(pub.body.data).toEqual(expect.objectContaining({ status: 'PUBLISHED', latestPublishedVersion: 1 }));
    const v1 = pub.body.data.current.id;
    await c.patch(`/exercises/${id}`, { instructions: 'v2 안내' });
    const detail = await c.get(`/exercises/${id}`);
    expect(detail.body.data.draft).toEqual(expect.objectContaining({ version: 2, instructions: 'v2 안내' }));
    expect(detail.body.data.current).toEqual(expect.objectContaining({ id: v1, instructions: 'v1 안내' }));
    await expect(t.prisma.exerciseTemplate.update({ where: { id: v1 }, data: { instructions: '조작' } })).rejects.toThrow(/REMOVE_PUBLISHED_EXERCISE_IMMUTABLE/);
    const archived = await c.post(`/exercises/${id}/archive`, {});
    expect(archived.body.data.status).toBe('ARCHIVED');
    const list = await c.get('/exercises?keyword=버전 테스트');
    expect(list.body.data.items).toHaveLength(0);
    const admin = await as(t, W.A.admin.email);
    expect((await admin.post(`/exercises/${id}/publish`, {})).status).toBe(403);
    const other = await as(t, W.B.t1.email);
    expect((await other.get(`/exercises/${id}`)).status).toBe(404);
  });
});
