import { randomUUID } from 'node:crypto';
import { Client } from '../auth/helpers.js';
import { as, createApp, createPlan, FIXED_NOW, setTestEnv, world, type TestApp } from './helpers.js';

setTestEnv({ APP_FIXED_NOW: FIXED_NOW });

describe('환자 CRM · 등록 · 상태 관리', () => {
  let t: TestApp;
  let W: Awaited<ReturnType<typeof world>>;

  beforeAll(async () => {
    t = await createApp();
    W = await world(t);
  });
  afterAll(() => t.close());

  describe('목록 · 검색 · 필터 · 페이지네이션', () => {
    it('치료사: 담당 환자만 반환하고 활성 프로그램·최근 활동을 포함한다', async () => {
      const c = await as(t, W.A.t1.email);
      const r = await c.get('/patients');
      expect(r.status).toBe(200);
      expect(r.body.data.items.map((p: { patientId: string }) => p.patientId)).toEqual([W.A.p1.patientId]);
      expect(r.body.data.items[0]).toEqual(expect.objectContaining({ activePlanCount: 0, lastActivityAt: null, status: 'ACTIVE' }));
      expect(r.body.data.meta).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
    });

    it('관리자: 기관 전체 운영 목록(임상 필드 없음), 다른 기관 환자 제외', async () => {
      const c = await as(t, W.A.admin.email);
      const r = await c.get('/patients?limit=2&sortBy=patientCode&sortOrder=asc');
      expect(r.status).toBe(200);
      expect(r.body.data.meta.total).toBe(3);
      expect(r.body.data.items).toHaveLength(2);
      const json = JSON.stringify(r.body.data);
      expect(json).not.toMatch(/activePlanCount|lastActivityAt|assessment|checkIn|discomfort/);
      expect(json).not.toContain(W.B.p1.patientId);
      const page2 = await c.get('/patients?limit=2&page=2&sortBy=patientCode&sortOrder=asc');
      expect(page2.body.data.items).toHaveLength(1);
    });

    it('검색(환자 코드·이름)과 상태 필터는 서버에서 처리한다', async () => {
      const c = await as(t, W.A.admin.email);
      const code = (await t.prisma.patient.findUniqueOrThrow({ where: { id: W.A.p2.patientId! } })).patientCode;
      const r = await c.get(`/patients?search=${encodeURIComponent(code.toLowerCase())}`);
      expect(r.body.data.items.map((p: { patientId: string }) => p.patientId)).toEqual([W.A.p2.patientId]);
      expect((await c.get('/patients?status=ARCHIVED')).body.data.items).toHaveLength(0);
    });

    it('허용되지 않은 정렬 필드·과도한 limit은 400', async () => {
      const c = await as(t, W.A.admin.email);
      expect((await c.get('/patients?sortBy=email')).status).toBe(400);
      expect((await c.get('/patients?limit=1000')).status).toBe(400);
    });

    it('환자는 전체 환자 목록에 접근할 수 없다(403)', async () => {
      const c = await as(t, W.A.p1.email);
      const r = await c.get('/patients');
      expect(r.status).toBe(403);
    });
  });

  describe('상세 조회 · 역할별 DTO', () => {
    it('환자 본인: SELF 상세, 다른 환자 404', async () => {
      const c = await as(t, W.A.p1.email);
      const me = await c.get('/patients/me');
      expect(me.body.data).toEqual(expect.objectContaining({ id: W.A.p1.patientId, view: 'SELF' }));
      expect((await c.get(`/patients/${W.A.p2.patientId}`)).status).toBe(404);
    });

    it('담당 치료사: CLINICAL 상세 / 같은 기관 비담당 404 / 다른 기관 404 / 임의 ID 404', async () => {
      const c = await as(t, W.A.t1.email);
      expect((await c.get(`/patients/${W.A.p1.patientId}`)).body.data.view).toBe('CLINICAL');
      expect((await c.get(`/patients/${W.A.p3.patientId}`)).status).toBe(404);
      expect((await c.get(`/patients/${W.B.p1.patientId}`)).status).toBe(404);
      expect((await c.get(`/patients/${randomUUID()}`)).status).toBe(404);
    });

    it('관리자: 임상 상세 404(감사 로그) · 운영 상세만 200', async () => {
      const c = await as(t, W.A.admin.email);
      expect((await c.get(`/patients/${W.A.p1.patientId}`)).status).toBe(404);
      expect((await c.get(`/patients/${W.A.p1.patientId}/clinical-assessments`)).status).toBe(403);
      const op = await c.get(`/patients/${W.A.p1.patientId}/operational`);
      expect(op.status).toBe(200);
      expect(op.body.data.view).toBe('OPERATIONAL');
      expect(await t.prisma.auditLog.count({ where: { action: 'ACCESS_DENIED', actorUserId: W.A.admin.user.id, resourceId: W.A.p1.patientId! } })).toBeGreaterThan(0);
    });

    it('다른 기관 관리자는 운영 상세도 404', async () => {
      const c = await as(t, W.B.admin.email);
      expect((await c.get(`/patients/${W.A.p1.patientId}/operational`)).status).toBe(404);
    });

    it('organizationId 변조: 다른 기관 운영 요약 403', async () => {
      const c = await as(t, W.A.admin.email);
      expect((await c.get(`/organizations/${W.B.org.id}/operational-summary`)).status).toBe(403);
      expect((await c.get(`/organizations/${W.A.org.id}/operational-summary`)).status).toBe(200);
    });
  });

  describe('환자 등록(일회성 초대) · 안전한 계정 연결', () => {
    it('신규 계정: 초대 → 수락 시 Membership·Patient가 예약 코드로 생성되고 감사 로그가 남는다', async () => {
      const admin = await as(t, W.A.admin.email);
      const code = `NEW-${randomUUID().slice(0, 6)}`;
      const r = await admin.post('/patients', { email: `new-${randomUUID().slice(0, 6)}@example.test`, displayName: '신규 환자', patientCode: code, birthYear: 1990 });
      expect(r.status).toBe(201);
      expect(r.body.data.devInvitationToken).toBeTruthy();
      expect(JSON.stringify(r.body.data)).not.toMatch(/existingAccount|tokenHash/);
      const pending = await admin.get('/patients/invitations');
      expect(pending.body.data.some((i: { patientCode: string }) => i.patientCode === code)).toBe(true);

      const guest = await new Client(t.app).csrf();
      const accepted = await guest.post('/auth/invitations/accept', { token: r.body.data.devInvitationToken, name: '신규 환자', password: 'correct horse battery staple' });
      expect(accepted.status).toBe(200);
      expect(accepted.body.data.role).toBe('PATIENT');
      const patient = await t.prisma.patient.findFirstOrThrow({ where: { organizationId: W.A.org.id, patientCode: code } });
      expect(patient).toEqual(expect.objectContaining({ displayName: '신규 환자', birthYear: 1990, status: 'ACTIVE' }));
      expect(await t.prisma.auditLog.count({ where: { action: 'PATIENT_REGISTERED', resourceId: patient.id } })).toBe(1);
    });

    it('기존 계정 이메일: 다른 사람이 토큰으로 수락할 수 없고(401), 본인 로그인 시에만 추가 Membership으로 연결 — 기존 소속 유지', async () => {
      const admin = await as(t, W.A.admin.email);
      // 기관 B 환자 계정을 기관 A에 환자로 초대
      const code = `LINK-${randomUUID().slice(0, 6)}`;
      const r = await admin.post('/patients', { email: W.B.p1.email, displayName: '연결 환자', patientCode: code });
      expect(r.status).toBe(201);
      const token = r.body.data.devInvitationToken as string;
      const attacker = await new Client(t.app).csrf();
      expect((await attacker.post('/auth/invitations/accept', { token, name: '공격자', password: 'correct horse battery staple' })).status).toBe(401);
      const otherUser = await as(t, W.A.p3.email);
      expect((await otherUser.post('/auth/invitations/accept', { token })).status).toBe(401);
      expect(await t.prisma.membership.count({ where: { organizationId: W.A.org.id, userId: W.B.p1.user.id } })).toBe(0);

      const owner = await as(t, W.B.p1.email);
      expect((await owner.post('/auth/invitations/accept', { token })).status).toBe(200);
      expect(await t.prisma.membership.count({ where: { userId: W.B.p1.user.id } })).toBe(2);
      expect(await t.prisma.membership.count({ where: { organizationId: W.B.org.id, userId: W.B.p1.user.id, status: 'ACTIVE' } })).toBe(1);
    });

    it('이미 소속된 사용자·사용 중인 환자 코드는 409', async () => {
      const admin = await as(t, W.A.admin.email);
      expect((await admin.post('/patients', { email: W.A.p1.email, displayName: 'x', patientCode: `X-${randomUUID().slice(0, 6)}` })).status).toBe(409);
      const used = (await t.prisma.patient.findUniqueOrThrow({ where: { id: W.A.p1.patientId! } })).patientCode;
      const dup = await admin.post('/patients', { email: `dup-${randomUUID().slice(0, 6)}@example.test`, displayName: 'x', patientCode: used });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('PATIENT_CODE_TAKEN');
    });

    it('치료사·환자는 환자를 등록할 수 없다(403)', async () => {
      for (const email of [W.A.t1.email, W.A.p1.email]) {
        const c = await as(t, email);
        expect((await c.post('/patients', { email: 'x@example.test', displayName: 'x', patientCode: 'XX-1' })).status).toBe(403);
      }
    });
  });

  describe('환자 정보 수정 · 상태 관리', () => {
    it('허용 필드만 수정(Mass Assignment 차단): organizationId·status 같은 필드는 400', async () => {
      const admin = await as(t, W.A.admin.email);
      expect((await admin.patch(`/patients/${W.A.p3.patientId}`, { organizationId: W.B.org.id })).status).toBe(400);
      expect((await admin.patch(`/patients/${W.A.p3.patientId}`, { status: 'ARCHIVED' })).status).toBe(400);
      const ok = await admin.patch(`/patients/${W.A.p3.patientId}`, { displayName: '이름 변경' });
      expect(ok.status).toBe(200);
      expect(ok.body.data.displayName).toBe('이름 변경');
    });

    it('진행 중 프로그램이 있으면 DISCHARGED/ARCHIVED 거부(409), ON_HOLD는 허용', async () => {
      const therapist = await as(t, W.A.t1.email);
      await createPlan(therapist, W.A.p1.patientId!, [W.A.ex1.versionId], { activate: true });
      const admin = await as(t, W.A.admin.email);
      const r = await admin.patch(`/patients/${W.A.p1.patientId}/status`, { status: 'ARCHIVED' });
      expect(r.status).toBe(409);
      expect((await admin.patch(`/patients/${W.A.p1.patientId}/status`, { status: 'ON_HOLD' })).body.data.status).toBe('ON_HOLD');
      // ON_HOLD 환자는 운동 세션을 시작할 수 없다
      const patient = await as(t, W.A.p1.email);
      const today = (await patient.get('/patients/me/schedules/today')).body.data;
      const start = await patient.post('/exercise-sessions/start', { exerciseScheduleId: today.schedules[0].id, clientRequestId: randomUUID() });
      expect(start.status).toBe(409);
      expect(start.body.error.code).toBe('PATIENT_INACTIVE');
      expect((await admin.patch(`/patients/${W.A.p1.patientId}/status`, { status: 'ACTIVE' })).status).toBe(200);
    });

    it('ARCHIVED: 활성 담당 종료 → 치료사 접근 차단, 기록은 삭제되지 않음', async () => {
      const admin = await as(t, W.A.admin.email);
      const therapist = await as(t, W.A.t2.email);
      await therapist.post(`/patients/${W.A.p2.patientId}/goals`, { title: '보존될 목표' });
      expect((await admin.patch(`/patients/${W.A.p2.patientId}/status`, { status: 'ARCHIVED', reasonCode: 'TEST_ARCHIVE' })).status).toBe(200);
      expect((await therapist.get(`/patients/${W.A.p2.patientId}`)).status).toBe(404);
      expect(await t.prisma.rehabGoal.count({ where: { patientId: W.A.p2.patientId! } })).toBe(1);
      const ended = await t.prisma.careAssignment.findFirstOrThrow({ where: { patientId: W.A.p2.patientId! } });
      expect(ended).toEqual(expect.objectContaining({ status: 'ENDED', endReason: 'PATIENT_ARCHIVED' }));
      const log = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'PATIENT_STATUS_CHANGED', resourceId: W.A.p2.patientId! } });
      expect(log.metadata).toEqual(expect.objectContaining({ from: 'ACTIVE', to: 'ARCHIVED', endedAssignments: 1 }));
    });
  });

  it('타임라인: 역할별 범위(관리자는 임상 이벤트 없음)', async () => {
    const admin = await as(t, W.A.admin.email);
    const types = (await admin.get(`/patients/${W.A.p1.patientId}/timeline`)).body.data.items.map((e: { type: string }) => e.type);
    expect(types).toEqual(expect.arrayContaining(['PATIENT_REGISTERED', 'CARE_ASSIGNED']));
    expect(types).not.toContain('PLAN_ACTIVATED');
    const therapist = await as(t, W.A.t1.email);
    const tTypes = (await therapist.get(`/patients/${W.A.p1.patientId}/timeline`)).body.data.items.map((e: { type: string }) => e.type);
    expect(tTypes).toContain('PLAN_ACTIVATED');
  });
});
