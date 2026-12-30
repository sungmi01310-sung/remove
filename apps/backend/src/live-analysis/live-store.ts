import { Redis } from 'ioredis';

/**
 * STEP 13 실시간 세션 공유 상태 저장소.
 * - Ticket: SHA-256(ticket) 키에 Claims를 TTL로 저장, 사용 시 원자적으로 꺼내며 삭제(GETDEL) → 재사용 불가
 * - Writer Lease: 세션당 Writer 1명. 소유자가 바뀔 때마다 세대(generation)를 증가시켜 Fencing Token으로 사용
 * - Snapshot: 집계 값만(반복 수·관측 범위·최근 각도·품질) — 원본 좌표는 저장하지 않는다
 * 프레임 목록을 Redis List에 쌓지 않는다.
 *
 * memory 구현은 단일 인스턴스(로컬 개발·테스트) 전용이다. 다중 인스턴스·production은 redis(env.validation이 강제).
 */
export interface TicketClaims {
  userId: string;
  authSessionId: string;
  membershipId: string;
  organizationId: string;
  role: string;
  issuedAt: number;
}

export type WriterResult = { ok: true; generation: number; changed: boolean } | { ok: false; generation: number };

export interface LiveStore {
  readonly kind: 'redis' | 'memory';
  putTicket(hash: string, claims: TicketClaims, ttlMs: number): Promise<void>;
  /** 원자적 1회 사용. 없거나 만료·이미 사용된 Ticket이면 null */
  consumeTicket(hash: string): Promise<TicketClaims | null>;
  /**
   * Writer 획득. 같은 소유자면 연장(세대 유지). 다른 소유자가 유효 Lease를 가지고 있으면 takeover=true일 때만 넘겨받는다.
   * floorGeneration: DB에 기록된 마지막 세대(저장소 키가 사라져도 세대가 뒤로 가지 않게)
   */
  acquireWriter(liveSessionId: string, owner: string, leaseMs: number, takeover: boolean, floorGeneration: number): Promise<WriterResult>;
  /** 소유자·세대가 모두 일치할 때만 연장. 아니면 false(Fencing) */
  renewWriter(liveSessionId: string, owner: string, generation: number, leaseMs: number): Promise<boolean>;
  releaseWriter(liveSessionId: string, owner: string): Promise<void>;
  currentGeneration(liveSessionId: string): Promise<number>;
  saveSnapshot(liveSessionId: string, json: string, ttlMs: number): Promise<void>;
  getSnapshot(liveSessionId: string): Promise<string | null>;
  deleteSession(liveSessionId: string): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

const k = {
  ticket: (h: string) => `remove:live:ticket:${h}`,
  writer: (s: string) => `remove:live:writer:${s}`,
  gen: (s: string) => `remove:live:gen:${s}`,
  snap: (s: string) => `remove:live:snapshot:${s}`,
};
/** 세대 키 보존 시간(세션 최대 길이보다 충분히 길게) */
const GEN_TTL_MS = 6 * 60 * 60 * 1000;

export class MemoryLiveStore implements LiveStore {
  readonly kind = 'memory' as const;
  private readonly kv = new Map<string, { v: string; exp: number }>();

  private get(key: string): string | null {
    const e = this.kv.get(key);
    if (!e) return null;
    if (e.exp <= Date.now()) {
      this.kv.delete(key);
      return null;
    }
    return e.v;
  }
  private set(key: string, v: string, ttlMs: number) {
    this.kv.set(key, { v, exp: Date.now() + ttlMs });
    if (this.kv.size > 10_000) for (const [kk, e] of this.kv) if (e.exp <= Date.now()) this.kv.delete(kk);
  }

