import { validateEnv } from './env.validation.js';

const base = {
  FRONTEND_URL: 'http://localhost:3000',
  AI_SERVER_URL: 'http://ai-server:8000',
  DATABASE_URL: 'postgresql://user:s3cr3t@postgres:5432/remove_db',
  REDIS_URL: 'redis://redis:6379',
};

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
    expect(validateEnv({ ...base, NODE_ENV: 'production' }).SWAGGER_ENABLED).toBe(false);
    expect(validateEnv({ ...base, NODE_ENV: 'production', SWAGGER_ENABLED: 'true' }).SWAGGER_ENABLED).toBe(true);
  });
});
