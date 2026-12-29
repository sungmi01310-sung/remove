import { Client, createApp, fixtures, PASSWORD, setTestEnv, type TestApp } from './helpers.js';

setTestEnv();

describe('POST /auth/login', () => {
  let t: TestApp;
  let f: ReturnType<typeof fixtures>;
  let orgId: string;

  beforeAll(async () => {
    t = await createApp();
    f = fixtures(t.prisma);
    orgId = (await f.org()).id;
  });
  afterAll(() => t.close());

  it('정상 로그인: 서버 Membership 역할 반환 + 보안 Cookie 설정 + 응답에 토큰·해시 없음', async () => {
    const m = await f.member(orgId, 'THERAPIST');
    const c = new Client(t.app);
    const res = await c.login(m.email);
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ email: m.email });
    expect(res.body.data.activeMembership).toMatchObject({ organizationId: orgId, role: 'THERAPIST', therapistId: m.therapistId });
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/passwordHash|tokenHash|refresh/i);
    expect(raw).not.toContain(c.cookie('remove_at')!);

    const cookies = res.headers['set-cookie'] as unknown as string[];
    const at = cookies.find((x) => x.startsWith('remove_at='))!;
    const rt = cookies.find((x) => x.startsWith('remove_rt='))!;
    const cs = cookies.find((x) => x.startsWith('remove_csrf='))!;
    expect(at).toMatch(/HttpOnly/);
    expect(at).toMatch(/Path=\/api(;|$)/);
    expect(at).toMatch(/SameSite=Lax/);
    expect(at).toMatch(/Max-Age=900/);
    expect(rt).toMatch(/HttpOnly/);
    expect(rt).toMatch(/Path=\/api\/v1\/auth/);
    expect(cs).not.toMatch(/HttpOnly/); // JS가 읽어 헤더로 보내야 함
    expect(at).not.toMatch(/Secure/); // test 환경(HTTP) — 운영은 env 검증이 Secure 강제

    const user = await t.prisma.user.findUniqueOrThrow({ where: { id: m.user.id } });
    expect(user.lastLoginAt).not.toBeNull();
    const refreshRow = await t.prisma.refreshCredential.findFirstOrThrow({ where: { session: { userId: m.user.id } } });
    expect(refreshRow.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(refreshRow.tokenHash).not.toBe(c.cookie('remove_rt'));
    expect(await t.prisma.auditLog.count({ where: { action: 'LOGIN', actorUserId: m.user.id } })).toBe(1);
  });

  it('잘못된 비밀번호와 없는 이메일은 같은 401·같은 메시지', async () => {
    const m = await f.member(orgId, 'PATIENT');
    const wrong = await new Client(t.app).login(m.email, 'definitely-not-the-password');
    const missing = await new Client(t.app).login('nobody-here@example.test', 'definitely-not-the-password');
    for (const r of [wrong, missing]) {
      expect(r.status).toBe(401);
      expect(r.body.error).toEqual({ code: 'AUTH_INVALID_CREDENTIALS', message: '이메일 또는 비밀번호를 확인해주세요.' });
    }
    expect(wrong.headers['set-cookie']?.toString() ?? '').not.toMatch(/remove_at=/);
  });

  it('존재하지 않는 계정도 해시 검증 경로를 거친다(응답 시간 차이가 작다)', async () => {
    const m = await f.member(orgId, 'PATIENT');
    const time = async (email: string) => {
      const c = await new Client(t.app).csrf();
      const s = performance.now();
      await c.post('/auth/login', { email, password: 'definitely-not-the-password' });
      return performance.now() - s;
    };
    await time(m.email); // 워밍업
    const existing = (await time(m.email)) + (await time(m.email));
    const missing = (await time('ghost-user@example.test')) + (await time('ghost-user2@example.test'));
    // 더미 해시 검증이 없다면 missing이 수십 배 빠르다(Argon2id ~100ms+). 비율로 느슨하게 확인
    expect(missing / existing).toBeGreaterThan(0.5);
  });

  it('비활성(SUSPENDED) 계정은 비밀번호가 맞아도 403 AUTH_ACCOUNT_INACTIVE', async () => {
    const m = await f.member(orgId, 'PATIENT');
    await t.prisma.user.update({ where: { id: m.user.id }, data: { status: 'SUSPENDED' } });
    const res = await new Client(t.app).login(m.email);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('AUTH_ACCOUNT_INACTIVE');
  });

  it('활성 Membership이 없으면 로그인 제한(403)', async () => {
    const m = await f.member(orgId, 'THERAPIST', { status: 'INACTIVE' });
    const res = await new Client(t.app).login(m.email);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('AUTH_ACCOUNT_INACTIVE');
  });

  it('비활성 기관의 Membership으로는 로그인할 수 없다', async () => {
    const o = await f.org();
    const m = await f.member(o.id, 'PATIENT');
    await t.prisma.organization.update({ where: { id: o.id }, data: { isActive: false } });
    expect((await new Client(t.app).login(m.email)).status).toBe(403);
  });

  it('bcrypt(STEP 03 Seed) 해시도 검증되며 로그인 후 Argon2id로 재해싱된다', async () => {
    const bcrypt = (await import('bcryptjs')).default;
    const m = await f.member(orgId, 'PATIENT');
    await t.prisma.user.update({ where: { id: m.user.id }, data: { passwordHash: await bcrypt.hash(PASSWORD, 10) } });
    expect((await new Client(t.app).login(m.email)).status).toBe(200);
    const u = await t.prisma.user.findUniqueOrThrow({ where: { id: m.user.id } });
    expect(u.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('로그와 감사 로그에 비밀번호·토큰이 남지 않는다', async () => {
    const m = await f.member(orgId, 'PATIENT');
    const c = new Client(t.app);
    await c.login(m.email);
    await c.post('/auth/refresh');
    await new Client(t.app).login(m.email, 'wrong-password-attempt-xyz');
    const logs = t.logs.join('\n');
    for (const secret of [PASSWORD, 'wrong-password-attempt-xyz', c.cookie('remove_at')!, c.cookie('remove_rt')!]) expect(logs).not.toContain(secret);
    const audits = JSON.stringify(await t.prisma.auditLog.findMany({ where: { actorUserId: m.user.id } }));
    for (const secret of [PASSWORD, 'wrong-password-attempt-xyz', c.cookie('remove_rt')!, m.email]) expect(audits).not.toContain(secret);
  });
});
