import { Client, createApp, fixtures, PASSWORD, setTestEnv, type TestApp } from './helpers.js';

setTestEnv();

describe('프로필 · 비밀번호 변경 · 치료사 초대', () => {
  let t: TestApp;
  let f: ReturnType<typeof fixtures>;
  let orgId: string;
  let otherOrgId: string;
  const NEW_PASSWORD = 'a brand new passphrase 2027';

  beforeAll(async () => {
    t = await createApp();
    f = fixtures(t.prisma);
    orgId = (await f.org()).id;
    otherOrgId = (await f.org()).id;
  });
  afterAll(() => t.close());

  const as = async (email: string, password = PASSWORD) => {
    const c = new Client(t.app);
    expect((await c.login(email, password)).status).toBe(200);
    return c;
  };

  describe('PATCH /users/me', () => {
    it('name만 수정, 감사 로그 기록', async () => {
      const m = await f.member(orgId, 'PATIENT');
      const c = await as(m.email);
      const r = await c.patch('/users/me', { name: '  바뀐 이름  ' });
      expect(r.status).toBe(200);
      expect(r.body.data.name).toBe('바뀐 이름');
      expect(await t.prisma.auditLog.count({ where: { action: 'PROFILE_UPDATED', actorUserId: m.user.id } })).toBe(1);
    });

    it.each([['role', 'ADMIN'], ['organizationId', '0de30000-0000-7000-8001-000000000002'], ['status', 'SUSPENDED'], ['passwordHash', 'x'], ['email', 'new@example.test']])(
      'Mass Assignment 차단: %s 포함 → 400, 값 변경 없음',
      async (field, value) => {
        const m = await f.member(orgId, 'PATIENT');
        const c = await as(m.email);
        const r = await c.patch('/users/me', { name: '정상', [field]: value });
        expect(r.status).toBe(400);
        const u = await t.prisma.user.findUniqueOrThrow({ where: { id: m.user.id }, include: { memberships: true } });
        expect(u.email).toBe(m.email);
        expect(u.status).toBe('ACTIVE');
        expect(u.memberships[0]!.role).toBe('PATIENT');
      },
    );
  });

  describe('PATCH /auth/password', () => {
    it('현재 비밀번호 불일치 → 400, 세션 유지', async () => {
      const m = await f.member(orgId, 'PATIENT');
      const c = await as(m.email);
      const r = await c.patch('/auth/password', { currentPassword: 'not-my-password-123', newPassword: NEW_PASSWORD });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect((await c.get('/auth/me')).status).toBe(200);
    });

    it('새 비밀번호 정책 위반 → 400', async () => {
      const m = await f.member(orgId, 'PATIENT');
      const c = await as(m.email);
      expect((await c.patch('/auth/password', { currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(400);
    });

    it('변경 성공 → 모든 기기 세션 폐기, 새 비밀번호로만 로그인', async () => {
      const m = await f.member(orgId, 'THERAPIST');
      const c1 = await as(m.email);
      const c2 = await as(m.email);
      const r = await c1.patch('/auth/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ reauthenticationRequired: true });
      expect(r.body.data.revokedSessions).toBeGreaterThanOrEqual(2);
      expect((await c1.get('/auth/me')).status).toBe(401);
      expect((await c2.get('/auth/me')).status).toBe(401);
      expect((await new Client(t.app).login(m.email, PASSWORD)).status).toBe(401);
      expect((await new Client(t.app).login(m.email, NEW_PASSWORD)).status).toBe(200);
      const audit = JSON.stringify(await t.prisma.auditLog.findMany({ where: { action: 'PASSWORD_CHANGED', actorUserId: m.user.id } }));
      expect(audit).not.toContain(NEW_PASSWORD);
      expect(audit).not.toContain(PASSWORD);
    });
  });

  describe('치료사 초대', () => {
    async function invite(email: string) {
      const admin = await f.member(orgId, 'ADMIN');
      const ac = await as(admin.email);
      const r = await ac.post(`/organizations/${orgId}/invitations`, { email, role: 'THERAPIST' });
      expect(r.status).toBe(201);
      return { r, admin, ac, token: r.body.data.devInvitationToken as string };
    }

    it('ADMIN이 자기 기관에 발급, DB에는 해시만 저장, 로그에 토큰 없음', async () => {
      const email = `inv-${Date.now()}@example.test`;
      const { r, token } = await invite(email);
      expect(r.body.data).toMatchObject({ email, role: 'THERAPIST', organizationId: orgId });
      expect(token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
      const row = await t.prisma.therapistInvitation.findUniqueOrThrow({ where: { id: r.body.data.id } });
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(token);
      expect(t.logs.join('\n')).not.toContain(token);
    });

    it('ADMIN 이외 역할(PATIENT·THERAPIST)은 발급 불가, ADMIN 역할 초대는 거부', async () => {
      const th = await f.member(orgId, 'THERAPIST');
      expect((await (await as(th.email)).post(`/organizations/${orgId}/invitations`, { email: 'z@example.test', role: 'THERAPIST' })).status).toBe(403);
      const admin = await f.member(orgId, 'ADMIN');
      const r = await (await as(admin.email)).post(`/organizations/${orgId}/invitations`, { email: 'z@example.test', role: 'ADMIN' });
      expect(r.status).toBe(400);
    });

    it('신규 계정 수락 → User + THERAPIST Membership 생성, 재사용 불가', async () => {
      const email = `newth-${Date.now()}@example.test`;
      const { token } = await invite(email);
      const anon = await new Client(t.app).csrf();
      const preview = await anon.post('/auth/invitations/preview', { token });
      expect(preview.body.data).toMatchObject({ email, accountExists: false });
      const r = await anon.post('/auth/invitations/accept', { token, name: '새 치료사', password: NEW_PASSWORD });
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ organizationId: orgId, role: 'THERAPIST', accountCreated: true });
      const login = await new Client(t.app).login(email, NEW_PASSWORD);
      expect(login.body.data.activeMembership.role).toBe('THERAPIST');
      expect((await anon.post('/auth/invitations/accept', { token, name: '재사용', password: NEW_PASSWORD })).status).toBe(400);
    });

    it('기존 계정: 로그인하지 않았거나 다른 계정이면 거부, 초대로 비밀번호를 바꿀 수 없음', async () => {
      const existing = await f.member(otherOrgId, 'THERAPIST');
      const { token } = await invite(existing.email);
      const anon = await new Client(t.app).csrf();
      const r1 = await anon.post('/auth/invitations/accept', { token, name: '탈취', password: 'attacker chosen password!' });
      expect(r1.status).toBe(401);
      expect((await new Client(t.app).login(existing.email, 'attacker chosen password!')).status).toBe(401);
      expect((await new Client(t.app).login(existing.email, PASSWORD)).status).toBe(200);

      const stranger = await f.member(otherOrgId, 'PATIENT');
      const sc = await as(stranger.email);
      expect((await sc.post('/auth/invitations/accept', { token })).status).toBe(401);

      const owner = await as(existing.email);
      const ok = await owner.post('/auth/invitations/accept', { token });
      expect(ok.status).toBe(200);
      expect(ok.body.data.accountCreated).toBe(false);
      expect((await owner.get('/auth/me')).body.data.memberships).toHaveLength(2);
    });

    it('만료·폐기된 초대는 400 AUTH_INVITATION_INVALID, 새 초대 발급 시 이전 초대 폐기', async () => {
      const email = `exp-${Date.now()}@example.test`;
      const first = await invite(email);
      const second = await invite(email);
      const anon = await new Client(t.app).csrf();
      const revoked = await anon.post('/auth/invitations/accept', { token: first.token, name: '이름', password: NEW_PASSWORD });
      expect(revoked.status).toBe(400);
      expect(revoked.body.error.code).toBe('AUTH_INVITATION_INVALID');
      await t.prisma.therapistInvitation.update({ where: { id: second.r.body.data.id }, data: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 5000) } });
      expect((await anon.post('/auth/invitations/accept', { token: second.token, name: '이름', password: NEW_PASSWORD })).status).toBe(400);
    });
  });

  describe('감사 로그 조회(ADMIN)', () => {
    it('자기 기관 로그만, 민감 값 없음', async () => {
      const admin = await f.member(orgId, 'ADMIN');
      const ac = await as(admin.email);
      const r = await ac.get(`/organizations/${orgId}/audit-logs`);
      expect(r.status).toBe(200);
      expect(r.body.data.length).toBeGreaterThan(0);
      const raw = JSON.stringify(r.body);
      expect(raw).not.toContain(PASSWORD);
      expect(raw).not.toMatch(/tokenHash|passwordHash/);
    });
  });
});
