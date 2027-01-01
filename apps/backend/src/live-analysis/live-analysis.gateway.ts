import { hostname } from 'node:os';
import { Inject, Logger, type OnModuleDestroy } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer, type OnGatewayConnection, type OnGatewayDisconnect, type OnGatewayInit } from '@nestjs/websockets';
import {
  LIVE_CLIENT_EVENTS,
  LIVE_NAMESPACE,
  LIVE_SERVER_EVENTS,
  liveConfigFromDefinition,
  validateLiveAcquireWriter,
  validateLiveControl,
  validateLiveFrameBatch,
  validateLiveHeartbeat,
  validateLiveSnapshotRequest,
  validateLiveSubscribe,
  type LiveAccessRevokedEvent,
  type LiveAck,
  type LiveAnalysisSnapshot,
  type LiveEngineOutput,
  type LiveErrorCode,
  type UserRole,
} from '@remove/shared-types';
import type { Namespace, Socket } from 'socket.io';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { SessionService } from '../auth/services/session.service.js';
import { AppConfigService } from '../config/app-config.service.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { LiveBus, type LiveBusEvent } from './live-bus.js';
import { LiveSessionsService, sha256Hex, type LiveRole, type LiveSessionRow } from './live-sessions.service.js';
import type { LiveStore, TicketClaims } from './live-store.js';
import { LiveStreamRuntime } from './live-stream.js';
import { LIVE_STORE } from './live-tokens.js';

interface Sub {
  role: LiveRole;
  row: LiveSessionRow;
}
interface LiveSocketData {
  claims: TicketClaims;
  ctx: AuthContext;
  validatedAt: number;
  subs: Map<string, Sub>;
  writerOf: string | null;
  ctlTokens: number;
  ctlAt: number;
  revalidating: Promise<boolean> | null;
}
type LiveSocket = Socket & { data: LiveSocketData };

const room = (id: string) => `live:${id}`;
const OPEN = new Set(['CREATED', 'ACTIVE']);
/** 권한 캐시 최대 유지 시간: Batch 처리 전 이 시간이 지났으면 DB로 다시 검증(Pub/Sub 유실 대비 백스톱) */
const REVALIDATE_MS = 2000;
const SWEEP_MS = 5000;
const CONTROL_EVENTS_PER_SECOND = 20;

const wsError = (code: LiveErrorCode) => Object.assign(new Error(code), { data: { code } });
const ack = <T>(cb: unknown, a: LiveAck<T>) => {
  if (typeof cb === 'function') (cb as (a: LiveAck<T>) => void)(a);
};
const ok = <T>(eventId: string, data: T, v: number | null = null): LiveAck<T> => ({ eventId, status: 'OK', errorCode: null, serverStateVersion: v, data });
const rej = (eventId: unknown, code: LiveErrorCode): LiveAck<never> => ({ eventId: typeof eventId === 'string' ? eventId.slice(0, 64) : '', status: 'REJECTED', errorCode: code, serverStateVersion: null, data: null });
const eid = (p: unknown) => (p && typeof p === 'object' ? (p as { eventId?: unknown }).eventId : undefined);

/**
 * STEP 13 실시간 분석 Gateway(`/live-analysis`, WebSocket 전송만).
 * 보안 순서: Origin 허용 목록(어댑터 allowRequest + 여기서 재확인) → auth.ticket 1회 사용 → DB 세션·Membership 재검증 →
 * 이벤트마다 런타임 검증(알 수 없는 필드 거부) → 세션별 권한(PatientAccessPolicy·동의) → Writer Lease·세대 Fencing.
 * Payload의 role·patientId·organizationId는 권한 판단에 쓰지 않는다. Ticket·좌표·토큰은 로그에 남기지 않는다.
 * 치료사에게는 각도·반복·품질 Metric만 보내며 원본 Landmark를 중계하지 않는다. 기관 전체 Room은 만들지 않는다(세션 Room만).
 */
