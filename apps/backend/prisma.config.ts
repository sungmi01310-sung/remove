/**
 * Prisma 7 CLI 설정 (migrate / generate / seed / studio).
 *
 * - Prisma 7은 .env를 자동으로 읽지 않는다 → dotenv로 apps/backend/.env 를 명시적으로 로드한다.
 *   이미 설정된 환경변수(CI·Docker·테스트 스크립트)가 우선하며 .env는 덮어쓰지 않는다.
 * - 접속 문자열은 환경변수로만 주입한다(코드에 하드코딩 금지).
 *   DATABASE_URL          : 대상 DB (호스트 실행 시 127.0.0.1, Docker 내부에서는 postgres 서비스명)
 *   SHADOW_DATABASE_URL   : migrate dev 전용 shadow DB (CREATEDB 권한 없이 사용하기 위한 전용 DB)
 * - generate / validate / format 은 DB 접속이 필요 없으므로 URL이 없어도 동작한다.
 */
import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

loadEnv({ path: path.join(import.meta.dirname, '.env'), quiet: true });

export default defineConfig({
  schema: path.join(import.meta.dirname, 'prisma', 'schema.prisma'),
  migrations: {
    path: path.join(import.meta.dirname, 'prisma', 'migrations'),
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL,
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