  async putTicket(hash: string, claims: TicketClaims, ttlMs: number) {
    this.set(k.ticket(hash), JSON.stringify(claims), ttlMs);
  }
  async consumeTicket(hash: string) {
    const v = this.get(k.ticket(hash));
    this.kv.delete(k.ticket(hash));
    return v ? (JSON.parse(v) as TicketClaims) : null;
  }
  async acquireWriter(sid: string, owner: string, leaseMs: number, takeover: boolean, floor: number): Promise<WriterResult> {
    const cur = this.get(k.writer(sid));
    let g = Math.max(Number(this.get(k.gen(sid)) ?? 0), floor);
    if (cur === owner) {
      this.set(k.writer(sid), owner, leaseMs);
      return { ok: true, generation: g, changed: false };
    }
    if (cur && !takeover) return { ok: false, generation: g };
    g += 1;
    this.set(k.gen(sid), String(g), GEN_TTL_MS);
    this.set(k.writer(sid), owner, leaseMs);
    return { ok: true, generation: g, changed: true };
  }
  async renewWriter(sid: string, owner: string, generation: number, leaseMs: number) {
    if (this.get(k.writer(sid)) !== owner || Number(this.get(k.gen(sid)) ?? 0) !== generation) return false;
    this.set(k.writer(sid), owner, leaseMs);
    return true;
  }
  async releaseWriter(sid: string, owner: string) {
    if (this.get(k.writer(sid)) === owner) this.kv.delete(k.writer(sid));
  }
  async currentGeneration(sid: string) {
    return Number(this.get(k.gen(sid)) ?? 0);
  }
  async saveSnapshot(sid: string, json: string, ttlMs: number) {
    this.set(k.snap(sid), json, ttlMs);
  }
  async getSnapshot(sid: string) {
    return this.get(k.snap(sid));
  }
  async deleteSession(sid: string) {
    this.kv.delete(k.writer(sid));
    this.kv.delete(k.snap(sid));
  }
  async ping() {
    return true;
  }
  async close() {
    this.kv.clear();
  }
  async onModuleDestroy() {
    await this.close();
  }
}

const ACQUIRE_LUA = `
local cur = redis.call('GET', KEYS[1])
local g = tonumber(redis.call('GET', KEYS[2]) or '0')
local floor = tonumber(ARGV[4])
if g < floor then g = floor end
if cur == ARGV[1] then
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return {1, g, 0}
end
if cur and ARGV[3] ~= '1' then return {0, g, 0} end
g = g + 1
redis.call('SET', KEYS[2], g, 'PX', ARGV[5])
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return {1, g, 1}
`;
const RENEW_LUA = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if tonumber(redis.call('GET', KEYS[2]) or '0') ~= tonumber(ARGV[2]) then return 0 end
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1
`;
const RELEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`;

export class RedisLiveStore implements LiveStore {
  readonly kind = 'redis' as const;
  readonly client: Redis;

  constructor(url: string) {
    // 연결 실패 시 무한 대기하지 않는다(요청이 빠르게 실패 → LIVE_STORE_UNAVAILABLE)
    this.client = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: true, connectTimeout: 2000 });
    this.client.on('error', () => undefined);
  }

  async putTicket(hash: string, claims: TicketClaims, ttlMs: number) {
    await this.client.set(k.ticket(hash), JSON.stringify(claims), 'PX', ttlMs);
  }
  async consumeTicket(hash: string) {
    const v = await this.client.getdel(k.ticket(hash));
    return v ? (JSON.parse(v) as TicketClaims) : null;
  }
  async acquireWriter(sid: string, owner: string, leaseMs: number, takeover: boolean, floor: number): Promise<WriterResult> {
    const r = (await this.client.eval(ACQUIRE_LUA, 2, k.writer(sid), k.gen(sid), owner, leaseMs, takeover ? '1' : '0', floor, GEN_TTL_MS)) as [number, number, number];
    return r[0] === 1 ? { ok: true, generation: Number(r[1]), changed: r[2] === 1 } : { ok: false, generation: Number(r[1]) };
  }
  async renewWriter(sid: string, owner: string, generation: number, leaseMs: number) {
    return (await this.client.eval(RENEW_LUA, 2, k.writer(sid), k.gen(sid), owner, generation, leaseMs)) === 1;
  }
  async releaseWriter(sid: string, owner: string) {
    await this.client.eval(RELEASE_LUA, 1, k.writer(sid), owner);
  }
  async currentGeneration(sid: string) {
    return Number((await this.client.get(k.gen(sid))) ?? 0);
  }
  async saveSnapshot(sid: string, json: string, ttlMs: number) {
    await this.client.set(k.snap(sid), json, 'PX', ttlMs);
  }
  async getSnapshot(sid: string) {
    return this.client.get(k.snap(sid));
  }
  async deleteSession(sid: string) {
    await this.client.del(k.writer(sid), k.snap(sid));
  }
  async ping() {
    try {
      return (await this.client.ping()) === 'PONG';
    } catch {
      return false;
    }
  }
  async close() {
    this.client.disconnect();
  }
  async onModuleDestroy() {
    await this.close();
  }
}