@WebSocketGateway({ namespace: LIVE_NAMESPACE })
export class LiveAnalysisGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  private readonly logger = new Logger('LiveGateway');
  @WebSocketServer() nsp!: Namespace;
  readonly runtimes = new Map<string, LiveStreamRuntime>();
  private readonly defCache = new Map<string, LiveSessionRow>();
  readonly instanceId: string;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly sessions: SessionService,
    private readonly live: LiveSessionsService,
    private readonly bus: LiveBus,
    private readonly metrics: MetricsService,
    @Inject(LIVE_STORE) private readonly store: LiveStore,
  ) {
    this.instanceId = config.liveInstanceId ?? `${hostname()}-${process.pid}`;
  }

  afterInit(nsp: Namespace) {
    nsp.use((socket, next) => {
      this.authenticate(socket as LiveSocket).then(
        () => next(),
        (e: unknown) => {
          const code = (e instanceof Error ? e.message : 'SOCKET_AUTH_REQUIRED') as LiveErrorCode;
          this.metrics.liveConnectRejected.inc({ reason: code });
          next(wsError(code));
        },
      );
    });
    this.bus.subscribe((e) => void this.onBus(e).catch(() => undefined));
    this.sweepTimer = setInterval(() => void this.sweep().catch(() => undefined), SWEEP_MS);
    this.sweepTimer.unref();
  }

  onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const rt of this.runtimes.values()) rt.end();
    this.runtimes.clear();
  }

  private owner(s: Socket) {
    return `${this.instanceId}:${s.id}`;
  }

  // ── 연결 인증 ────────────────────────────────────────────────────────────

  private async authenticate(socket: LiveSocket) {
    if (!this.config.liveAnalysisEnabled) throw new Error('SOCKET_AUTH_REQUIRED');
    const origin = socket.handshake.headers.origin;
    if (!origin || !this.config.corsOrigins.includes(origin)) throw new Error('ORIGIN_NOT_ALLOWED');
    // Ticket은 URL에 두지 않는다 — Query에 있으면 사용하지 않고 거부
    if (socket.handshake.query && 'ticket' in socket.handshake.query) throw new Error('SOCKET_AUTH_REQUIRED');
    const auth = socket.handshake.auth as Record<string, unknown> | undefined;
    const ticket = auth?.ticket;
    if (typeof ticket !== 'string' || ticket.length < 40 || ticket.length > 64 || !/^[A-Za-z0-9_-]+$/.test(ticket)) throw new Error('SOCKET_AUTH_REQUIRED');
    let claims: TicketClaims | null;
    try {
      claims = await this.store.consumeTicket(sha256Hex(ticket));
    } catch {
      throw new Error('LIVE_STORE_UNAVAILABLE');
    }
    if (!claims) throw new Error('SOCKET_TICKET_EXPIRED'); // 만료·재사용·위조 모두(구분 정보 노출 안 함)
    let ctx: AuthContext;
    try {
      ctx = await this.sessions.resolveContext({ sub: claims.userId, sid: claims.authSessionId, membershipId: claims.membershipId, organizationId: claims.organizationId, role: claims.role as UserRole });
    } catch {
      throw new Error('LIVE_ACCESS_REVOKED');
    }
    if (ctx.role === 'ADMIN') throw new Error('LIVE_ACCESS_REVOKED');
    let same = 0;
    for (const s of this.nsp.sockets.values()) if ((s as LiveSocket).data?.ctx?.membershipId === ctx.membershipId) same += 1;
    if (same >= this.config.liveMaxConnectionsPerUser) throw new Error('RATE_LIMIT_EXCEEDED');
    socket.data = { claims, ctx, validatedAt: Date.now(), subs: new Map(), writerOf: null, ctlTokens: CONTROL_EVENTS_PER_SECOND, ctlAt: Date.now(), revalidating: null };
  }

  handleConnection(socket: LiveSocket) {
    if (!socket.data?.ctx) {
      socket.disconnect(true);
      return;
    }
    this.metrics.liveConnections.inc({ role: socket.data.ctx.role });
    const on = (event: string, fn: (p: unknown, cb: unknown) => Promise<void>) =>
      socket.on(event, (p: unknown, cb: unknown) => {
        if (event !== LIVE_CLIENT_EVENTS.frameBatch && !this.takeControlToken(socket)) return ack(cb, rej(eid(p), 'RATE_LIMIT_EXCEEDED'));
        fn(p, cb).catch((error: unknown) => {
          this.logger.warn({ message: 'live_handler_failed', event, error: error instanceof Error ? error.name : 'unknown' });
          ack(cb, rej(eid(p), 'LIVE_STORE_UNAVAILABLE'));
        });
      });
    on(LIVE_CLIENT_EVENTS.subscribe, (p, cb) => this.onSubscribe(socket, p, cb));
    on(LIVE_CLIENT_EVENTS.unsubscribe, (p, cb) => this.onUnsubscribe(socket, p, cb));
    on(LIVE_CLIENT_EVENTS.acquireWriter, (p, cb) => this.onAcquire(socket, p, cb));
    on(LIVE_CLIENT_EVENTS.frameBatch, (p, cb) => this.onBatch(socket, p, cb));
    on(LIVE_CLIENT_EVENTS.pause, (p, cb) => this.onPause(socket, p, cb, true));
    on(LIVE_CLIENT_EVENTS.resume, (p, cb) => this.onPause(socket, p, cb, false));
    on(LIVE_CLIENT_EVENTS.requestSnapshot, (p, cb) => this.onSnapshot(socket, p, cb));
    on(LIVE_CLIENT_EVENTS.heartbeat, (p, cb) => this.onHeartbeat(socket, p, cb));
  }

  async handleDisconnect(socket: LiveSocket) {
    if (!socket.data?.ctx) return;
    this.metrics.liveConnections.dec({ role: socket.data.ctx.role });
    const id = socket.data.writerOf;
    const rt = id ? this.runtimes.get(id) : undefined;
    if (id && rt && rt.owner === this.owner(socket)) {
      // Writer 연결 종료: 마지막 상태 저장 → Lease 해제 → 런타임 정리. 재연결은 새 Ticket + 새 세대(구간 재시작)
      await this.saveSnapshot(rt, false, true);
      this.disposeRuntime(id);
      await this.store.releaseWriter(id, rt.owner).catch(() => undefined);
      this.nsp.to(room(id)).emit(LIVE_SERVER_EVENTS.sessionState, { liveSessionId: id, status: 'ACTIVE', streamStatus: 'DISCONNECTED', sessionGeneration: rt.generation, stateVersion: rt.stateVersion, reason: 'WRITER_DISCONNECTED' });
      void this.live.recordEvent({ id, organizationId: rt.organizationId }, 'WRITER_DISCONNECTED', rt.generation, rt.writerMembershipId);
    }
  }

  private takeControlToken(s: LiveSocket) {
    const now = Date.now();
    s.data.ctlTokens = Math.min(CONTROL_EVENTS_PER_SECOND, s.data.ctlTokens + ((now - s.data.ctlAt) / 1000) * CONTROL_EVENTS_PER_SECOND);
    s.data.ctlAt = now;
    if (s.data.ctlTokens < 1) return false;
    s.data.ctlTokens -= 1;
    return true;
  }

  // ── 핸들러 ───────────────────────────────────────────────────────────────

  private async onSubscribe(s: LiveSocket, p: unknown, cb: unknown) {
    const v = validateLiveSubscribe(p);
    if (!v.ok) return ack(cb, rej(eid(p), 'INVALID_EVENT_PAYLOAD'));
    const { eventId, liveSessionId } = v.value;
    const row = await this.live.findRow(s.data.ctx.organizationId, liveSessionId);
    const role = row ? await this.live.accessRole(s.data.ctx, row) : null;
    if (!row || !role) {
      const why = row ? await this.live.denyReason(s.data.ctx, row) : 'NOT_FOUND';
      return ack(cb, rej(eventId, why === 'LIVE_MONITORING_CONSENT_REQUIRED' ? why : 'LIVE_SESSION_NOT_FOUND'));
    }
    if (!OPEN.has(row.status)) return ack(cb, rej(eventId, 'LIVE_SESSION_NOT_ACTIVE'));
    if (row.expiresAt.getTime() <= Date.now()) return ack(cb, rej(eventId, 'LIVE_SESSION_EXPIRED'));
    const first = !s.data.subs.has(liveSessionId);
    s.data.subs.set(liveSessionId, { role, row });
    await s.join(room(liveSessionId));
    if (first && role === 'MONITOR') void this.live.auditMonitorJoin(s.data.ctx, liveSessionId);
    const snapshot = await this.currentSnapshot(row);
    ack(cb, ok(eventId, { role, snapshot }, snapshot.stateVersion));
  }

  private async onUnsubscribe(s: LiveSocket, p: unknown, cb: unknown) {
    const v = validateLiveSnapshotRequest(p);
    if (!v.ok) return ack(cb, rej(eid(p), 'INVALID_EVENT_PAYLOAD'));
    s.data.subs.delete(v.value.liveSessionId);
    await s.leave(room(v.value.liveSessionId));
    ack(cb, ok(v.value.eventId, {}));
  }

  private async onAcquire(s: LiveSocket, p: unknown, cb: unknown) {
    const v = validateLiveAcquireWriter(p);
    if (!v.ok) return ack(cb, rej(eid(p), 'INVALID_EVENT_PAYLOAD'));
    const { eventId, liveSessionId, takeover } = v.value;
    const sub = s.data.subs.get(liveSessionId);
    if (!sub || sub.role !== 'WRITER') return ack(cb, rej(eventId, 'WRITER_LEASE_REQUIRED'));
    const row = await this.live.findRow(s.data.ctx.organizationId, liveSessionId);
    if (!row || (await this.live.accessRole(s.data.ctx, row)) !== 'WRITER') return ack(cb, rej(eventId, 'LIVE_ACCESS_REVOKED'));
    if (!OPEN.has(row.status)) return ack(cb, rej(eventId, 'LIVE_SESSION_NOT_ACTIVE'));
    if (row.expiresAt.getTime() <= Date.now()) return ack(cb, rej(eventId, 'LIVE_SESSION_EXPIRED'));
    if (!(await this.live.writerConsentsActive(row))) return ack(cb, rej(eventId, 'LIVE_CONSENT_REVOKED'));
    const owner = this.owner(s);
    const r = await this.store.acquireWriter(liveSessionId, owner, this.config.liveWriterLeaseMs, Boolean(takeover), Math.max(0, row.sessionGeneration - 1));
    if (!r.ok) return ack(cb, rej(eventId, 'WRITER_LEASE_HELD'));
    let rt = this.runtimes.get(liveSessionId);
    if (r.changed || !rt || rt.owner !== owner) {
      if (rt) this.disposeRuntime(liveSessionId);
      const prev = await this.live.getSnapshot(liveSessionId);
      const def = await this.live.definitionConfig(row);
      rt = new LiveStreamRuntime(
        liveSessionId,
        row.organizationId,
        row.patientId,
        r.generation,
        owner,
        s.data.ctx.membershipId,
        def,
        row.analyzedBodySide as 'LEFT' | 'RIGHT',
        { queueMax: this.config.liveQueueMaxBatches, batchesPerSecond: this.config.liveMaxBatchesPerSecond },
        prev && prev.sessionGeneration < r.generation ? prev.provisionalRepetitionCount : 0,
        {
          onOutput: (x, out) => this.onOutput(x, out),
          onPressure: (x, depth, dropped) => this.nsp.to(room(x.liveSessionId)).emit(LIVE_SERVER_EVENTS.serverPressure, { liveSessionId: x.liveSessionId, queueDepth: depth, droppedFrames: dropped }),
          onDropped: (reason, frames) => this.metrics.liveFramesDropped.inc({ reason }, frames),
        },
      );
      if (prev && prev.sessionGeneration < r.generation) rt.inheritCounters(prev);
      rt.lastRenewAt = Date.now();
      this.runtimes.set(liveSessionId, rt);
      this.defCache.set(liveSessionId, row);
      this.metrics.liveActiveSessions.set(this.runtimes.size);
      if (r.changed) {
        if (r.generation > 1) this.metrics.liveWriterTakeovers.inc();
        this.bus.publish({ kind: 'LIVE_WRITER_CHANGED', liveSessionId, generation: r.generation });
        await this.live.recordWriterChange(row, s.data.ctx.membershipId, r.generation, Boolean(takeover));
      }
      await this.saveSnapshot(rt, true, true);
      this.nsp.to(room(liveSessionId)).emit(LIVE_SERVER_EVENTS.sessionState, { liveSessionId, status: 'ACTIVE', streamStatus: rt.status, sessionGeneration: rt.generation, stateVersion: rt.stateVersion, reason: r.changed ? 'WRITER_ACQUIRED' : null });
    }
    s.data.writerOf = liveSessionId;
    ack(cb, ok(eventId, { sessionGeneration: rt.generation, streamEpoch: rt.epoch, leaseExpiresInMs: this.config.liveWriterLeaseMs, nextSequenceNumber: rt.nextSeq }, rt.stateVersion));
  }

  private async onBatch(s: LiveSocket, p: unknown, cb: unknown) {
    const v = validateLiveFrameBatch(p);
    if (!v.ok) {
      this.metrics.liveBatchesRejected.inc({ reason: 'INVALID_FRAME_BATCH' });
      return ack(cb, rej(eid(p), 'INVALID_FRAME_BATCH'));
    }
    const b = v.value;
    const rt = this.runtimes.get(b.liveSessionId);
    if (!rt || rt.owner !== this.owner(s)) {
      this.metrics.liveBatchesRejected.inc({ reason: 'WRITER_LEASE_REQUIRED' });
      return ack(cb, rej(b.eventId, 'WRITER_LEASE_REQUIRED'));
    }
    if (!rt.takeToken()) {
      this.metrics.liveBatchesRejected.inc({ reason: 'RATE_LIMIT_EXCEEDED' });
      this.metrics.liveFramesDropped.inc({ reason: 'RATE_LIMIT' }, b.frames.length);
      rt.droppedFrameCount += b.frames.length;
      return ack(cb, rej(b.eventId, 'RATE_LIMIT_EXCEEDED'));
    }
    const now = Date.now();
    if (now - s.data.validatedAt > REVALIDATE_MS && !(await this.revalidate(s))) return ack(cb, rej(b.eventId, 'LIVE_ACCESS_REVOKED'));
    const row = this.defCache.get(b.liveSessionId);
    if (row && row.expiresAt.getTime() <= now) {
      await this.endExpired(rt, row);
      return ack(cb, rej(b.eventId, 'LIVE_SESSION_EXPIRED'));
    }
    if (now - rt.lastRenewAt > this.config.liveWriterLeaseMs / 3) {
      const renewed = await this.confirmWriter(rt);
      if (renewed === null) {
        this.metrics.liveBatchesRejected.inc({ reason: 'LIVE_STORE_UNAVAILABLE' });
        return ack(cb, rej(b.eventId, 'LIVE_STORE_UNAVAILABLE'));
      }
      if (!renewed) {
        this.fence(rt, s);
        return ack(cb, rej(b.eventId, 'WRITER_LEASE_EXPIRED'));
      }
      rt.lastRenewAt = now;
    }
    const outcome = await rt.enqueue(b);
    if (outcome.status === 'DUPLICATE') this.metrics.liveDuplicateBatches.inc();
    if (outcome.status === 'REJECTED' && outcome.errorCode) this.metrics.liveBatchesRejected.inc({ reason: outcome.errorCode });
    if (outcome.status === 'ACCEPTED' && outcome.data) {
      this.metrics.liveFramesAccepted.inc(outcome.data.acceptedFrames);
      this.metrics.liveBatchProcessing.observe(outcome.data.serverProcessingMs / 1000);
      if (outcome.data.gapBefore > 0) this.metrics.liveSequenceGaps.inc(outcome.data.gapBefore);
    }
    ack(cb, { eventId: b.eventId, status: outcome.status, errorCode: outcome.errorCode, serverStateVersion: rt.stateVersion, data: outcome.data });
  }

  private async onPause(s: LiveSocket, p: unknown, cb: unknown, paused: boolean) {
    const v = validateLiveControl(p);
    if (!v.ok) return ack(cb, rej(eid(p), 'INVALID_EVENT_PAYLOAD'));
    const rt = this.runtimes.get(v.value.liveSessionId);
    if (!rt || rt.owner !== this.owner(s)) return ack(cb, rej(v.value.eventId, 'WRITER_LEASE_REQUIRED'));
    if (v.value.sessionGeneration !== rt.generation) return ack(cb, rej(v.value.eventId, 'STALE_STREAM_GENERATION'));
    const out = rt.setPaused(paused, rt.lastCaptureTs ?? 0);
    this.onOutput(rt, out);
    void this.live.recordEvent({ id: rt.liveSessionId, organizationId: rt.organizationId }, paused ? 'PAUSED' : 'RESUMED', rt.generation, s.data.ctx.membershipId);
    await this.saveSnapshot(rt, true, true);
    this.nsp.to(room(rt.liveSessionId)).emit(LIVE_SERVER_EVENTS.sessionState, { liveSessionId: rt.liveSessionId, status: 'ACTIVE', streamStatus: rt.status, sessionGeneration: rt.generation, stateVersion: rt.stateVersion, reason: paused ? 'PAUSED' : 'RESUMED' });
    ack(cb, ok(v.value.eventId, { streamEpoch: rt.epoch, nextSequenceNumber: rt.nextSeq }, rt.stateVersion));
  }

  private async onSnapshot(s: LiveSocket, p: unknown, cb: unknown) {
    const v = validateLiveSnapshotRequest(p);
    if (!v.ok) return ack(cb, rej(eid(p), 'INVALID_EVENT_PAYLOAD'));
    const sub = s.data.subs.get(v.value.liveSessionId);
    if (!sub) return ack(cb, rej(v.value.eventId, 'LIVE_SESSION_NOT_FOUND'));
    const snap = await this.currentSnapshot(sub.row);
    ack(cb, ok(v.value.eventId, snap, snap.stateVersion));
  }

  private async onHeartbeat(s: LiveSocket, p: unknown, cb: unknown) {
    const v = validateLiveHeartbeat(p);
    if (!v.ok) return ack(cb, rej(eid(p), 'INVALID_EVENT_PAYLOAD'));
    let version: number | null = null;
    const rt = v.value.liveSessionId ? this.runtimes.get(v.value.liveSessionId) : undefined;
    if (rt && rt.owner === this.owner(s)) {
      const renewed = await this.confirmWriter(rt);
      if (renewed === null) return ack(cb, rej(v.value.eventId, 'LIVE_STORE_UNAVAILABLE'));
      if (!renewed) {
        this.fence(rt, s);
        return ack(cb, rej(v.value.eventId, 'WRITER_LEASE_EXPIRED'));
      }
      rt.lastRenewAt = Date.now();
      version = rt.stateVersion;
    }
    ack(cb, ok(v.value.eventId, { echoClientTime: v.value.clientTime, serverStateVersion: version }, version));
  }

  // ── 출력·스냅샷 ─────────────────────────────────────────────────────────

  private onOutput(rt: LiveStreamRuntime, out: LiveEngineOutput) {
    const r = room(rt.liveSessionId);
    for (const f of out.feedback) this.nsp.to(r).emit(LIVE_SERVER_EVENTS.feedback, { ...f, liveSessionId: rt.liveSessionId });
    for (const rep of out.repetitions) {
      this.nsp.to(r).emit(LIVE_SERVER_EVENTS.repetition, { ...rep, countedNumber: rep.countedNumber === null ? null : rt.baseCount + rep.countedNumber, liveSessionId: rt.liveSessionId, provisional: true });
    }
    const m = rt.takeMetrics(Date.now(), out.repetitions.length > 0 || out.transitions.length > 0);
    if (m) this.nsp.to(r).emit(LIVE_SERVER_EVENTS.metrics, m);
    // 반복 수 변화는 즉시 저장(종료 요청이 최신 잠정 수를 읽도록), 그 외는 1초 간격
    void this.saveSnapshot(rt, true, out.repetitions.length > 0);
    if (Date.now() - rt.lastTouchAt > 30_000) {
      rt.lastTouchAt = Date.now();
      void this.live.touch({ id: rt.liveSessionId, organizationId: rt.organizationId });
    }
  }

  private async saveSnapshot(rt: LiveStreamRuntime, writerConnected: boolean, force: boolean) {
    const now = Date.now();
    if (!force && now - rt.lastSnapshotAt < 1000) return;
    rt.lastSnapshotAt = now;
    const row = this.defCache.get(rt.liveSessionId);
    const ttl = Math.max(60_000, (row?.expiresAt.getTime() ?? now) - now + 3_600_000);
    await this.store.saveSnapshot(rt.liveSessionId, JSON.stringify(rt.snapshot(writerConnected, row?.exerciseType ?? '')), ttl).catch(() => undefined);
  }

  private async currentSnapshot(row: LiveSessionRow): Promise<LiveAnalysisSnapshot> {
    const rt = this.runtimes.get(row.id);
    if (rt) return rt.snapshot(true, row.exerciseType);
    const stored = await this.live.getSnapshot(row.id);
    if (stored) return stored;
    const c = liveConfigFromDefinition(await this.live.definitionConfig(row), row.analyzedBodySide as 'LEFT' | 'RIGHT');
    return {
      liveSessionId: row.id,
      sessionGeneration: row.sessionGeneration,
      stateVersion: 0,
      streamStatus: 'READY',
      resultStage: 'PROVISIONAL',
      engineVersion: row.engineVersion,
      exerciseType: row.exerciseType,
      analyzedBodySide: row.analyzedBodySide as 'LEFT' | 'RIGHT',
      primaryMetric: c.convention,
      motionState: 'UNINITIALIZED',
      provisionalRepetitionCount: 0,
      latestJointAngle: { raw: null, smoothed: null, unit: 'DEGREE' },
      latestAngularVelocity: { raw: null, smoothed: null, unit: 'DEGREE_PER_SECOND' },
      observedMovementRange: { minAngle: null, maxAngle: null, unit: 'DEGREE' },
      configuredRange: { lower: c.configuredRange.lower, upper: c.configuredRange.upper, thresholdSource: c.thresholdSource },
      latestQuality: { status: 'INSUFFICIENT', validRatio: null, observedFps: null, windowMs: c.qualityWindowMs, dominantReason: null, flags: ['NO_DATA'] },
      observedFrameCount: 0,
      acceptedFrameCount: 0,
      droppedFrameCount: 0,
      duplicateBatchCount: 0,
      missingSequenceCount: 0,
      lastCaptureTimestampMs: null,
      writerConnected: false,
      updatedAt: new Date().toISOString(),
    };
  }

  private disposeRuntime(id: string) {
    const rt = this.runtimes.get(id);
    if (!rt) return;
    rt.end();
    this.runtimes.delete(id);
    // 세션 메타 캐시는 런타임과 수명을 같이한다(연결 종료 후 남지 않게)
    this.defCache.delete(id);
    this.metrics.liveActiveSessions.set(this.runtimes.size);
  }

  /**
   * Writer 권한 확인·연장. false = 저장소가 아니라고 답함(회수), null = 저장소에 물어보지 못함.
   * null이면 그 요청만 거부하고 Writer는 남긴다. 확인되지 않은 동안 Batch를 받지 않으므로 인수(takeover) 뒤 이전 Writer가 쓰는 일은 없다.
   */
  private confirmWriter(rt: LiveStreamRuntime): Promise<boolean | null> {
    return this.store.renewWriter(rt.liveSessionId, rt.owner, rt.generation, this.config.liveWriterLeaseMs).catch(() => null);
  }

  /** Fencing: 이 인스턴스의 Writer가 더 이상 유효하지 않음(다른 연결이 넘겨받았거나 Lease 만료) */
  private fence(rt: LiveStreamRuntime, s?: Socket) {
    this.disposeRuntime(rt.liveSessionId);
    const target = s ?? this.nsp.sockets.get(rt.owner.slice(this.instanceId.length + 1));
    if (target) {
      (target as LiveSocket).data.writerOf = null;
      target.emit(LIVE_SERVER_EVENTS.error, { code: 'WRITER_LEASE_EXPIRED', message: 'WRITER_LEASE_EXPIRED' });
    }
  }

  private async endExpired(rt: LiveStreamRuntime, row: LiveSessionRow) {
    const snap = rt.snapshot(false, row.exerciseType);
    await this.store.saveSnapshot(rt.liveSessionId, JSON.stringify(snap), 3_600_000).catch(() => undefined);
    await this.live.markEnded(row, 'EXPIRED', snap);
  }

  // ── 재검증·회수 ─────────────────────────────────────────────────────────

  /** DB 기준 재검증. 실패하면 access-revoked 후 연결 종료(그 소켓이 Writer면 런타임·Lease 정리) */
  revalidate(s: LiveSocket): Promise<boolean> {
    if (s.data.revalidating) return s.data.revalidating;
    s.data.revalidating = this.doRevalidate(s).finally(() => {
      s.data.revalidating = null;
    });
    return s.data.revalidating;
  }

  private async doRevalidate(s: LiveSocket): Promise<boolean> {
    const c = s.data.claims;
    let ctx: AuthContext;
    try {
      ctx = await this.sessions.resolveContext({ sub: c.userId, sid: c.authSessionId, membershipId: c.membershipId, organizationId: c.organizationId, role: c.role as UserRole });
    } catch {
      await this.revoke(s, null, 'SESSION_REVOKED');
      return false;
    }
    s.data.ctx = ctx;
    for (const [id, sub] of s.data.subs) {
      const row = await this.live.findRow(ctx.organizationId, id);
      if (!row) {
        await this.revoke(s, id, 'MEMBERSHIP_CHANGED');
        return false;
      }
      if (!OPEN.has(row.status)) {
        s.emit(LIVE_SERVER_EVENTS.sessionEnded, { liveSessionId: id, status: row.status });
        s.data.subs.delete(id);
        await s.leave(room(id));
        continue;
      }
      const role = await this.live.accessRole(ctx, row);
      if (!role) {
        const why = await this.live.denyReason(ctx, row);
        const reason: LiveAccessRevokedEvent['reason'] = sub.role === 'MONITOR' && why === 'LIVE_MONITORING_CONSENT_REQUIRED' ? 'CONSENT_REVOKED' : 'ASSIGNMENT_ENDED';
        await this.revoke(s, id, reason);
        return false;
      }
      if (role === 'WRITER' && s.data.writerOf === id && !(await this.live.writerConsentsActive(row))) {
        const rt = this.runtimes.get(id);
        await this.live.markEnded(row, 'CONSENT_REVOKED', rt ? rt.snapshot(false, row.exerciseType) : null);
        await this.revoke(s, id, 'CONSENT_REVOKED');
        return false;
      }
      sub.row = row;
      sub.role = role;
    }
    s.data.validatedAt = Date.now();
    return true;
  }

  private async revoke(s: LiveSocket, liveSessionId: string | null, reason: LiveAccessRevokedEvent['reason']) {
    this.metrics.liveRevocations.inc({ reason });
    const w = s.data.writerOf;
    const rt = w ? this.runtimes.get(w) : undefined;
    if (w && rt && rt.owner === this.owner(s)) {
      await this.saveSnapshot(rt, false, true);
      this.disposeRuntime(w);
      await this.store.releaseWriter(w, rt.owner).catch(() => undefined);
      s.data.writerOf = null;
    }
    s.emit(LIVE_SERVER_EVENTS.accessRevoked, { liveSessionId, reason } satisfies LiveAccessRevokedEvent);
    void this.live.auditRevoked(s.data.claims, liveSessionId, reason);
    s.data.subs.clear();
    s.disconnect(true);
  }

  private localSockets(): LiveSocket[] {
    return [...this.nsp.sockets.values()].filter((x) => (x as LiveSocket).data?.ctx) as LiveSocket[];
  }

  private async onBus(e: LiveBusEvent) {
    switch (e.kind) {
      case 'AUTH_SESSION_REVOKED':
        await Promise.all(this.localSockets().filter((s) => s.data.claims.authSessionId === e.authSessionId).map((s) => this.revalidate(s)));
        return;
      case 'USER_SESSIONS_REVOKED':
        await Promise.all(this.localSockets().filter((s) => s.data.claims.userId === e.userId).map((s) => this.revalidate(s)));
        return;
      case 'MEMBERSHIP_CHANGED':
        await Promise.all(this.localSockets().filter((s) => s.data.claims.membershipId === e.membershipId).map((s) => this.revalidate(s)));
        return;
      case 'PATIENT_ACCESS_CHANGED':
        await Promise.all(
          this.localSockets()
            .filter((s) => [...s.data.subs.values()].some((x) => x.row.organizationId === e.organizationId && x.row.patientId === e.patientId))
            .map((s) => this.revalidate(s)),
        );
        return;
      case 'LIVE_WRITER_CHANGED': {
        const rt = this.runtimes.get(e.liveSessionId);
        if (rt && rt.generation < e.generation) this.fence(rt);
        return;
      }
      case 'LIVE_SESSION_ENDED': {
        const rt = this.runtimes.get(e.liveSessionId);
        if (rt) {
          this.disposeRuntime(e.liveSessionId);
          await this.store.releaseWriter(e.liveSessionId, rt.owner).catch(() => undefined);
        }
        for (const s of this.localSockets()) {
          if (!s.data.subs.has(e.liveSessionId)) continue;
          s.emit(LIVE_SERVER_EVENTS.sessionEnded, { liveSessionId: e.liveSessionId, status: e.status });
          s.data.subs.delete(e.liveSessionId);
          if (s.data.writerOf === e.liveSessionId) s.data.writerOf = null;
          await s.leave(room(e.liveSessionId));
        }
        this.defCache.delete(e.liveSessionId);
        return;
      }
    }
  }

  /** 주기 작업: 오래된 권한 재검증(백스톱), 연결된 Writer의 Lease 연장, 만료 세션 종료 */
  private async sweep() {
    const now = Date.now();
    for (const s of this.localSockets()) if (now - s.data.validatedAt > SWEEP_MS) await this.revalidate(s);
    for (const rt of this.runtimes.values()) {
      const row = this.defCache.get(rt.liveSessionId);
      if (row && row.expiresAt.getTime() <= now) {
        await this.endExpired(rt, row);
        continue;
      }
      const renewed = await this.confirmWriter(rt);
      if (renewed) rt.lastRenewAt = now;
      else if (renewed === false) this.fence(rt);
    }
  }

  /** ADMIN 운영 지표(이 인스턴스 기준) — 환자·세션 식별자·임상 값 없음 */
  opsStats() {
    const sockets = this.localSockets();
    return {
      instanceId: this.instanceId,
      store: this.store.kind,
      connections: sockets.length,
      writerSessions: this.runtimes.size,
      monitorSubscriptions: sockets.reduce((n, s) => n + [...s.data.subs.values()].filter((x) => x.role === 'MONITOR').length, 0),
      queuePressureSessions: [...this.runtimes.values()].filter((r) => r.droppedFrameCount > 0).length,
    };
  }
}
