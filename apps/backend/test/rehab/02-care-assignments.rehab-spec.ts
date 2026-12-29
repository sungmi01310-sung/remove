import { as, createApp, FIXED_NOW, setTestEnv, world, type TestApp } from './helpers.js';

setTestEnv({ APP_FIXED_NOW: FIXED_NOW });

describe('담당 치료사 배정 · 변경 · 종료', () => {
  let t: TestApp;
  let W: Awaited<ReturnType<typeof world>>;

  beforeAll(async () => {
    t = await createApp();
    W = await world(t);
  });
  afterAll(() => t.close());

  it('정상 배정 → 치료사 목록에 즉시 반영, 감사 로그(배정자 Membership 포함)', async () => {
    const admin = await as(t, W.A.admin.email);
    const r = await admin.post(`/patients/${W.A.p3.patientId}/assignments`, { therapistId: W.A.t1.therapistId });
    expect(r.status).toBe(201);
    expect(r.body.data).toEqual(expect.objectContaining({ status: 'ACTIVE', therapist: expect.objectContaining({ id: W.A.t1.therapistId }) }));
    const row = await t.prisma.careAssignment.findUniqueOrThrow({ where: { id: r.body.data.id } });
    expect(row.assignedByMembershipId).toBe(W.A.admin.membershipId);
    const therapist = await as(t, W.A.t1.email);
    expect((await therapist.get('/patients')).body.data.items.map((p: { patientId: string }) => p.patientId)).toContain(W.A.p3.patientId);
    expect(await t.prisma.auditLog.count({ where: { action: 'CARE_ASSIGNMENT_CREATED', resourceId: r.body.data.id, actorMembershipId: W.A.admin.membershipId } })).toBe(1);
  });

  it('중복 활성 배정 409 CARE_ASSIGNMENT_EXISTS', async () => {
    const admin = await as(t, W.A.admin.email);
    const r = await admin.post(`/patients/${W.A.p1.patientId}/assignments`, { therapistId: W.A.t1.therapistId });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CARE_ASSIGNMENT_EXISTS');
  });

  it('동시 배정 요청: 정확히 하나만 성공(부분 유니크 인덱스)', async () => {
    const { f } = W;
    const p = await f.member(W.A.org.id, 'PATIENT');
    const admin = await as(t, W.A.admin.email);
    const results = await Promise.all([1, 2, 3].map(() => admin.post(`/patients/${p.patientId}/assignments`, { therapistId: W.A.t2.therapistId })));
    expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 409, 409]);
    expect(await t.prisma.careAssignment.count({ where: { patientId: p.patientId!, status: 'ACTIVE' } })).toBe(1);
  });

  it('비활성 치료사·다른 기관 치료사 배정 422 CARE_ASSIGNMENT_INVALID', async () => {
    const { f } = W;
    const inactive = await f.member(W.A.org.id, 'THERAPIST', { status: 'INACTIVE' });
    const admin = await as(t, W.A.admin.email);
    const r1 = await admin.post(`/patients/${W.A.p3.patientId}/assignments`, { therapistId: inactive.therapistId });
    expect(r1.status).toBe(422);
    expect(r1.body.error.code).toBe('CARE_ASSIGNMENT_INVALID');
    const r2 = await admin.post(`/patients/${W.A.p3.patientId}/assignments`, { therapistId: W.B.t1.therapistId });
    expect(r2.status).toBe(422);
  });

  it('환자·치료사는 담당자를 바꿀 수 없다(403), 다른 기관 관리자 404', async () => {
    for (const email of [W.A.p1.email, W.A.t1.email]) {
      const c = await as(t, email);
      expect((await c.post(`/patients/${W.A.p1.patientId}/assignments`, { therapistId: W.A.t2.therapistId })).status).toBe(403);
    }
    const other = await as(t, W.B.admin.email);
    expect((await other.post(`/patients/${W.A.p1.patientId}/assignments`, { therapistId: W.B.t1.therapistId })).status).toBe(404);
  });

  it('담당자 변경(replace): 종료+신규 한 트랜잭션, 이력 보존, 이전 치료사 즉시 차단', async () => {
    const admin = await as(t, W.A.admin.email);
    const oldT = await as(t, W.A.t2.email);
    expect((await oldT.get(`/patients/${W.A.p2.patientId}`)).status).toBe(200);
    const current = await t.prisma.careAssignment.findFirstOrThrow({ where: { patientId: W.A.p2.patientId!, status: 'ACTIVE' } });
    const r = await admin.post(`/patients/${W.A.p2.patientId}/assignments`, { therapistId: W.A.t1.therapistId, replaceAssignmentId: current.id });
    expect(r.status).toBe(201);
    expect((await oldT.get(`/patients/${W.A.p2.patientId}`)).status).toBe(404);
    expect((await oldT.post(`/patients/${W.A.p2.patientId}/goals`, { title: '종료 후 쓰기' })).status).toBe(404);
    const history = await admin.get(`/patients/${W.A.p2.patientId}/assignments`);
    expect(history.body.data.map((a: { status: string; endReason: string | null }) => [a.status, a.endReason])).toEqual([
      ['ACTIVE', null],
      ['ENDED', 'REASSIGNED'],
    ]);
  });

  it('잘못된 replaceAssignmentId면 전체 롤백(신규 배정도 생성되지 않음)', async () => {
    const admin = await as(t, W.A.admin.email);
    const before = await t.prisma.careAssignment.count({ where: { patientId: W.A.p3.patientId! } });
    const r = await admin.post(`/patients/${W.A.p3.patientId}/assignments`, { therapistId: W.A.t2.therapistId, replaceAssignmentId: '00000000-0000-4000-8000-000000000000' });
    expect(r.status).toBe(422);
    expect(await t.prisma.careAssignment.count({ where: { patientId: W.A.p3.patientId! } })).toBe(before);
  });

  it('담당 종료: 종료 시각 기록·이력 유지, 재종료 409, 종료 직후 임상 접근 차단', async () => {
    const admin = await as(t, W.A.admin.email);
    const a = await t.prisma.careAssignment.findFirstOrThrow({ where: { patientId: W.A.p3.patientId!, therapistId: W.A.t1.therapistId!, status: 'ACTIVE' } });
    const r = await admin.patch(`/patients/${W.A.p3.patientId}/assignments/${a.id}/end`, { reasonCode: 'TEST_END' });
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual(expect.objectContaining({ status: 'ENDED', endReason: 'TEST_END' }));
    expect(r.body.data.endedAt).toBeTruthy();
    expect((await admin.patch(`/patients/${W.A.p3.patientId}/assignments/${a.id}/end`, {})).status).toBe(409);
    const t1 = await as(t, W.A.t1.email);
    expect((await t1.get(`/patients/${W.A.p3.patientId}/rehab-plans`)).status).toBe(404);
  });

  it('배정 가능한 치료사 목록은 ADMIN 전용이며 같은 기관만', async () => {
    const admin = await as(t, W.A.admin.email);
    const r = await admin.get('/therapists');
    expect(r.status).toBe(200);
    expect(r.body.data.every((x: { therapistId: string }) => x.therapistId !== W.B.t1.therapistId)).toBe(true);
    const therapist = await as(t, W.A.t1.email);
    expect((await therapist.get('/therapists')).status).toBe(403);
  });
});
