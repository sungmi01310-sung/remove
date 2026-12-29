import { as, createApp, FIXED_NOW, setTestEnv, world, type TestApp } from './helpers.js';

setTestEnv({ APP_FIXED_NOW: FIXED_NOW });

const content = {
  assessmentType: 'INITIAL',
  assessedAt: '2027-01-12',
  patientReportedComplaint: '계단 오를 때 불편(테스트 진술)',
  observedMovement: '일어설 때 손 지지(테스트 관찰)',
  functionalGoal: '손 지지 없이 일어서기',
  therapistNote: '내부 메모 SECRET-NOTE',
  visibility: 'PATIENT_VISIBLE',
};

describe('치료사 평가 · 재활 목표', () => {
  let t: TestApp;
  let W: Awaited<ReturnType<typeof world>>;

  beforeAll(async () => {
    t = await createApp();
    W = await world(t);
  });
  afterAll(() => t.close());

  it('작성(DRAFT) → 수정 → 완료, 완료 후 덮어쓰기 409, DB 트리거도 직접 수정을 거부', async () => {
    const c = await as(t, W.A.t1.email);
    const created = await c.post(`/patients/${W.A.p1.patientId}/clinical-assessments`, content);
    expect(created.status).toBe(201);
    expect(created.body.data).toEqual(expect.objectContaining({ status: 'DRAFT', therapistNote: '내부 메모 SECRET-NOTE', revision: 0 }));
    const id = created.body.data.id;
    const upd = await c.patch(`/clinical-assessments/${id}`, { revision: 0, observedMovement: '수정된 관찰' });
    expect(upd.body.data).toEqual(expect.objectContaining({ observedMovement: '수정된 관찰', revision: 1 }));
    expect((await c.patch(`/clinical-assessments/${id}`, { revision: 0, functionalGoal: 'stale' })).status).toBe(409);
    const fin = await c.post(`/clinical-assessments/${id}/finalize`, { revision: 1 });
    expect(fin.body.data.status).toBe('FINALIZED');
    const blocked = await c.patch(`/clinical-assessments/${id}`, { revision: 2, observedMovement: '덮어쓰기' });
    expect(blocked.status).toBe(409);
    await expect(t.prisma.clinicalAssessment.update({ where: { id }, data: { observedMovement: '직접 수정' } })).rejects.toThrow(/REMOVE_FINALIZED_ASSESSMENT_IMMUTABLE/);
    await expect(t.prisma.clinicalAssessment.delete({ where: { id } })).rejects.toThrow(/REMOVE_FINALIZED_ASSESSMENT_IMMUTABLE/);
  });

  it('수정본(revise): 원본 보존 → 수정본 완료 시 원본 SUPERSEDED, 중복 수정본 409', async () => {
    const c = await as(t, W.A.t1.email);
    const orig = (await c.post(`/patients/${W.A.p1.patientId}/clinical-assessments`, { ...content, therapistNote: null })).body.data;
    await c.post(`/clinical-assessments/${orig.id}/finalize`, { revision: 0 });
    const rev = await c.post(`/clinical-assessments/${orig.id}/revise`, {});
    expect(rev.status).toBe(201);
    expect(rev.body.data).toEqual(expect.objectContaining({ version: 2, supersedesId: orig.id, status: 'DRAFT' }));
    expect((await c.post(`/clinical-assessments/${orig.id}/revise`, {})).status).toBe(409);
    await c.patch(`/clinical-assessments/${rev.body.data.id}`, { revision: 0, observedMovement: '경과 반영' });
    expect((await c.post(`/clinical-assessments/${rev.body.data.id}/finalize`, { revision: 1 })).body.data.status).toBe('FINALIZED');
    const original = await t.prisma.clinicalAssessment.findUniqueOrThrow({ where: { id: orig.id } });
    expect(original.status).toBe('SUPERSEDED');
    expect(original.observedMovement).toBe(content.observedMovement);
  });

  it('환자 공개 범위: 공개·완료 기록만, 내부 메모 필드 없음 / DRAFT·INTERNAL은 404', async () => {
    const c = await as(t, W.A.t1.email);
    const internal = (await c.post(`/patients/${W.A.p1.patientId}/clinical-assessments`, { ...content, visibility: 'INTERNAL' })).body.data;
    await c.post(`/clinical-assessments/${internal.id}/finalize`, { revision: 0 });
    const draft = (await c.post(`/patients/${W.A.p1.patientId}/clinical-assessments`, content)).body.data;
    const patient = await as(t, W.A.p1.email);
    const list = await patient.get(`/patients/${W.A.p1.patientId}/clinical-assessments`);
    expect(list.status).toBe(200);
    expect(list.body.data.length).toBeGreaterThan(0);
    expect(JSON.stringify(list.body.data)).not.toMatch(/SECRET-NOTE|therapistNote/);
    expect(list.body.data.every((a: { status: string; visibility: string }) => a.status === 'FINALIZED' && a.visibility === 'PATIENT_VISIBLE')).toBe(true);
    expect((await patient.get(`/clinical-assessments/${internal.id}`)).status).toBe(404);
    expect((await patient.get(`/clinical-assessments/${draft.id}`)).status).toBe(404);
    expect((await patient.post(`/patients/${W.A.p1.patientId}/clinical-assessments`, content)).status).toBe(403);
  });

  it('비담당 치료사 작성 거부(404 + 감사), 다른 치료사의 DRAFT 수정 403', async () => {
    const t2 = await as(t, W.A.t2.email);
    expect((await t2.post(`/patients/${W.A.p1.patientId}/clinical-assessments`, content)).status).toBe(404);
    expect(await t.prisma.auditLog.count({ where: { action: 'ACCESS_DENIED', actorUserId: W.A.t2.user.id } })).toBeGreaterThan(0);
    // 공동 담당이어도 작성자가 아니면 DRAFT 수정 불가
    await W.f.assign(W.A.org.id, W.A.t2.therapistId!, W.A.p1.patientId!);
    const t1 = await as(t, W.A.t1.email);
    const draft = (await t1.post(`/patients/${W.A.p1.patientId}/clinical-assessments`, content)).body.data;
    expect((await t2.patch(`/clinical-assessments/${draft.id}`, { revision: 0, observedMovement: 'x' })).status).toBe(403);
  });

  it('감사 로그에 평가 원문이 저장되지 않는다', async () => {
    const logs = await t.prisma.auditLog.findMany({ where: { resourceType: 'ClinicalAssessment' } });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toMatch(/SECRET-NOTE|계단|손 지지/);
  });

  describe('재활 목표', () => {
    it('생성·수정·상태 변경(ACHIEVED는 achievedAt 기록) / revision 충돌 409', async () => {
      const c = await as(t, W.A.t1.email);
      const g = await c.post(`/patients/${W.A.p1.patientId}/goals`, { title: '목표 A', targetDate: '2027-02-28' });
      expect(g.status).toBe(201);
      expect(g.body.data).toEqual(expect.objectContaining({ status: 'NOT_STARTED', visibility: 'PATIENT_VISIBLE', revision: 0 }));
      const s = await c.patch(`/rehab-goals/${g.body.data.id}/status`, { revision: 0, status: 'ACHIEVED' });
      expect(s.body.data.achievedAt).toBeTruthy();
      expect((await c.patch(`/rehab-goals/${g.body.data.id}`, { revision: 0, title: 'stale' })).status).toBe(409);
      const back = await c.patch(`/rehab-goals/${g.body.data.id}/status`, { revision: 1, status: 'IN_PROGRESS' });
      expect(back.body.data.achievedAt).toBeNull();
    });

    it('환자는 공개 목표만 보고, 목표를 변경할 수 없다(403)', async () => {
      const c = await as(t, W.A.t1.email);
      await c.post(`/patients/${W.A.p1.patientId}/goals`, { title: '내부 목표', visibility: 'INTERNAL' });
      const patient = await as(t, W.A.p1.email);
      const list = await patient.get(`/patients/${W.A.p1.patientId}/goals`);
      expect(list.body.data.every((g: { visibility: string }) => g.visibility === 'PATIENT_VISIBLE')).toBe(true);
      const goalId = list.body.data[0].id;
      expect((await patient.patch(`/rehab-goals/${goalId}/status`, { revision: 0, status: 'ACHIEVED' })).status).toBe(403);
      expect((await patient.patch(`/rehab-goals/${goalId}`, { revision: 0, title: '바꿈' })).status).toBe(403);
    });

    it('다른 기관 목표 조회·수정 404', async () => {
      const b = await as(t, W.B.t1.email);
      const goal = await t.prisma.rehabGoal.findFirstOrThrow({ where: { organizationId: W.A.org.id } });
      expect((await b.patch(`/rehab-goals/${goal.id}`, { revision: goal.revision, title: 'x' })).status).toBe(404);
      expect((await b.get(`/patients/${W.A.p1.patientId}/goals`)).status).toBe(404);
    });
  });
});
