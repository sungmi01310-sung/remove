import { createHmac, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { hashPassword } from '../../src/auth/services/password.service.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createTestClient, testDatabaseUrl } from '../database/test-db.js';

export const ORIGIN = 'http://localhost:3000';
export const TEST_JWT_SECRET = 'test-only-jwt-access-signing-key-abcdefghijklmnop';
export const TEST_CSRF_SECRET = 'test-only-csrf-hmac-signing-key-abcdefghijklmnopq';
/** 테스트용 비밀번호(15자 이상). 실제 계정 비밀번호 아님 */
export const PASSWORD = 'correct horse battery staple';

/**
 * 앱 생성 전에 환경변수를 설정해야 한다(ConfigModule.forRoot가 import 시점에 검증).
 * 각 테스트 파일은 별도 워커에서 실행되므로 파일마다 다른 값을 쓸 수 있다.
 */
export function setTestEnv(overrides: Record<string, string> = {}) {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: testDatabaseUrl(),
    FRONTEND_URL: ORIGIN,
    AI_SERVER_URL: 'http://127.0.0.1:8000',
    REDIS_URL: 'redis://127.0.0.1:6379',
    JWT_ACCESS_SECRET: TEST_JWT_SECRET,
    CSRF_SECRET: TEST_CSRF_SECRET,
    JWT_ACCESS_TTL: '15m',
    SESSION_TTL_DAYS: '7',
    RATE_LIMIT_STORE: 'memory',
    RATE_LIMIT_FAIL_MODE: 'closed',
    RATE_LIMIT_MAX: '10000',
    LOGIN_MAX_FAILURES: '1000',
    PUBLIC_SIGNUP_ORGANIZATION_SLUG: 'test-public-signup',
    EXPOSE_DEV_INVITATION_TOKEN: 'true',
    LOG_LEVEL: 'warn',
    ...overrides,
  });
}

export interface TestApp {
  app: INestApplication;
  prisma: PrismaClient;
  logs: string[];
  close: () => Promise<void>;
}

