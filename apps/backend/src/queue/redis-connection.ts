import type { ConnectionOptions } from 'bullmq';

/**
 * REDIS_URL → BullMQ 연결 옵션. 접속 문자열(비밀번호 포함 가능)은 로그에 출력하지 않는다.
 * - Worker 연결: maxRetriesPerRequest=null (BullMQ 요구사항, 블로킹 명령 사용)
 * - Producer 연결: 오프라인 큐를 끄고 빠르게 실패시켜 Outbox가 재시도하도록 한다
 */
export function bullConnection(redisUrl: string, role: 'worker' | 'producer'): ConnectionOptions {
  const url = new URL(redisUrl);
  const db = url.pathname && url.pathname !== '/' ? Number(url.pathname.slice(1)) : 0;
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: Number.isInteger(db) ? db : 0,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    connectionName: `remove-${role}`,
    maxRetriesPerRequest: role === 'worker' ? null : 1,
    enableOfflineQueue: role === 'worker',
    connectTimeout: 3000,
  };
}
