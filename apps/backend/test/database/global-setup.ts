import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createTestClient, testDatabaseUrl } from './test-db.js';

/** 테스트 DB에 마이그레이션을 적용(migrate deploy — 비파괴)하고 데이터를 비운다. */
export default async function setup() {
  const url = testDatabaseUrl();
  const backendDir = path.resolve(import.meta.dirname, '..', '..');
  execFileSync(process.execPath, [path.resolve(backendDir, '..', '..', 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
  const prisma = createTestClient();
  try {
    const { truncateAll } = await import('./test-db.js');
    await truncateAll(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