export async function createApp(customize?: (b: ReturnType<typeof Test.createTestingModule>) => ReturnType<typeof Test.createTestingModule>): Promise<TestApp> {
  const { AppModule } = await import('../../src/app.module.js');
  const { setupApp } = await import('../../src/setup-app.js');
  const { JsonLogger } = await import('../../src/common/logging/json-logger.js');
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (customize) builder = customize(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication();
  const logs: string[] = [];
  const logger = new JsonLogger('remove-backend', 'debug', (line) => logs.push(line));
  app.useLogger(logger);
  setupApp(app, logger);
  await app.init();
  const prisma = createTestClient();
  return {
    app,
    prisma,
    logs,
    close: async () => {
      await app.close();
      await prisma.$disconnect();
    },
  };
}

/** 쿠키를 직접 관리하는 HTTP 클라이언트 — 이전 Refresh Token 재전송 같은 공격 시나리오를 재현하기 위함 */
export class Client {
  jar = new Map<string, string>();
  constructor(
    private readonly app: INestApplication,
    public origin: string | null = ORIGIN,
  ) {}

  cookie(name: string) {
    return this.jar.get(name);
  }

  private capture(setCookie: string[] | string | undefined) {
    const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
    for (const c of list) {
      const [kv] = c.split(';');
      const idx = kv!.indexOf('=');
      const k = kv!.slice(0, idx);
      const v = kv!.slice(idx + 1);
      if (!v || /Expires=Thu, 01 Jan 1970/i.test(c)) this.jar.delete(k);
      else this.jar.set(k, decodeURIComponent(v));
    }
  }

  async send(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: unknown, opts: { csrf?: string | null; headers?: Record<string, string>; binary?: boolean } = {}) {
    let r = request(this.app.getHttpServer())[method](`/api/v1${path}`);
    if (this.origin) r = r.set('Origin', this.origin);
    if (this.jar.size) r = r.set('Cookie', [...this.jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; '));
    const csrf = opts.csrf === undefined ? this.jar.get('remove_csrf') : opts.csrf;
    if (method !== 'get' && csrf) r = r.set('X-CSRF-Token', csrf);
    for (const [k, v] of Object.entries(opts.headers ?? {})) r = r.set(k, v);
    if (body !== undefined) r = r.send(body as object);
    if (opts.binary)
      r = r.buffer(true).parse((s, done) => {
        const parts: Buffer[] = [];
        s.on('data', (c: Buffer) => parts.push(c));
        s.on('end', () => done(null, Buffer.concat(parts)));
      });
    const res = await r;
    this.capture(res.headers['set-cookie']);
    return res;
  }

  get = (p: string, o?: Parameters<Client['send']>[3]) => this.send('get', p, undefined, o);
  post = (p: string, b?: unknown, o?: Parameters<Client['send']>[3]) => this.send('post', p, b ?? {}, o);
  patch = (p: string, b?: unknown, o?: Parameters<Client['send']>[3]) => this.send('patch', p, b ?? {}, o);
  del = (p: string, o?: Parameters<Client['send']>[3]) => this.send('delete', p, undefined, o);

  async csrf() {
    await this.get('/auth/csrf');
    return this;
  }

  async login(email: string, password = PASSWORD) {
    if (!this.jar.get('remove_csrf')) await this.csrf();
    return this.post('/auth/login', { email, password });
  }
}

const tag = () => randomUUID().slice(0, 8);

/** 테스트 기관·사용자 생성기 (가상 데이터, 고유 이메일) */
export function fixtures(prisma: PrismaClient) {
  let cachedHash: string | null = null;
  const pw = async () => (cachedHash ??= await hashPassword(PASSWORD));

  async function org(slug?: string) {
    const t = tag();
    return prisma.organization.create({ data: { name: `Auth Test Org ${t}`, slug: slug ?? `auth-org-${t}`, isDemo: true } });
  }

  async function member(organizationId: string, role: 'PATIENT' | 'THERAPIST' | 'ADMIN', opts: { email?: string; userId?: string; status?: 'ACTIVE' | 'INACTIVE' } = {}) {
    const email = opts.email ?? `${role.toLowerCase()}-${tag()}@example.test`;
    const user = opts.userId
      ? await prisma.user.findUniqueOrThrow({ where: { id: opts.userId } })
      : await prisma.user.create({ data: { email, displayName: `${role} ${tag()}`, passwordHash: await pw(), status: 'ACTIVE' } });
    const m = await prisma.membership.create({ data: { organizationId, userId: user.id, role, status: opts.status ?? 'ACTIVE', joinedAt: new Date() } });
    let patientId: string | null = null;
    let therapistId: string | null = null;
    if (role === 'PATIENT') patientId = (await prisma.patient.create({ data: { organizationId, membershipId: m.id, patientCode: `P-${tag()}`, displayName: '테스트 환자' } })).id;
    if (role === 'THERAPIST') therapistId = (await prisma.therapist.create({ data: { organizationId, membershipId: m.id, therapistCode: `T-${tag()}`, displayName: '테스트 치료사' } })).id;
    return { user, email: user.email, membershipId: m.id, organizationId, patientId, therapistId };
  }

  async function assign(organizationId: string, therapistId: string, patientId: string) {
    return prisma.careAssignment.create({ data: { organizationId, therapistId, patientId } });
  }

  return { org, member, assign };
}

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** 테스트용 JWT 직접 생성(만료·변조·알고리즘·iss/aud 공격 재현) */
export function craftJwt(payload: Record<string, unknown>, opts: { secret?: string; alg?: string; header?: Record<string, unknown> } = {}) {
  const header = { alg: opts.alg ?? 'HS256', typ: 'JWT', ...opts.header };
  const body = `${b64(header)}.${b64(payload)}`;
  if (header.alg === 'none') return `${body}.`;
  const sig = createHmac('sha256', opts.secret ?? TEST_JWT_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function decodeJwt(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
}
