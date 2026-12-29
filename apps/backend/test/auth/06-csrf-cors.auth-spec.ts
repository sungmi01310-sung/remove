import request from 'supertest';
import { Client, createApp, fixtures, ORIGIN, setTestEnv, type TestApp } from './helpers.js';

setTestEnv();

describe('CSRF · CORS', () => {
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
    return { c, m };
  }

  it('허용 Origin + 올바른 CSRF → 상태 변경 성공', async () => {
    const { c } = await loggedIn();
    expect((await c.patch('/users/me', { name: '정상 변경' })).status).toBe(200);
  });

  it('허용되지 않은 Origin → 403 AUTH_CSRF_INVALID (CSRF 토큰이 있어도)', async () => {
    const { c } = await loggedIn();
    c.origin = 'https://evil.example';
    const r = await c.patch('/users/me', { name: '공격' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('AUTH_CSRF_INVALID');
  });

  it('Origin·Referer 모두 없음 → 403 (로그인 요청 포함)', async () => {
    const m = await f.member(orgId, 'PATIENT');
    const c = await new Client(t.app).csrf();
    c.origin = null;
    expect((await c.post('/auth/login', { email: m.email, password: 'x'.repeat(16) })).status).toBe(403);
  });

  it('Referer만 있는 경우 Referer의 Origin으로 판단', async () => {
    const { c } = await loggedIn();
    c.origin = null;
    expect((await c.patch('/users/me', { name: '리퍼러' }, { headers: { Referer: `${ORIGIN}/patient/settings` } })).status).toBe(200);
  });

  it('CSRF Header 누락 → 403', async () => {
    const { c } = await loggedIn();
    expect((await c.patch('/users/me', { name: 'x' }, { csrf: null })).status).toBe(403);
  });

  it('Header와 Cookie 불일치 / 변조된 토큰 → 403', async () => {
    const { c } = await loggedIn();
    const token = c.cookie('remove_csrf')!;
    const [nonce, binding, mac] = token.split('.');
    expect((await c.patch('/users/me', { name: 'x' }, { csrf: `${nonce}.${binding}.${mac!.slice(0, -2)}AA` })).status).toBe(403);
    // Cookie와 Header를 모두 위조된 같은 값으로 맞춰도 HMAC 검증 실패
    const forged = `${nonce}.${binding}.${'A'.repeat(mac!.length)}`;
    c.jar.set('remove_csrf', forged);
    expect((await c.patch('/users/me', { name: 'x' }, { csrf: forged })).status).toBe(403);
  });

  it('다른 세션에서 발급된 CSRF 토큰 사용 → 403 (세션 결합)', async () => {
    const victim = await loggedIn();
    const attacker = await loggedIn();
    victim.c.jar.set('remove_csrf', attacker.c.cookie('remove_csrf')!);
    const r = await victim.c.patch('/users/me', { name: '교차 세션' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('AUTH_CSRF_INVALID');
  });

  it('익명 CSRF 토큰으로는 로그인한 세션의 상태 변경 불가', async () => {
    const { c } = await loggedIn();
    const anon = await new Client(t.app).csrf();
    c.jar.set('remove_csrf', anon.cookie('remove_csrf')!);
    expect((await c.patch('/users/me', { name: 'x' })).status).toBe(403);
  });

  it('악의적 사이트의 상태 변경(로그아웃·비밀번호 변경·세션 종료)이 차단된다', async () => {
    const { c } = await loggedIn();
    c.origin = 'https://attacker.example';
    for (const [m, p] of [['post', '/auth/logout-all'], ['patch', '/auth/password'], ['post', '/auth/logout']] as const) {
      expect((await c.send(m, p, { currentPassword: 'x', newPassword: 'y'.repeat(20) })).status).toBe(403);
    }
    c.origin = ORIGIN;
    expect((await c.get('/auth/me')).status).toBe(200); // 세션 유지
  });

  it('CORS: 허용 Origin preflight에 credentials 허용, X-CSRF-Token 허용, 와일드카드 아님', async () => {
    const r = await request(t.app.getHttpServer())
      .options('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-csrf-token');
    expect(r.status).toBe(204);
    expect(r.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(r.headers['access-control-allow-credentials']).toBe('true');
    expect(r.headers['access-control-allow-headers']).toMatch(/x-csrf-token/i);
    expect(r.headers['access-control-allow-headers']).not.toMatch(/authorization/i);
  });

  it('CORS: 허용되지 않은 Origin에는 Allow-Origin을 주지 않는다', async () => {
    const r = await request(t.app.getHttpServer()).options('/api/v1/auth/login').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('보안 헤더(Helmet) 적용', async () => {
    const r = await request(t.app.getHttpServer()).get('/api/v1/health/live');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toBeDefined();
    expect(r.headers['x-powered-by']).toBeUndefined();
  });
});
