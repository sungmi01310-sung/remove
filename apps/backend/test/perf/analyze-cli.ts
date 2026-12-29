/** 성능 분석 보조(테스트 DB 전용): 대량 삽입 직후 통계 갱신(ANALYZE). 데이터는 변경하지 않는다. */
import { createTestClient } from '../database/test-db.js';

const p = createTestClient();
await p.$executeRawUnsafe('ANALYZE');
console.log('analyze ok');
await p.$disconnect();
