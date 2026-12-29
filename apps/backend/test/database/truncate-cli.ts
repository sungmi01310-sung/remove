/**
 * E2E 준비용: 테스트 DB(이름이 _test로 끝나야 함 — test-db.ts 안전 장치)의 데이터를 비운다.
 * 개발 DB(remove_db)·운영 DB에는 사용할 수 없다(testDatabaseUrl()이 거부).
 */
import { createTestClient, truncateAll } from './test-db.js';

const prisma = createTestClient();
try {
  await truncateAll(prisma);
  console.log(JSON.stringify({ truncate: 'ok', target: 'test-database' }));
} finally {
  await prisma.$disconnect();
}
