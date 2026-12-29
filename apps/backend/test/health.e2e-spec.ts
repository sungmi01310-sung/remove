import { Body, Controller, Get, HttpStatus, Post, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsInt, IsString, Min } from 'class-validator';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { Public } from '../src/auth/decorators/public.decorator.js';
import { AppException } from '../src/common/errors/app-exception.js';
import { JsonLogger } from '../src/common/logging/json-logger.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { DependencyChecks } from '../src/health/dependency-checks.js';
import { AiIntegrationService } from '../src/integrations/ai/ai-integration.service.js';
import { setupApp } from '../src/setup-app.js';

const SECRET_PASSWORD = 'e2e-secret-pw';

class SampleDto {
  @IsString()
  name!: string;

  @IsInt()
  @Min(1)
  count!: number;
}

/** 공통 응답 봉투·검증·오류 처리를 확인하기 위한 테스트 전용 컨트롤러(애플리케이션 코드에는 없음) */
@Public()
@Controller('__test__')
class TestOnlyController {
  @Get('ok')
  ok() {
    return { hello: 'world' };
  }
  @Post('validate')
  validate(@Body() body: SampleDto) {
    return body;
  }
  @Get('boom')
  boom() {
    throw new Error(`internal detail with ${SECRET_PASSWORD}`);
  }
  @Get('unavailable')
  unavailable() {
    throw new AppException('AI_SERVER_UNAVAILABLE', 'AI 서버를 일시적으로 사용할 수 없습니다.', HttpStatus.SERVICE_UNAVAILABLE);
  }
}

