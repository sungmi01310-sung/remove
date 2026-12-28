import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaClient } from '../generated/prisma/client.js';

export type DatabasePing =
  | { ok: true; latencyMs: number }
  | { ok: false; latencyMs: number; reason: 'TIMEOUT' | 'CONNECTION_FAILED' | 'UNEXPECTED_RESPONSE' };

/**
 * 애플리케이션 전역 단일 PrismaClient (요청마다 생성하지 않는다).
 *
 * - Prisma 7: PostgreSQL Driver Adapter(@prisma/adapter-pg)로 연결한다. 접속 문자열은 DATABASE_URL 환경변수.
 * - 연결은 지연(lazy) 생성된다 → DB가 내려가 있어도 서버는 기동하고 /health/ready 가 실제 상태를 보고한다.
 * - 쿼리 로그(파라미터 포함)는 활성화하지 않는다. warn/error 이벤트는 메시지만 구조화 로그로 남긴다.
 * - 앱 종료 시(onModuleDestroy) 커넥션 풀을 정리한다(main.ts enableShutdownHooks).
 */
@Injectable()
export class PrismaService
  extends PrismaClient<{
    adapter: PrismaPg;
    log: [{ emit: 'event'; level: 'warn' }, { emit: 'event'; level: 'error' }];
  }>
  implements OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: AppConfigService) {
    const adapter = new PrismaPg(
      {
        connectionString: config.databaseUrl,
        application_name: 'remove-backend',
        max: config.databasePoolMax,
        connectionTimeoutMillis: config.healthCheckTimeoutMs,
        idleTimeoutMillis: 30_000,
      },
      {
        // 풀/커넥션 오류로 프로세스가 종료되지 않도록 처리하고, 접속 문자열은 기록하지 않는다.
        onPoolError: (error) => this.logger.warn({ message: 'db_pool_error', errorName: error.name }),
        onConnectionError: (error) => this.logger.warn({ message: 'db_connection_error', errorName: error.name }),
      },
    );
    super({
      adapter,
      log: [
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ],
    });
    this.$on('warn', (event) => this.logger.warn({ message: 'prisma_warn', target: event.target }));
    this.$on('error', (event) => this.logger.error({ message: 'prisma_error', target: event.target }));
  }

  /** 실제 쿼리(SELECT 1)로 연결을 확인한다. 예외를 던지지 않는다. */
  async ping(timeoutMs: number): Promise<DatabasePing> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        this.$queryRaw<Array<{ ok: number }>>`SELECT 1::int AS ok`,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
        }),
      ]);
      return result[0]?.ok === 1 ? { ok: true, latencyMs: elapsed() } : { ok: false, latencyMs: elapsed(), reason: 'UNEXPECTED_RESPONSE' };
    } catch (error) {
      const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
      return { ok: false, latencyMs: elapsed(), reason: /timeout|timed out/i.test(text) ? 'TIMEOUT' : 'CONNECTION_FAILED' };
    } finally {
      clearTimeout(timer);
    }
  }

  /** 마지막으로 적용된 마이그레이션 이름(스키마 버전 확인용). 실패 시 null. */
  async latestMigration(): Promise<string | null> {
    try {
      const rows = await this.$queryRaw<Array<{ migration_name: string }>>`
        SELECT migration_name FROM _prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
        ORDER BY finished_at DESC LIMIT 1`;
      return rows[0]?.migration_name ?? null;
    } catch {
      return null;
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
