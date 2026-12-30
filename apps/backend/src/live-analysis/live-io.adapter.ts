import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { LIVE_LIMITS } from '@remove/shared-types';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { AppConfigService } from '../config/app-config.service.js';

/**
 * Socket.IO 서버 구성(STEP 13).
 * - WebSocket 전송만(HTTP Long-Polling Fallback 없음 → 다중 인스턴스에서 Sticky Session이 필요 없다)
 * - Origin 허용 목록을 핸드셰이크 전에 확인(allowRequest). CORS만으로 WebSocket이 보호된다고 가정하지 않는다 —
 *   Gateway 인증 미들웨어가 Origin·Ticket을 다시 확인한다
 * - 메시지 크기 상한(maxHttpBufferSize), Heartbeat(ping) 간격·Timeout
 * - LIVE_STORE=redis면 @socket.io/redis-adapter로 인스턴스 간 Room 전송(놓친 이벤트를 재전송하지 않음 → 재연결 시 Snapshot)
 * - production은 HTTPS 뒤에서만 운영(WSS). ws:// 직접 노출 금지는 프록시·프런트엔드 설정에서 강제(문서 97)
 */
export class LiveIoAdapter extends IoAdapter {
  private pub: Redis | null = null;
  private sub: Redis | null = null;

  constructor(
    app: INestApplicationContext,
    private readonly config: AppConfigService,
  ) {
    super(app);
  }

  override createIOServer(port: number | undefined, options?: ServerOptions): Server {
    const origins = new Set(this.config.corsOrigins);
    const server: Server = super.createIOServer(port, {
      ...options,
      transports: ['websocket'],
      allowUpgrades: false,
      allowEIO3: false,
      maxHttpBufferSize: LIVE_LIMITS.maxPayloadBytes,
      pingInterval: 10_000,
      pingTimeout: 8_000,
      connectTimeout: 10_000,
      serveClient: false,
      cors: { origin: [...origins], credentials: false, methods: ['GET'] },
      allowRequest: (req, cb) => cb(null, typeof req.headers.origin === 'string' && origins.has(req.headers.origin)),
    } as ServerOptions);
    if (this.config.liveStore === 'redis' && !this.pub) {
      this.pub = new Redis(this.config.redisUrl, { maxRetriesPerRequest: null, connectTimeout: 2000 });
      this.sub = this.pub.duplicate();
      this.pub.on('error', () => undefined);
      this.sub.on('error', () => undefined);
      server.adapter(createAdapter(this.pub, this.sub, { key: 'remove:live:io' }));
    }
    return server;
  }

  override async close(server: Server): Promise<void> {
    await super.close(server);
    this.pub?.disconnect();
    this.sub?.disconnect();
    this.pub = null;
    this.sub = null;
  }
}
