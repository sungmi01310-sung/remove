import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

loadEnv({ path: path.join(import.meta.dirname, '..', '..', '.env'), quiet: true });

/** 테스트 DB URL. 이름이 _test 로 끝나지 않으면 즉시 중단한다(개발·시연 DB 데이터 보호). */
export function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL;
  if (!raw) throw new Error('TEST_DATABASE_URL 이 설정되지 않았습니다 (apps/backend/.env.example 참고).');
  const dbName = new URL(raw).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`안전 장치: 테스트 DB 이름은 _test 로 끝나야 합니다 (현재: ${dbName}).`);
  }
  return raw;
}

export function createTestClient(): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl(), max: 4 }) });
}

/** 모든 애플리케이션 테이블을 비운다(_prisma_migrations 제외). TRUNCATE는 행 트리거를 거치지 않는다. */
export async function truncateAll(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}
