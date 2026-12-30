import net from 'node:net';
import type { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { DependencyChecks } from './dependency-checks.js';

/** 사용하지 않는 포트를 얻는다(연결 거부 시나리오). */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** 연결은 받지만 아무 응답도 하지 않는 서버(타임아웃 시나리오). */
async function blackholeServer() {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => sockets.add(socket));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        sockets.forEach((s) => s.destroy());
        server.close(() => resolve());
      }),
  };
}

function setup(port: number, timeoutMs = 300) {
  const config = {
    databaseUrl: `postgresql://u:p@127.0.0.1:${port}/db`,
    databasePoolMax: 2,
    redisUrl: `redis://127.0.0.1:${port}`,
    healthCheckTimeoutMs: timeoutMs,
  } as unknown as AppConfigService;
  const prisma = new PrismaService(config);
  return { prisma, checks: new DependencyChecks(config, prisma) };
}

describe('DependencyChecks (실제 소켓 연결, DB 서버 없음)', () => {
  it('PostgreSQL(Prisma)에 연결할 수 없으면 down/CONNECTION_FAILED', async () => {
    // 연결 거부는 즉시 오지만, 바쁜 CI 러너에서 드라이버 초기화가 300 ms를 넘으면 거부보다 타임아웃이 먼저 날 수 있다(main CI 52687581274).
    // 이 시나리오는 '거부 → CONNECTION_FAILED' 판정을 검증하므로 타임아웃을 넉넉히 둔다(TIMEOUT 판정은 아래 별도 시나리오).
    const { prisma, checks } = setup(await freePort(), 5000);
    const result = await checks.postgres();
    await prisma.$disconnect();
    expect(result).toMatchObject({ status: 'down', reason: 'CONNECTION_FAILED' });
  });

  it('Redis에 연결할 수 없으면 down/CONNECTION_FAILED', async () => {
    const { prisma, checks } = setup(await freePort(), 5000);
    const result = await checks.redis();
    await prisma.$disconnect();
    expect(result).toMatchObject({ status: 'down', reason: 'CONNECTION_FAILED' });
  });

  it('응답 없는 PostgreSQL은 타임아웃 내에 down/TIMEOUT', async () => {
    const hole = await blackholeServer();
    const { prisma, checks } = setup(hole.port);
    const started = Date.now();
    const result = await checks.postgres();
    await prisma.$disconnect().catch(() => undefined);
    await hole.close();
    expect(result).toMatchObject({ status: 'down', reason: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('응답 없는 Redis는 타임아웃 내에 down/TIMEOUT', async () => {
    const hole = await blackholeServer();
    const { prisma, checks } = setup(hole.port);
    const started = Date.now();
    const result = await checks.redis();
    await prisma.$disconnect();
    await hole.close();
    expect(result).toMatchObject({ status: 'down', reason: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
