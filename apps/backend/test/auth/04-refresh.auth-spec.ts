import { Client, createApp, decodeJwt, fixtures, setTestEnv, type TestApp } from './helpers.js';

setTestEnv();

describe('POST /auth/refresh — Refresh Token Rotation', () => {
  let t: TestApp;
  let f: ReturnType<typeof fixtures>;
  let orgId: string;

  beforeAll(async () => {
    t = await createApp();
    f = fixtures(t.prisma);
    orgId = (await f.org()).id;
  });
  afterAll(() => t.close());

  async function loggedIn() {
    const m = await f.member(orgId, 'PATIENT');
    const c = new Client(t.app);
    expect((await c.login(m.email)).status).toBe(200);
    return { c, m, sid: decodeJwt(c.cookie('remove_at')!).sid as string };
  }

  it('유효한 Refresh → 200, Refresh·Access 모두 교체, 이전 Credential은 usedAt + replacedById', async () => {
    const { c, sid } = await loggedIn();
    const oldRt = c.cookie('remove_rt')!;
    const oldAt = c.cookie('remove_at')!;
    await new Promise((r) => setTimeout(r, 1100)); // iat가 바뀌도록
    const res = await c.post('/auth/refresh');
    expect(res.status).toBe(200);
    expect(c.cookie('remove_rt')).not.toBe(oldRt);
    expect(c.cookie('remove_at')).not.toBe(oldAt);
    expect(decodeJwt(c.cookie('remove_at')!).sid).toBe(sid); // 같은 세션
    const creds = await t.prisma.refreshCredential.findMany({ where: { sessionId: sid }, orderBy: { createdAt: 'asc' } });
    expect(creds).toHaveLength(2);
    expect(creds[0]!.usedAt).not.toBeNull();
    expect(creds[0]!.replacedById).toBe(creds[1]!.id);
    expect(creds[1]!.usedAt).toBeNull();
    expect((await c.get('/auth/me')).status).toBe(200);
  });

  it('새 Refresh의 만료 시각은 세션 절대 만료 시각을 넘지 않는다(연장 불가)', async () => {
    const { c, sid } = await loggedIn();
    const session = await t.prisma.authSession.findUniqueOrThrow({ where: { id: sid } });
    await c.post('/auth/refresh');
    await c.post('/auth/refresh');
    const latest = await t.prisma.refreshCredential.findFirstOrThrow({ where: { sessionId: sid, usedAt: null } });
    expect(latest.expiresAt.getTime()).toBe(session.expiresAt.getTime());
    const after = await t.prisma.authSession.findUniqueOrThrow({ where: { id: sid } });
    expect(after.expiresAt.getTime()).toBe(session.expiresAt.getTime());
  });

  it('이전 Refresh Token 재사용 → 401 AUTH_REFRESH_REUSED + 세션 폐기 + 감사 로그, 새 토큰도 무효화', async () => {
    const { c, m, sid } = await loggedIn();
    const stolen = c.cookie('remove_rt')!;
    expect((await c.post('/auth/refresh')).status).toBe(200);
    const legit = c.cookie('remove_rt')!;

    const attacker = new Client(t.app);
    await attacker.csrf();
    attacker.jar.set('remove_rt', stolen);
    // 공격자는 세션 결합 CSRF가 없으므로 정상 사용자 CSRF를 탈취했다고 가정
    attacker.jar.set('remove_csrf', c.cookie('remove_csrf')!);
    const reuse = await attacker.post('/auth/refresh');
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('AUTH_REFRESH_REUSED');

    const s = await t.prisma.authSession.findUniqueOrThrow({ where: { id: sid } });
    expect(s.revokedAt).not.toBeNull();
    expect(s.revokeReason).toBe('REFRESH_REUSE');
    expect(await t.prisma.auditLog.count({ where: { action: 'REFRESH_TOKEN_REUSE_DETECTED', actorUserId: m.user.id } })).toBe(1);

    c.jar.set('remove_rt', legit);
    expect((await c.post('/auth/refresh')).status).toBe(401);
    expect((await c.get('/auth/me')).status).toBe(401); // Access Token도 세션 폐기로 거부
  });

  it('동시 Refresh(같은 토큰 2회): 정확히 하나만 성공 — 중복 발급 없음', async () => {
    const { c, sid } = await loggedIn();
    const rt = c.cookie('remove_rt')!;
    const csrf = c.cookie('remove_csrf')!;
    const a = new Client(t.app);
    const b = new Client(t.app);
    for (const x of [a, b]) {
      x.jar.set('remove_rt', rt);
      x.jar.set('remove_csrf', csrf);
    }
    const [r1, r2] = await Promise.all([a.post('/auth/refresh'), b.post('/auth/refresh')]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);
    // 사용 처리된 Credential은 하나, 교체 체인도 하나
    const used = await t.prisma.refreshCredential.count({ where: { sessionId: sid, usedAt: { not: null } } });
    expect(used).toBe(1);
    const created = await t.prisma.refreshCredential.count({ where: { sessionId: sid } });
    expect(created).toBeLessThanOrEqual(2);
  });

  it('만료된 Refresh Credential → 401 AUTH_REFRESH_INVALID', async () => {
    const { c, sid } = await loggedIn();
    await t.prisma.refreshCredential.updateMany({ where: { sessionId: sid, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 5000) } });
    const res = await c.post('/auth/refresh');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_REFRESH_INVALID');
  });

  it('세션 절대 만료 이후 Refresh 불가', async () => {
    const { c, sid } = await loggedIn();
    await t.prisma.authSession.update({ where: { id: sid }, data: { createdAt: new Date(Date.now() - 10_000), expiresAt: new Date(Date.now() - 1000) } });
    expect((await c.post('/auth/refresh')).status).toBe(401);
  });

  it('로그아웃 후 Refresh 거부(재사용 경보 아님), 로그아웃은 멱등', async () => {
    const { c, m, sid } = await loggedIn();
    const rt = c.cookie('remove_rt')!;
    const csrf = c.cookie('remove_csrf')!;
    const out = await c.post('/auth/logout');
    expect(out.status).toBe(200);
    expect(out.body.data.revoked).toBe(true);
    expect(c.cookie('remove_at')).toBeUndefined();
    expect(c.cookie('remove_rt')).toBeUndefined();

    const replay = new Client(t.app);
    replay.jar.set('remove_rt', rt);
    replay.jar.set('remove_csrf', csrf);
    const r = await replay.post('/auth/refresh');
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('AUTH_REFRESH_INVALID');
    expect(await t.prisma.auditLog.count({ where: { action: 'REFRESH_TOKEN_REUSE_DETECTED', actorUserId: m.user.id } })).toBe(0);

    const again = await c.post('/auth/logout');
    expect(again.status).toBe(200);
    expect(again.body.data.revoked).toBe(false);
    expect((await t.prisma.authSession.findUniqueOrThrow({ where: { id: sid } })).revokeReason).toBe('LOGOUT');
  });

  it('Access Token 만료 상태에서도 Refresh Cookie로 로그아웃할 수 있다', async () => {
    const { c, sid } = await loggedIn();
    c.jar.delete('remove_at');
    expect((await c.post('/auth/logout')).body.data.revoked).toBe(true);
    expect((await t.prisma.authSession.findUniqueOrThrow({ where: { id: sid } })).revokedAt).not.toBeNull();
  });

  it('Refresh Cookie 없이 호출 → 401', async () => {
    const c = await new Client(t.app).csrf();
    expect((await c.post('/auth/refresh')).status).toBe(401);
  });
});
