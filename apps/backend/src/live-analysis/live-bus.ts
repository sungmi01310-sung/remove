import { EventEmitter } from 'node:events';
import { Global, Inject, Injectable, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AppConfigService } from '../config/app-config.service.js';

/**
 * 인스턴스 간 실시간 제어 이벤트(권한 회수·세션 종료·Writer 교체).
 * 이벤트는 "다시 검증하라"는 신호일 뿐이며, 받은 인스턴스는 DB에서 현재 권한을 다시 확인한다(이벤트 내용을 권한 근거로 쓰지 않음).
 * Redis Pub/Sub은 놓친 메시지를 재전송하지 않으므로 Gateway는 주기적 재검증(백스톱)도 함께 수행한다.
 * 개인정보: ID만 담는다(이메일·이름·좌표 없음).
 */
export type LiveBusEvent =
  | { kind: 'AUTH_SESSION_REVOKED'; authSessionId: string }
  | { kind: 'USER_SESSIONS_REVOKED'; userId: string }
  | { kind: 'MEMBERSHIP_CHANGED'; membershipId: string }
  | { kind: 'PATIENT_ACCESS_CHANGED'; organizationId: string; patientId: string; reason: 'CONSENT_REVOKED' | 'ASSIGNMENT_CHANGED' }
  | { kind: 'LIVE_SESSION_ENDED'; liveSessionId: string; status: string }
  | { kind: 'LIVE_WRITER_CHANGED'; liveSessionId: string; generation: number };

export const LIVE_BUS_CHANNEL = 'remove:live:control';

export interface LiveBusTransport {
  publish(e: LiveBusEvent): Promise<void>;
  subscribe(handler: (e: LiveBusEvent) => void): void;
  close(): Promise<void>;
}

class MemoryTransport implements LiveBusTransport {
  private readonly ee = new EventEmitter();
  async publish(e: LiveBusEvent) {
    // 비동기 전달(발행 트랜잭션·요청 흐름을 막지 않음)
    setImmediate(() => this.ee.emit('e', e));
  }
  subscribe(handler: (e: LiveBusEvent) => void) {
    this.ee.on('e', handler);
  }
  async close() {
    this.ee.removeAllListeners();
  }
}

class RedisTransport implements LiveBusTransport {
  private readonly pub: Redis;
  private sub: Redis | null = null;
  private readonly handlers: Array<(e: LiveBusEvent) => void> = [];
  constructor(private readonly url: string) {
    this.pub = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 2000 });
    this.pub.on('error', () => undefined);
  }
  async publish(e: LiveBusEvent) {
    await this.pub.publish(LIVE_BUS_CHANNEL, JSON.stringify(e));
  }
  subscribe(handler: (e: LiveBusEvent) => void) {
    this.handlers.push(handler);
    if (this.sub) return;
    this.sub = new Redis(this.url, { maxRetriesPerRequest: null, connectTimeout: 2000 });
    this.sub.on('error', () => undefined);
    void this.sub.subscribe(LIVE_BUS_CHANNEL).catch(() => undefined);
    this.sub.on('message', (_c: string, msg: string) => {
      let e: LiveBusEvent;
      try {
        e = JSON.parse(msg) as LiveBusEvent;
      } catch {
        return;
      }
      for (const h of this.handlers) h(e);
    });
  }
  async close() {
    this.pub.disconnect();
    this.sub?.disconnect();
  }
}

export const LIVE_BUS_TRANSPORT = Symbol('LIVE_BUS_TRANSPORT');

@Injectable()
export class LiveBus implements OnModuleDestroy {
  private readonly logger = new Logger('LiveBus');
  constructor(@Inject(LIVE_BUS_TRANSPORT) private readonly transport: LiveBusTransport) {}

  /** 발행 실패는 원래 작업(로그아웃·동의 철회 등)을 실패시키지 않는다 — 주기적 재검증이 백스톱 */
  publish(e: LiveBusEvent): void {
    this.transport.publish(e).catch((error: unknown) => {
      this.logger.warn({ message: 'live_bus_publish_failed', kind: e.kind, error: error instanceof Error ? error.name : 'unknown' });
    });
  }
  subscribe(handler: (e: LiveBusEvent) => void) {
    this.transport.subscribe(handler);
  }
  async onModuleDestroy() {
    await this.transport.close();
  }
}

/** 전역: 인증·동의·담당 관계 서비스가 실시간 모듈을 import하지 않고도 회수 신호를 보낼 수 있게 한다 */
@Global()
@Module({
  providers: [
    {
      provide: LIVE_BUS_TRANSPORT,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): LiveBusTransport => (config.liveStore === 'redis' ? new RedisTransport(config.redisUrl) : new MemoryTransport()),
    },
    LiveBus,
  ],
  exports: [LiveBus],
})
export class LiveBusModule {}
