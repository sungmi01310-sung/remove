import { randomUUID } from 'node:crypto';
import { Client, createApp, decodeJwt, fixtures, setTestEnv, type TestApp } from './helpers.js';

setTestEnv();

/**
 * 기관 A: ADMIN, 치료사 T1(환자 P1·P2 담당), 치료사 T2(P3 담당), 환자 P1·P2·P3
 * 기관 B: ADMIN, 치료사 TB(PB 담당), 환자 PB
 */
describe('RBAC · 기관 격리 · 환자 접근 정책', () => {
  let t: TestApp;
  let A: Awaited<ReturnType<typeof setup>>;
  let B: Awaited<ReturnType<typeof setup>>;

  async function setup() {
    const f = fixtures(t.prisma);
    const org = await f.org();
    const admin = await f.member(org.id, 'ADMIN');
    const t1 = await f.member(org.id, 'THERAPIST');
    const t2 = await f.member(org.id, 'THERAPIST');
    const p1 = await f.member(org.id, 'PATIENT');
    const p2 = await f.member(org.id, 'PATIENT');
    const p3 = await f.member(org.id, 'PATIENT');
    await f.assign(org.id, t1.therapistId!, p1.patientId!);
    await f.assign(org.id, t1.therapistId!, p2.patientId!);
    await f.assign(org.id, t2.therapistId!, p3.patientId!);
    await t.prisma.assessment.create({ data: { organizationId: org.id, patientId: p1.patientId!, assessmentType: 'POSTURE', capturedAt: new Date(), captureMetadata: { synthetic: true } } });
    return { org, admin, t1, t2, p1, p2, p3 };
  }

  const as = async (email: string) => {
    const c = new Client(t.app);
    expect((await c.login(email)).status).toBe(200);
    return c;
  };

  beforeAll(async () => {
    t = await createApp();
    A = await setup();
    B = await setup();
  });
  afterAll(() => t.close());

  describe('역할 기반 접근', () => {
    it('PATIENT → THERAPIST API 403 AUTH_ROLE_FORBIDDEN, ADMIN API 403', async () => {
      const c = await as(A.p1.email);
      const r1 = await c.get('/therapists/me/patients');
      expect(r1.status).toBe(403);
      expect(r1.body.error.code).toBe('AUTH_ROLE_FORBIDDEN');
      expect((await c.get(`/organizations/${A.org.id}/members`)).status).toBe(403);
      expect(await t.prisma.auditLog.count({ where: { action: 'ACCESS_DENIED', actorUserId: A.p1.user.id } })).toBeGreaterThan(0);
    });

    it('THERAPIST → ADMIN API 403', async () => {
      const c = await as(A.t1.email);
      expect((await c.get(`/organizations/${A.org.id}/members`)).status).toBe(403);
      expect((await c.post(`/organizations/${A.org.id}/invitations`, { email: 'x@example.test', role: 'THERAPIST' })).status).toBe(403);
    });

    it('역할별 정상 접근: 환자 본인 프로필, 치료사 담당 목록, 관리자 구성원 목록', async () => {
      const pc = await as(A.p1.email);
      expect((await pc.get('/patients/me')).body.data.id).toBe(A.p1.patientId);
      const tc = await as(A.t1.email);
      const assigned = (await tc.get('/therapists/me/patients')).body.data.map((p: { id: string }) => p.id).sort((a: string, b: string) => a.localeCompare(b));
      expect(assigned).toEqual([A.p1.patientId!, A.p2.patientId!].sort((a, b) => a.localeCompare(b)));
      const ac = await as(A.admin.email);
      const members = await ac.get(`/organizations/${A.org.id}/members`);
      expect(members.status).toBe(200);
      expect(members.body.data).toHaveLength(6);
      expect(JSON.stringify(members.body)).not.toMatch(/passwordHash|tokenHash|assessment|birthYear/i);
    });
  });

  describe('환자 데이터 소유권 (PatientAccessPolicy)', () => {
    it('환자: 자기 기록 200, 다른 환자 기록 404', async () => {
      const c = await as(A.p1.email);
      expect((await c.get(`/patients/${A.p1.patientId}`)).status).toBe(200);
      expect((await c.get(`/patients/${A.p1.patientId}/assessments`)).body.data).toHaveLength(1);
      const other = await c.get(`/patients/${A.p2.patientId}`);
      expect(other.status).toBe(404);
      expect(other.body.error.code).toBe('RESOURCE_NOT_FOUND');
      expect((await c.get(`/patients/${A.p2.patientId}/assessments`)).status).toBe(404);
    });

    it('치료사: 담당 환자 200, 같은 기관 비담당 환자 404', async () => {
      const c = await as(A.t1.email);
      expect((await c.get(`/patients/${A.p1.patientId}`)).status).toBe(200);
      expect((await c.get(`/patients/${A.p1.patientId}/assessments`)).status).toBe(200);
      expect((await c.get(`/patients/${A.p3.patientId}`)).status).toBe(404);
      expect((await c.get(`/patients/${A.p3.patientId}/assessments`)).status).toBe(404);
    });

    it('담당 종료(ENDED) 즉시 접근 불가', async () => {
      const c = await as(A.t2.email);
      expect((await c.get(`/patients/${A.p3.patientId}`)).status).toBe(200);
      await t.prisma.careAssignment.updateMany({ where: { therapistId: A.t2.therapistId!, patientId: A.p3.patientId! }, data: { status: 'ENDED', endedAt: new Date() } });
      expect((await c.get(`/patients/${A.p3.patientId}`)).status).toBe(404);
    });

    it('다른 기관 환자: 존재 여부와 무관하게 404 (치료사·환자 모두)', async () => {
      for (const email of [A.t1.email, A.p1.email]) {
        const c = await as(email);
        expect((await c.get(`/patients/${B.p1.patientId}`)).status).toBe(404);
        expect((await c.get(`/patients/${randomUUID()}`)).status).toBe(404);
      }
    });

    it('관리자는 같은 기관이어도 환자 임상 기록에 접근할 수 없다', async () => {
      const c = await as(A.admin.email);
      expect((await c.get(`/patients/${A.p1.patientId}`)).status).toBe(404);
      expect((await c.get(`/patients/${A.p1.patientId}/assessments`)).status).toBe(404);
      const denied = await t.prisma.auditLog.findFirst({ where: { action: 'ACCESS_DENIED', actorUserId: A.admin.user.id, resourceType: 'Patient' } });
      expect(denied).not.toBeNull();
    });

    it('patientId 형식 변조(UUID 아님) → 400', async () => {
      const c = await as(A.t1.email);
      expect((await c.get('/patients/1%20OR%201=1')).status).toBe(400);
    });
  });

  describe('기관 격리 (OrganizationGuard)', () => {
    it('다른 기관 organizationId로 변조 → 403 AUTH_ORGANIZATION_FORBIDDEN', async () => {
      const c = await as(A.admin.email);
      for (const p of [`/organizations/${B.org.id}`, `/organizations/${B.org.id}/members`, `/organizations/${B.org.id}/audit-logs`]) {
        const r = await c.get(p);
        expect(r.status).toBe(403);
        expect(r.body.error.code).toBe('AUTH_ORGANIZATION_FORBIDDEN');
      }
      expect((await c.post(`/organizations/${B.org.id}/invitations`, { email: 'evil@example.test', role: 'THERAPIST' })).status).toBe(403);
    });

    it('다른 기관 Membership 상태 변경 → 404 (자기 기관 경로를 써도 대상이 다른 기관이면 차단)', async () => {
      const c = await as(A.admin.email);
      const r = await c.patch(`/organizations/${A.org.id}/members/${B.t1.membershipId}/status`, { status: 'INACTIVE' });
      expect(r.status).toBe(404);
      expect((await t.prisma.membership.findUniqueOrThrow({ where: { id: B.t1.membershipId } })).status).toBe('ACTIVE');
    });

    it('관리자의 Membership 비활성화 → 대상의 기존 세션 즉시 무효(MEMBERSHIP_CHANGED)', async () => {
      const victim = await fixtures(t.prisma).member(A.org.id, 'THERAPIST');
      const vc = await as(victim.email);
      expect((await vc.get('/auth/me')).status).toBe(200);
      const ac = await as(A.admin.email);
      const r = await ac.patch(`/organizations/${A.org.id}/members/${victim.membershipId}/status`, { status: 'INACTIVE' });
      expect(r.status).toBe(200);
      expect(r.body.data.revokedSessions).toBe(1);
      expect((await vc.get('/auth/me')).status).toBe(401);
      expect(await t.prisma.auditLog.count({ where: { action: 'MEMBERSHIP_CHANGED', resourceId: victim.membershipId } })).toBe(1);
      // 자기 자신 변경 불가
      expect((await ac.patch(`/organizations/${A.org.id}/members/${A.admin.membershipId}/status`, { status: 'INACTIVE' })).status).toBe(403);
    });
  });

  describe('기관 전환', () => {
    it('복수 Membership 사용자: 전환 후 컨텍스트 변경, 이전 기관 Access Token 거부, 남의 Membership 전환 불가', async () => {
      const f = fixtures(t.prisma);
      const multi = await f.member(A.org.id, 'THERAPIST');
      const inB = await f.member(B.org.id, 'THERAPIST', { userId: multi.user.id });
      const c = await as(multi.email);
      const me = await c.get('/auth/me');
      expect(me.body.data.memberships).toHaveLength(2);
      const oldAccess = c.cookie('remove_at')!;

      const sw = await c.post('/auth/switch-organization', { membershipId: inB.membershipId });
      expect(sw.status).toBe(200);
      expect(sw.body.data.activeMembership.organizationId).toBe(B.org.id);
      expect(decodeJwt(c.cookie('remove_at')!).organizationId).toBe(B.org.id);
      expect((await c.get('/auth/me')).body.data.activeMembership.organizationId).toBe(B.org.id);

      const stale = new Client(t.app);
      stale.jar.set('remove_at', oldAccess);
      const r = await stale.get('/auth/me');
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('AUTH_SESSION_REVOKED');

      // 다른 사용자의 Membership으로 전환 시도
      const steal = await c.post('/auth/switch-organization', { membershipId: A.admin.membershipId });
      expect(steal.status).toBe(403);
      expect(steal.body.error.code).toBe('AUTH_ORGANIZATION_FORBIDDEN');
      expect(await t.prisma.auditLog.count({ where: { action: 'ORGANIZATION_SWITCHED', actorUserId: multi.user.id } })).toBe(1);
    });
  });

  describe('세션 소유권', () => {
    it('세션 목록에 토큰·해시 없음, 다른 사용자 세션 종료 → 404, 본인 다른 기기 종료 가능', async () => {
      const c1 = await as(A.p2.email);
      const c2 = await as(A.p2.email);
      const other = await as(A.p3.email);
      const list = await c1.get('/auth/sessions');
      expect(list.status).toBe(200);
      expect(list.body.data.length).toBeGreaterThanOrEqual(2);
      expect(list.body.data.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
      expect(JSON.stringify(list.body)).not.toMatch(/token|hash/i);

      const otherSid = decodeJwt(other.cookie('remove_at')!).sid as string;
      expect((await c1.del(`/auth/sessions/${otherSid}`)).status).toBe(404);
      expect((await other.get('/auth/me')).status).toBe(200);

      const c2Sid = decodeJwt(c2.cookie('remove_at')!).sid as string;
      expect((await c1.del(`/auth/sessions/${c2Sid}`)).status).toBe(200);
      expect((await c2.get('/auth/me')).status).toBe(401);
      expect((await c1.get('/auth/me')).status).toBe(200);
    });

    it('logout-all: 본인 모든 세션만 폐기(다른 사용자 영향 없음)', async () => {
      const a1 = await as(A.p3.email);
      const a2 = await as(A.p3.email);
      const someoneElse = await as(A.t2.email);
      const r = await a1.post('/auth/logout-all');
      expect(r.status).toBe(200);
      expect(r.body.data.revokedSessions).toBeGreaterThanOrEqual(2);
      expect((await a1.get('/auth/me')).status).toBe(401);
      expect((await a2.get('/auth/me')).status).toBe(401);
      expect((await someoneElse.get('/auth/me')).status).toBe(200);
    });
  });
});
