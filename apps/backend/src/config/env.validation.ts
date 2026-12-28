import { plainToInstance, Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUrl, Max, Min, validateSync } from 'class-validator';

const toBool = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? ['1', 'true', 'yes', 'on'].includes(value.toLowerCase()) : value;

/**
 * 환경변수 스키마.
 * - 필수(Required): 값이 없으면 서버가 시작되지 않고 누락 목록을 출력한다.
 * - 선택(Optional): 기본값을 사용한다.
 * 비밀 값(비밀번호·키)은 이 단계에서 직접 읽지 않으며, 접속 문자열은 로그/응답에 노출하지 않는다.
 */
export class EnvironmentVariables {
  // ── Optional ─────────────────────────────
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: 'development' | 'test' | 'production' = 'development';

  @IsString()
  APP_VERSION = '0.1.0';

  @Transform(({ value }) => (value === undefined || value === '' ? 4000 : Number(value)))
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT = 4000;

  @IsIn(['debug', 'info', 'warn', 'error'])
  LOG_LEVEL: 'debug' | 'info' | 'warn' | 'error' = 'info';

  /** 미설정 시 production에서는 false, 그 외 true */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  SWAGGER_ENABLED?: boolean;

  @Transform(({ value }) => (value === undefined || value === '' ? 3000 : Number(value)))
  @IsInt()
  @Min(100)
  @Max(60000)
  AI_SERVER_TIMEOUT_MS = 3000;

  @Transform(({ value }) => (value === undefined || value === '' ? 1500 : Number(value)))
  @IsInt()
  @Min(100)
  @Max(10000)
  HEALTH_CHECK_TIMEOUT_MS = 1500;

  @Transform(({ value }) => (value === undefined || value === '' ? 10 : Number(value)))
  @IsInt()
  @Min(1)
  @Max(100)
  DATABASE_POOL_MAX = 10;

  // ── Required ─────────────────────────────
  /** CORS 허용 Origin. 쉼표로 여러 개 지정 가능. 와일드카드(*) 금지 */
  @IsString()
  FRONTEND_URL!: string;

  @IsUrl({ require_tld: false, protocols: ['http', 'https'] })
  AI_SERVER_URL!: string;

  @IsString()
  DATABASE_URL!: string;

  @IsString()
  REDIS_URL!: string;
}

const REQUIRED_KEYS = ['FRONTEND_URL', 'AI_SERVER_URL', 'DATABASE_URL', 'REDIS_URL'] as const;

export function validateEnv(raw: Record<string, unknown>): EnvironmentVariables {
  const missing = REQUIRED_KEYS.filter((key) => raw[key] === undefined || raw[key] === '');
  if (missing.length > 0) {
    throw new Error(
      `필수 환경변수가 설정되지 않았습니다: ${missing.join(', ')}. ` +
        'apps/backend/.env.example 을 참고해 apps/backend/.env 를 작성하거나 실행 환경에 주입하세요.',
    );
  }

  const config = plainToInstance(EnvironmentVariables, raw, { enableImplicitConversion: false });
  const errors = validateSync(config, { skipMissingProperties: false, whitelist: false });
  if (errors.length > 0) {
    // 값 자체는 출력하지 않고 변수 이름과 규칙만 출력한다(비밀 값 노출 방지).
    const details = errors.map((e) => `${e.property}(${Object.keys(e.constraints ?? {}).join('|')})`).join(', ');
    throw new Error(`환경변수 형식이 올바르지 않습니다: ${details}`);
  }

  if (config.FRONTEND_URL.split(',').some((origin) => origin.trim() === '*')) {
    throw new Error('FRONTEND_URL에 와일드카드(*)를 사용할 수 없습니다. 허용할 Origin을 명시하세요.');
  }

  if (config.SWAGGER_ENABLED === undefined) {
    config.SWAGGER_ENABLED = config.NODE_ENV !== 'production';
  }
  return config;
}
