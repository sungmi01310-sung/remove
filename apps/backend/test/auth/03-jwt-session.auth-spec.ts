import { Client, craftJwt, createApp, decodeJwt, fixtures, setTestEnv, type TestApp } from './helpers.js';

setTestEnv();

type Member = Awaited<ReturnType<ReturnType<typeof fixtures>['member']>>;

describe('JWT 검증 + 서버 세션 상태', () => {
  let t: TestApp;
  let f: ReturnType<typeof fixtures>;
  let orgId: string;

  beforeAll(async () => {
    t = await createApp();
    f = fixtures(t.prisma);
    orgId = (await f.org()).id;
  });
  afterAll(() => t.close());

  async function loggedIn(role: 'PATIENT' | 'THERAPIST' | 'ADMIN' = 'PATIENT') {
    const m = await f.member(orgId, role);
    const c = new Client(t.app);
    expect((await c.login(m.email)).status).toBe(200);
    return { c, m, payload: decodeJwt(c.cookie('remove_at')!) };
  }

  const withAccess = async (c: Client, token: string) => {
    c.jar.set('remove_at', token);
    return c.get('/auth/me');
  };

  it('정상 Access Token → 200, payload는 sub·sid·membershipId·organizationId·role·iss·aud', async () => {
    const { c, m, payload } = await loggedIn();
    expect((await c.get('/auth/me')).status).toBe(200);
    expect(payload).toMatchObject({ sub: m.user.id, membershipId: m.membershipId, organizationId: orgId, role: 'PATIENT', iss: 'remove-api', aud: 'remove-web' });
    expect((payload.exp as number) - (payload.iat as number)).toBe(900);
  });

  it('Cookie 없음 → 401 AUTH_UNAUTHORIZED, Authorization: Bearer 헤더는 사용하지 않는다', async () => {
    const { c } = await loggedIn();
    const token = c.cookie('remove_at')!;
    const anon = new Client(t.app);
    const res = await anon.get('/auth/me', { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_UNAUTHORIZED');
  });

  it('만료된 JWT → 401 AUTH_TOKEN_EXPIRED', async () => {
    const { c, payload } = await loggedIn();
    const now = Math.floor(Date.now() / 1000);
    const res = await withAccess(c, craftJwt({ ...payload, iat: now - 1000, exp: now - 10 }));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_TOKEN_EXPIRED');
  });

  it.each([
    ['payload 변조(역할 ADMIN으로 상승)', (p: Record<string, unknown>, tok: string) => `${tok.split('.')[0]}.${Buffer.from(JSON.stringify({ ...p, role: 'ADMIN' })).toString('base64url')}.${tok.split('.')[2]}`],
    ['다른 키로 서명', (p: Record<string, unknown>) => craftJwt(p, { secret: 'attacker-controlled-secret-value-0000000000' })],
    ['alg=none', (p: Record<string, unknown>) => craftJwt(p, { alg: 'none' })],
    ['alg=HS512(허용되지 않은 알고리즘)', (p: Record<string, unknown>) => craftJwt(p, { alg: 'HS512' })],
    ['issuer 불일치', (p: Record<string, unknown>) => craftJwt({ ...p, iss: 'evil-issuer' })],
    ['audience 불일치', (p: Record<string, unknown>) => craftJwt({ ...p, aud: 'other-app' })],
    ['형식 오류 토큰', () => 'not.a.jwt'],
  ])('%s → 401', async (_name, make) => {
    const { c, payload } = await loggedIn();
    const res = await withAccess(c, make(payload, c.cookie('remove_at')!));
    expect(res.status).toBe(401);
  });

  it('서명이 유효해도 role 클레임은 권한 근거가 아니다(DB 역할 사용)', async () => {
    const { c, payload } = await loggedIn('PATIENT');
    const forged = craftJwt({ ...payload, role: 'ADMIN' }); // 서명 키를 안다고 가정해도
    const res = await withAccess(c, forged);
    expect(res.status).toBe(200);
    expect(res.body.data.activeMembership.role).toBe('PATIENT');
    expect((await c.get(`/organizations/${orgId}/members`)).status).toBe(403);
  });

  it('세션 폐기 후 기존 JWT 사용 → 401 AUTH_SESSION_REVOKED', async () => {
    const { c, payload } = await loggedIn();
    await t.prisma.authSession.update({ where: { id: payload.sid as string }, data: { revokedAt: new Date(), revokeReason: 'SESSION_REVOKED' } });
    const res = await c.get('/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_SESSION_REVOKED');
  });

  it('계정 비활성화 후 기존 JWT 사용 → 403 AUTH_ACCOUNT_INACTIVE', async () => {
    const { c, m } = await loggedIn();
    await t.prisma.user.update({ where: { id: m.user.id }, data: { status: 'INACTIVE' } });
    const res = await c.get('/auth/me');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('AUTH_ACCOUNT_INACTIVE');
  });

  it('Membership 비활성화 후 이전 권한(JWT) 사용 거부', async () => {
    const { c, m } = await loggedIn('THERAPIST');
    expect((await c.get('/therapists/me/patients')).status).toBe(200);
    await t.prisma.membership.update({ where: { id: m.membershipId }, data: { status: 'INACTIVE' } });
    expect((await c.get('/therapists/me/patients')).status).toBe(403);
  });

  // STEP 20에서 세션 확인을 SQL 한 번으로 합쳤다. 합치기 전과 같은 항목을 모두 확인하는지 본다.
  it.each([
    ['사용자 삭제 표시', 403, (x: { m: Member }) => t.prisma.user.update({ where: { id: x.m.user.id }, data: { deletedAt: new Date() } })],
    ['환자 삭제 표시', 403, (x: { m: Member }) => t.prisma.patient.updateMany({ where: { membershipId: x.m.membershipId }, data: { deletedAt: new Date() } })],
    ['기관 비활성', 403, (x: { org: string }) => t.prisma.organization.update({ where: { id: x.org }, data: { isActive: false } })],
    ['기관 삭제 표시', 403, (x: { org: string }) => t.prisma.organization.update({ where: { id: x.org }, data: { deletedAt: new Date() } })],
  ])('로그인 뒤 %s → 기존 JWT 거부', async (_name, status, change) => {
    const org = (await f.org()).id;
    const m = await f.member(org, 'PATIENT');
    const c = new Client(t.app);
    expect((await c.login(m.email)).status).toBe(200);
    expect((await c.get('/auth/me')).status).toBe(200);
    await change({ m, org });
    expect((await c.get('/auth/me')).status).toBe(status);
  });

  it('다른 사용자나 다른 소속으로 바꾼 JWT는 세션이 살아 있어도 거부', async () => {
    const a = await loggedIn();
    const b = await loggedIn('ADMIN');
    expect((await withAccess(a.c, craftJwt({ ...a.payload, sub: b.payload.sub }))).status).toBe(401);
    expect((await withAccess(a.c, craftJwt({ ...a.payload, membershipId: b.payload.membershipId }))).status).toBe(401);
    expect((await withAccess(a.c, craftJwt({ ...a.payload, organizationId: (await f.org()).id }))).status).toBe(401);
  });

  it('세션의 절대 만료 시각이 지나면 Access Token이 유효 기간 안이어도 거부', async () => {
    const { c, payload } = await loggedIn();
    await t.prisma.authSession.update({ where: { id: payload.sid as string }, data: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 10_000) } });
    expect((await c.get('/auth/me')).status).toBe(401);
  });

  it('@Public 범위: Health·CSRF만 공개이고 보호 API는 모두 401', async () => {
    const anon = new Client(t.app);
    expect((await anon.get('/health/live')).status).toBe(200);
    expect((await anon.get('/auth/csrf')).status).toBe(200);
    for (const p of ['/auth/me', '/auth/sessions', '/users/me', '/patients/me', `/patients/${orgId}`, '/therapists/me/patients', `/organizations/${orgId}/members`]) {
      expect((await anon.get(p)).status).toBe(401);
    }
  });
});
