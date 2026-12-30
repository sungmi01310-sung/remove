import { randomUUID } from 'node:crypto';
import { MemoryLiveStore, RedisLiveStore, type LiveStore, type TicketClaims } from './live-store.js';

const claims: TicketClaims = { userId: 'u', authSessionId: 's', membershipId: 'm', organizationId: 'o', role: 'PATIENT', issuedAt: 1 };

function contract(name: string, make: () => LiveStore, enabled = true) {
  (enabled ? describe : describe.skip)(name, () => {
    let store: LiveStore;
    const sid = () => randomUUID();
    beforeAll(() => {
      store = make();
    });
    afterAll(() => store.close());

    it('Ticket은 한 번만 사용된다(동시 사용 시 하나만 성공)', async () => {
      const h = randomUUID();
      await store.putTicket(h, claims, 5000);
      const results = await Promise.all([store.consumeTicket(h), store.consumeTicket(h), store.consumeTicket(h)]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(results.find(Boolean)).toEqual(claims);
      expect(await store.consumeTicket(h)).toBeNull();
    });

    it('Ticket TTL 만료', async () => {
      const h = randomUUID();
      await store.putTicket(h, claims, 100);
      await new Promise((r) => setTimeout(r, 250));
      expect(await store.consumeTicket(h)).toBeNull();
    });

    it('Writer: 첫 획득 세대 1, 같은 소유자는 세대 유지, 다른 소유자는 takeover일 때만 세대 증가', async () => {
      const s = sid();
      expect(await store.acquireWriter(s, 'a', 5000, false, 0)).toEqual({ ok: true, generation: 1, changed: true });
      expect(await store.acquireWriter(s, 'a', 5000, false, 0)).toEqual({ ok: true, generation: 1, changed: false });
      expect(await store.acquireWriter(s, 'b', 5000, false, 0)).toEqual({ ok: false, generation: 1 });
      expect(await store.acquireWriter(s, 'b', 5000, true, 0)).toEqual({ ok: true, generation: 2, changed: true });
      // Fencing: 이전 소유자의 연장은 실패
      expect(await store.renewWriter(s, 'a', 1, 5000)).toBe(false);
      expect(await store.renewWriter(s, 'b', 2, 5000)).toBe(true);
      expect(await store.renewWriter(s, 'b', 1, 5000)).toBe(false);
      expect(await store.currentGeneration(s)).toBe(2);
    });

    it('동시 takeover 경쟁에서도 세대는 겹치지 않는다', async () => {
      const s = sid();
      await store.acquireWriter(s, 'x', 5000, false, 0);
      const rs = await Promise.all(['p', 'q', 'r'].map((o) => store.acquireWriter(s, o, 5000, true, 0)));
      const gens = rs.filter((r) => r.ok).map((r) => r.generation);
      expect(new Set(gens).size).toBe(gens.length);
    });

    it('Lease 만료 후에는 takeover 없이 획득 가능(세대 증가), 해제는 소유자만', async () => {
      const s = sid();
      await store.acquireWriter(s, 'a', 100, false, 0);
      await new Promise((r) => setTimeout(r, 250));
      expect(await store.acquireWriter(s, 'b', 5000, false, 0)).toEqual({ ok: true, generation: 2, changed: true });
      await store.releaseWriter(s, 'a');
      expect(await store.acquireWriter(s, 'c', 5000, false, 0)).toMatchObject({ ok: false });
      await store.releaseWriter(s, 'b');
      expect(await store.acquireWriter(s, 'c', 5000, false, 0)).toEqual({ ok: true, generation: 3, changed: true });
    });

    it('저장소 키가 사라져도 DB 세대(floor) 아래로 내려가지 않는다', async () => {
      const s = sid();
      expect(await store.acquireWriter(s, 'a', 5000, false, 4)).toEqual({ ok: true, generation: 5, changed: true });
    });

    it('Snapshot 저장·조회·삭제', async () => {
      const s = sid();
      await store.saveSnapshot(s, '{"x":1}', 5000);
      expect(await store.getSnapshot(s)).toBe('{"x":1}');
      await store.deleteSession(s);
      expect(await store.getSnapshot(s)).toBeNull();
    });
  });
}

contract('MemoryLiveStore', () => new MemoryLiveStore());
/** 실제 Redis(Lua 원자 연산): REDIS_TEST_URL이 있을 때만(CI). 이 개발 PC에는 Redis가 없다 */
contract('RedisLiveStore (실제 Redis)', () => new RedisLiveStore(process.env.REDIS_TEST_URL!), Boolean(process.env.REDIS_TEST_URL));