describe('Backend HTTP (e2e, 외부 의존성 대체)', () => {
  let app: INestApplication;
  const deps = { postgres: vi.fn(), redis: vi.fn() };
  const ai = { checkHealth: vi.fn() };
  const prisma = { ping: vi.fn(), latestMigration: vi.fn(), onModuleDestroy: vi.fn(), $disconnect: vi.fn() };
  const logLines: string[] = [];

  beforeAll(async () => {
    Object.assign(process.env, {
      FRONTEND_URL: 'http://localhost:3000',
      AI_SERVER_URL: 'http://ai-server:8000',
      DATABASE_URL: `postgresql://remove_dev:${SECRET_PASSWORD}@postgres:5432/remove_db`,
      REDIS_URL: 'redis://redis:6379',
      JWT_ACCESS_SECRET: 'e2e-only-jwt-signing-key-0123456789abcdefgh',
      CSRF_SECRET: 'e2e-only-csrf-hmac-key-0123456789abcdefghij',
      RATE_LIMIT_STORE: 'memory',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule], controllers: [TestOnlyController] })
      .overrideProvider(DependencyChecks)
      .useValue(deps)
      .overrideProvider(AiIntegrationService)
      .useValue(ai)
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = moduleRef.createNestApplication();
    const logger = new JsonLogger('remove-backend', 'info', (line) => logLines.push(line));
    app.useLogger(logger);
    setupApp(app, logger);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    deps.postgres.mockResolvedValue({ status: 'up', latencyMs: 2 });
    deps.redis.mockResolvedValue({ status: 'up', latencyMs: 1 });
    ai.checkHealth.mockResolvedValue({ ok: true, version: '0.1.0', latencyMs: 3 });
    prisma.ping.mockResolvedValue({ ok: true, latencyMs: 2 });
    prisma.latestMigration.mockResolvedValue('20261228000000_init_remove_schema');
  });

  it('GET /api/v1/health/database — 연결 성공 시 200 + 스키마 버전', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/database').expect(200);
    expect(res.body).toMatchObject({ status: 'up', service: 'postgresql', schemaVersion: '20261228000000_init_remove_schema' });
  });

  it('GET /api/v1/health/database — 실패 시 503, 접속 정보 미노출', async () => {
    prisma.ping.mockResolvedValue({ ok: false, latencyMs: 1500, reason: 'TIMEOUT' });
    const res = await request(app.getHttpServer()).get('/api/v1/health/database').expect(503);
    expect(res.body).toMatchObject({ status: 'down', service: 'postgresql', reason: 'TIMEOUT' });
    expect(JSON.stringify(res.body)).not.toContain(SECRET_PASSWORD);
    expect(prisma.latestMigration).not.toHaveBeenCalled();
  });

  it('GET /api/v1/health/live', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', service: 'remove-backend', version: '0.1.0' });
    expect(new Date(res.body.timestamp).toISOString()).toBe(res.body.timestamp);
  });

  it('GET /api/v1/health/ready — 모든 필수 의존성 up이면 200', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.checks.map((c: { name: string }) => c.name)).toEqual(['postgres', 'redis', 'aiServer']);
    expect(res.body.notChecked).toEqual(['qdrant', 'object-storage']);
  });

  it('GET /api/v1/health/ready — PostgreSQL down이면 503, 민감정보 미노출', async () => {
    deps.postgres.mockResolvedValue({ status: 'down', latencyMs: 1500, reason: 'TIMEOUT' });
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(res.body.status).toBe('not_ready');
    expect(res.body.checks[0]).toMatchObject({ name: 'postgres', status: 'down', reason: 'TIMEOUT' });
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain(SECRET_PASSWORD);
    expect(raw).not.toContain('postgresql://');
    expect(raw).not.toContain('ai-server:8000');
  });

  it('GET /api/v1/health/ready — AI 서버만 down이면 ready 유지(선택 의존성)', async () => {
    ai.checkHealth.mockResolvedValue({ ok: false, reason: 'CONNECTION_FAILED', latencyMs: 1 });
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(res.body.checks[2]).toMatchObject({ name: 'aiServer', status: 'down', required: false });
  });

  it('GET /api/v1/health/ai — 연결/실패 상태', async () => {
    const ok = await request(app.getHttpServer()).get('/api/v1/health/ai').expect(200);
    expect(ok.body).toMatchObject({ status: 'connected', service: 'remove-ai-server', aiServerStatus: 'ok' });

    ai.checkHealth.mockResolvedValue({ ok: false, reason: 'TIMEOUT', latencyMs: 3000 });
    const down = await request(app.getHttpServer()).get('/api/v1/health/ai').expect(503);
    expect(down.body).toEqual({ status: 'unavailable', service: 'remove-ai-server' });
  });

  it('Request ID: 유효한 값은 유지하고 FastAPI 호출에 전달, 잘못된 값은 재생성', async () => {
    const valid = await request(app.getHttpServer()).get('/api/v1/health/ai').set('X-Request-Id', 'client-req-0001');
    expect(valid.headers['x-request-id']).toBe('client-req-0001');
    expect(ai.checkHealth).toHaveBeenLastCalledWith('client-req-0001');

    const invalid = await request(app.getHttpServer()).get('/api/v1/health/live').set('X-Request-Id', '<script>');
    expect(invalid.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('성공 응답은 공통 봉투로 감싼다', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/__test__/ok').set('X-Request-Id', 'env-test-0001').expect(200);
    expect(res.body).toEqual({ success: true, data: { hello: 'world' }, requestId: 'env-test-0001' });
  });

  it('검증 실패 → 400 VALIDATION_ERROR, 허용되지 않은 필드 거부, 입력값 미노출', async () => {
    // STEP 05: 상태 변경 요청은 Origin + CSRF 토큰이 필요하다
    const csrf = await request(app.getHttpServer()).get('/api/v1/auth/csrf').expect(200);
    const token = csrf.body.data.csrfToken as string;
    const res = await request(app.getHttpServer())
      .post('/api/v1/__test__/validate')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', `remove_csrf=${encodeURIComponent(token)}`)
      .set('X-CSRF-Token', token)
      .send({ name: 'a', count: 0, extra: 'hack-value' })
      .expect(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        { field: 'count', reason: 'min' },
        { field: 'extra', reason: 'whitelistValidation' },
      ]),
    );
    expect(JSON.stringify(res.body)).not.toContain('hack-value');
  });

  it('존재하지 않는 경로 → 404 NOT_FOUND (경로 echo 없음)', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/does-not-exist').expect(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
    expect(JSON.stringify(res.body)).not.toContain('does-not-exist');
  });

  it('처리되지 않은 오류 → 500, 내부 메시지는 응답에 없고 로그에만 남음', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/__test__/boom').expect(500);
    expect(res.body.error).toEqual({ code: 'INTERNAL_SERVER_ERROR', message: '서버 내부 오류가 발생했습니다.' });
    expect(JSON.stringify(res.body)).not.toContain(SECRET_PASSWORD);
    expect(logLines.some((l) => l.includes('unhandled_exception'))).toBe(true);
  });

  it('AppException은 지정한 코드·상태로 응답한다', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/__test__/unavailable').expect(503);
    expect(res.body.error.code).toBe('AI_SERVER_UNAVAILABLE');
  });

  it('접근 로그는 구조화 필드를 포함하고 쿼리스트링을 남기지 않는다', async () => {
    await request(app.getHttpServer()).get('/api/v1/health/live?token=abc').set('X-Request-Id', 'log-test-0001');
    const line = logLines.map((l) => JSON.parse(l)).find((e) => e.requestId === 'log-test-0001');
    expect(line).toMatchObject({ message: 'http_request', method: 'GET', path: '/api/v1/health/live', statusCode: 200 });
    expect(typeof line.durationMs).toBe('number');
    expect(JSON.stringify(line)).not.toContain('token=abc');
  });

  it('CORS는 설정된 Origin만 허용한다', async () => {
    const allowed = await request(app.getHttpServer())
      .options('/api/v1/health/live')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'GET');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');

    const denied = await request(app.getHttpServer())
      .options('/api/v1/health/live')
      .set('Origin', 'http://evil.example')
      .set('Access-Control-Request-Method', 'GET');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
