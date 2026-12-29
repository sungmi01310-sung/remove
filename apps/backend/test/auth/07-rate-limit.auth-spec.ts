import { RATE_LIMIT_STORE } from '../../src/rate-limit/rate-limit.service.js';
import type { RateLimitStore } from '../../src/rate-limit/rate-limit.store.js';
import { Client, createApp, fixtures, PASSWORD, setTestEnv, type TestApp } from './helpers.js';

setTestEnv({ RATE_LIMIT_MAX: '6', RATE_LIMIT_TTL: '60', LOGIN_MAX_FAILURES: '3', LOGIN_FAILURE_WINDOW: '900' });

describe('요청 제한', () => {
  let t: TestApp;
  let f: ReturnType<typeof fixtures>;
  let orgId: string;

  beforeAll(async () => {
    t = await createApp();
    f = fixtures(t.prisma);
    orgId = (await f.org()).id;
  });
  afterAll(() => t.close());

  it('로그인 실패 3회 후(이메일+IP) 올바른 비밀번호도 429 AUTH_RATE_LIMITED, 비밀번호 검증 전에 차단', async () => {
    const m = await f.member(orgId, 'PATIENT');
    const c = await new Client(t.app).csrf();
    for (let i = 0; i < 3; i += 1) expect((await c.post('/auth/login', { email: m.email, password: 'wrong-password-' + i })).status).toBe(401);
    const blocked = await c.post('/auth/login', { email: m.email, password: PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toEqual({ code: 'AUTH_RATE_LIMITED', message: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' });
    // 다른 계정은 영향 없음(계정 식별자 + IP 조합)
    const other = await f.member(orgId, 'PATIENT');
    expect((await c.post('/auth/login', { email: other.email, password: PASSWORD })).status).toBe(200);
  });

  it('라우트 IP 제한: register 버킷 6회 초과 시 429', async () => {
    const c = await new Client(t.app).csrf();
    const statuses: number[] = [];
    for (let i = 0; i < 8; i += 1) statuses.push((await c.post('/auth/register', { name: 'x' })).status);
    expect(statuses.slice(0, 6).every((s) => s === 400 || s === 403)).toBe(true);
    expect(statuses.slice(6)).toEqual([429, 429]);
  });
});

describe('요청 제한 저장소 장애 — fail closed', () => {
  let t: TestApp;
  const failing: RateLimitStore = {
    kind: 'redis',
    increment: () => Promise.reject(new Error('ECONNREFUSED')),
    get: () => Promise.reject(new Error('ECONNREFUSED')),
    reset: () => Promise.reject(new Error('ECONNREFUSED')),
    close: () => Promise.resolve(),
  };

  beforeAll(async () => {
    t = await createApp((b) => b.overrideProvider(RATE_LIMIT_STORE).useValue(failing));
  });
  afterAll(() => t.close());

  it('Redis 장애 시 인증 요청을 조용히 허용하지 않고 503으로 거부한다', async () => {
    const c = await new Client(t.app).csrf();
    const r = await c.post('/auth/login', { email: 'someone@example.test', password: 'whatever-password-1' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('SERVICE_UNAVAILABLE');
    // 제한 대상이 아닌 일반 조회는 영향 없음
    expect((await c.get('/health/live')).status).toBe(200);
  });
});
