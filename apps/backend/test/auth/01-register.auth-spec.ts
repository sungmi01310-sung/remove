import { Client, createApp, PASSWORD, setTestEnv, type TestApp } from './helpers.js';

setTestEnv();

describe('POST /auth/register — 공개 회원가입(환자)', () => {
  let t: TestApp;
  let signupOrgId: string;
  const email = () => `reg-${Math.random().toString(36).slice(2, 10)}@example.test`;
  const body = (over: Record<string, unknown> = {}) => ({ name: '가입 테스트', email: email(), password: PASSWORD, agreeToTerms: true, agreeToPrivacy: true, ...over });

  beforeAll(async () => {
    t = await createApp();
    signupOrgId = (await t.prisma.organization.upsert({ where: { slug: 'test-public-signup' }, update: {}, create: { name: 'Public Signup Test', slug: 'test-public-signup', isDemo: true } })).id;
  });
  afterAll(() => t.close());

  it('정상 가입: User + PATIENT Membership + Patient 생성, 응답에 비밀번호 정보 없음', async () => {
    const c = await new Client(t.app).csrf();
    const b = body();
    const res = await c.post('/auth/register', b);
    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ email: b.email, name: '가입 테스트', status: 'ACTIVE' });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email: b.email }, include: { memberships: { include: { patient: true } } } });
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({ role: 'PATIENT', status: 'ACTIVE', organizationId: signupOrgId });
    expect(user.memberships[0]!.patient).not.toBeNull();
    // 평문 저장 금지: Argon2id 해시이며 원문을 포함하지 않는다
    expect(user.passwordHash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    expect(user.passwordHash).not.toContain(PASSWORD);
    const audit = await t.prisma.auditLog.findFirst({ where: { action: 'USER_REGISTERED', actorUserId: user.id } });
    expect(audit).not.toBeNull();
  });

  it('이메일을 정규화(trim + 소문자)해 저장한다', async () => {
    const c = await new Client(t.app).csrf();
    const raw = `  MiXeD-${Math.random().toString(36).slice(2, 8)}@Example.TEST `;
    const res = await c.post('/auth/register', body({ email: raw }));
    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe(raw.trim().toLowerCase());
  });

  it('중복 이메일은 409 AUTH_EMAIL_TAKEN', async () => {
    const c = await new Client(t.app).csrf();
    const b = body();
    expect((await c.post('/auth/register', b)).status).toBe(201);
    const dup = await c.post('/auth/register', { ...b, email: b.email.toUpperCase() });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('AUTH_EMAIL_TAKEN');
  });

  it('동시 중복 가입: 정확히 하나만 성공하고 나머지는 409', async () => {
    const c = await new Client(t.app).csrf();
    const b = body();
    const results = await Promise.all(Array.from({ length: 4 }, () => c.post('/auth/register', b)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(await t.prisma.user.count({ where: { email: b.email } })).toBe(1);
  });

  it.each([
    ['잘못된 이메일 형식', { email: 'not-an-email' }, 'email'],
    ['비밀번호 14자(정책 미달)', { password: 'a'.repeat(14) }, 'password'],
    ['비밀번호 129자(상한 초과)', { password: 'a'.repeat(129) }, 'password'],
    ['이용약관 미동의', { agreeToTerms: false }, 'agreeToTerms'],
    ['개인정보 미동의', { agreeToPrivacy: false }, 'agreeToPrivacy'],
  ])('%s → 400 VALIDATION_ERROR', async (_n, over, field) => {
    const c = await new Client(t.app).csrf();
    const res = await c.post('/auth/register', body(over));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain(field);
  });

  it('공백·한글·특수문자가 섞인 15자 비밀번호는 허용(복잡도 강제 없음, 공백 유지)', async () => {
    const c = await new Client(t.app).csrf();
    const b = body({ password: ' 다시 움직이는 일상 2026! ' });
    expect((await c.post('/auth/register', b)).status).toBe(201);
    const login = await new Client(t.app).login(b.email, ' 다시 움직이는 일상 2026! ');
    expect(login.status).toBe(200);
    // 앞뒤 공백을 제거하지 않으므로 공백 없는 값은 다른 비밀번호다
    expect((await new Client(t.app).login(b.email, '다시 움직이는 일상 2026!')).status).toBe(401);
  });

  it.each([
    ['ADMIN 권한 지정', { role: 'ADMIN' }],
    ['THERAPIST 권한 지정', { role: 'THERAPIST' }],
    ['임의 기관 지정', { organizationId: '0de30000-0000-7000-8001-000000000001' }],
    ['상태 지정', { status: 'ACTIVE' }],
    ['플랫폼 관리자 지정', { isPlatformAdmin: true }],
  ])('%s 시도 → 400 (허용되지 않은 필드), 계정 미생성', async (_n, extra) => {
    const c = await new Client(t.app).csrf();
    const b = body(extra);
    const res = await c.post('/auth/register', b);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await t.prisma.user.count({ where: { email: b.email } })).toBe(0);
  });

  it('공개 가입 기관이 비활성이면 403 AUTH_REGISTRATION_DISABLED', async () => {
    await t.prisma.organization.update({ where: { id: signupOrgId }, data: { isActive: false } });
    try {
      const c = await new Client(t.app).csrf();
      const res = await c.post('/auth/register', body());
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTH_REGISTRATION_DISABLED');
    } finally {
      await t.prisma.organization.update({ where: { id: signupOrgId }, data: { isActive: true } });
    }
  });
});
