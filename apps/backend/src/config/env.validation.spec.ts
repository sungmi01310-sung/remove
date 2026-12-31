import { parseDurationSeconds, validateEnv } from './env.validation.js';

const base = {
  FRONTEND_URL: 'http://localhost:3000',
  AI_SERVER_URL: 'http://ai-server:8000',
  DATABASE_URL: 'postgresql://user:s3cr3t@postgres:5432/remove_db',
  REDIS_URL: 'redis://redis:6379',
  JWT_ACCESS_SECRET: 'unit-test-jwt-signing-key-0123456789abcdef',
  CSRF_SECRET: 'unit-test-csrf-hmac-key-0123456789abcdefgh',
};
/** STEP 07: production은 내부 서비스 Token이 필수 */
const TEST_INTERNAL_TOKEN = 'unit-test-internal-service-token-0123456789';
const prod = { ...base, NODE_ENV: 'production', AI_INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN };

describe('validateEnv', () => {
  it('필수 값이 있으면 기본값을 채워 반환한다', () => {
    const config = validateEnv({ ...base });
    expect(config.PORT).toBe(4000);
    expect(config.NODE_ENV).toBe('development');
    expect(config.AI_SERVER_TIMEOUT_MS).toBe(3000);
    expect(config.SWAGGER_ENABLED).toBe(true);
  });

  it('필수 환경변수가 없으면 누락된 이름을 담은 의미 있는 오류를 던진다', () => {
    expect(() => validateEnv({ FRONTEND_URL: 'http://localhost:3000' })).toThrow(
      /필수 환경변수가 설정되지 않았습니다: AI_SERVER_URL, DATABASE_URL, REDIS_URL/,
    );
  });

  it('형식 오류 메시지에 비밀 값을 포함하지 않는다', () => {
    let message = '';
    try {
      validateEnv({ ...base, PORT: 'not-a-number', AI_SERVER_URL: 'not a url' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/PORT/);
    expect(message).toMatch(/AI_SERVER_URL/);
    expect(message).not.toContain('s3cr3t');
  });

  it('CORS Origin 와일드카드를 거부한다', () => {
    expect(() => validateEnv({ ...base, FRONTEND_URL: '*' })).toThrow(/와일드카드/);
  });

  it('production에서는 SWAGGER_ENABLED 미설정 시 비활성화한다', () => {
    expect(validateEnv({ ...prod }).SWAGGER_ENABLED).toBe(false);
    expect(validateEnv({ ...prod, SWAGGER_ENABLED: 'true' }).SWAGGER_ENABLED).toBe(true);
  });

  describe('인증 설정 (STEP 05)', () => {
    it('기본값: Access 15분, 세션 7일, 개발 Cookie Secure=false, 개발 저장소 memory', () => {
      const c = validateEnv({ ...base });
      expect(parseDurationSeconds(c.JWT_ACCESS_TTL)).toBe(900);
      expect(c.SESSION_TTL_DAYS).toBe(7);
      expect(c.AUTH_COOKIE_SECURE).toBe(false);
      expect(c.RATE_LIMIT_STORE).toBe('memory');
      expect(c.EXPOSE_DEV_INVITATION_TOKEN).toBe(false);
    });

    it('production 기본값: Secure Cookie, Redis 요청 제한', () => {
      const c = validateEnv({ ...prod });
      expect(c.AUTH_COOKIE_SECURE).toBe(true);
      expect(c.RATE_LIMIT_STORE).toBe('redis');
    });

    it.each([
      ['Secret 누락', { JWT_ACCESS_SECRET: '' }, /JWT_ACCESS_SECRET/],
      ['Secret 32자 미만', { CSRF_SECRET: 'short' }, /CSRF_SECRET/],
      ['두 Secret이 같음', { CSRF_SECRET: base.JWT_ACCESS_SECRET }, /서로 다른/],
      ['예시 값 사용', { JWT_ACCESS_SECRET: 'replace_with_random_64_chars_jwt' }, /예시 값/],
      ['Access TTL 범위 밖', { JWT_ACCESS_TTL: '20s' }, /JWT_ACCESS_TTL/],
      ['SameSite=none + Secure=false', { AUTH_COOKIE_SAME_SITE: 'none', AUTH_COOKIE_SECURE: 'false' }, /SameSite|SAME_SITE/],
    ])('%s → 시작 실패', (_n, over, pattern) => {
      expect(() => validateEnv({ ...base, ...over })).toThrow(pattern);
    });

    it.each([
      ['Secure Cookie 끄기', { AUTH_COOKIE_SECURE: 'false' }],
      ['memory 요청 제한', { RATE_LIMIT_STORE: 'memory' }],
      ['초대 토큰 응답 노출', { EXPOSE_DEV_INVITATION_TOKEN: 'true' }],
    ])('production에서 %s → 시작 실패', (_n, over) => {
      expect(() => validateEnv({ ...prod, ...over })).toThrow(/production/);
    });

    it.each([
      ['PIPELINE_CHECK 활성화', { ENABLE_DEV_PIPELINE_CHECK: 'true' }],
      ['내부 서비스 Token 누락', { AI_INTERNAL_SERVICE_TOKEN: '' }],
    ])('production에서 %s → 시작 실패 (STEP 07)', (_n, over) => {
      expect(() => validateEnv({ ...prod, ...over })).toThrow(/production/);
    });

    it.each([
      ['내부 Token 32자 미만', { AI_INTERNAL_SERVICE_TOKEN: 'short-token' }, /AI_INTERNAL_SERVICE_TOKEN/],
      ['내부 Token이 JWT Secret과 같음', { AI_INTERNAL_SERVICE_TOKEN: base.JWT_ACCESS_SECRET }, /다른 값/],
      ['내부 Token 예시 값', { AI_INTERNAL_SERVICE_TOKEN: 'replace-with-random-internal-token-000000' }, /예시 값/],
      ['저장소 설정 일부만', { OBJECT_STORAGE_ENDPOINT: 'http://object-storage:9000' }, /함께 설정/],
    ])('%s → 시작 실패 (STEP 07)', (_n, over, pattern) => {
      expect(() => validateEnv({ ...base, ...over })).toThrow(pattern);
    });

    it.each([
      ['Copilot을 켰는데 Token 없음', { AGENT_ENABLED: 'true' }, /AGENT_GATEWAY_TOKEN이 필요/],
      ['Gateway Token이 내부 Token과 같음', { AI_INTERNAL_SERVICE_TOKEN: TEST_INTERNAL_TOKEN, AGENT_GATEWAY_TOKEN: TEST_INTERNAL_TOKEN }, /다른 값/],
      ['Gateway Token 예시 값', { AGENT_GATEWAY_TOKEN: 'replace-with-random-agent-token-0000000000' }, /예시 값/],
      ['Gateway Token 32자 미만', { AGENT_GATEWAY_TOKEN: 'short' }, /AGENT_GATEWAY_TOKEN/],
    ])('%s → 시작 실패 (STEP 17)', (_n, over, pattern) => {
      expect(() => validateEnv({ ...base, ...over })).toThrow(pattern);
    });

    it('STEP 07 기본값: PIPELINE_CHECK 비활성, 재시도 3회, Worker 동시성 2', () => {
      const c = validateEnv({ ...base });
      expect(c.ENABLE_DEV_PIPELINE_CHECK).toBe(false);
      expect(c.AI_JOB_MAX_ATTEMPTS).toBe(3);
      expect(c.AI_WORKER_CONCURRENCY).toBe(2);
      expect(c.METRICS_HOST).toBe('127.0.0.1');
    });

    it('오류 메시지에 내부 Token 값을 포함하지 않는다', () => {
      let message = '';
      try {
        validateEnv({ ...base, AI_INTERNAL_SERVICE_TOKEN: base.CSRF_SECRET });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toContain(base.CSRF_SECRET);
    });

    it('오류 메시지에 Secret 값을 포함하지 않는다', () => {
      let message = '';
      try {
        validateEnv({ ...base, CSRF_SECRET: base.JWT_ACCESS_SECRET });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toContain(base.JWT_ACCESS_SECRET);
    });
  });
});
