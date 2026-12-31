/**
 * 공용(GLOBAL) 지식 문서 공개 권한 부여·회수 — 운영자가 서버에서 직접 실행한다(API·화면 없음).
 *
 *   yarn workspace @remove/backend ops:global-knowledge --membership <UUID> --grant --reason "..."
 *   yarn workspace @remove/backend ops:global-knowledge --membership <UUID> --revoke --reason "..."
 *   yarn workspace @remove/backend ops:global-knowledge --list
 *
 * 공용 문서는 모든 기관에서 검색되므로 기관 관리자가 스스로 줄 수 없게 했다. 변경은 감사 기록에 남는다.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { config as loadEnv } from 'dotenv';
import { PrismaClient } from '../src/generated/prisma/client.js';

loadEnv({ path: path.join(import.meta.dirname, '..', '.env'), quiet: true });

const { values: a } = parseArgs({
  options: { membership: { type: 'string' }, grant: { type: 'boolean' }, revoke: { type: 'boolean' }, reason: { type: 'string' }, list: { type: 'boolean' } },
});

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL이 없습니다.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 1 }) });
  try {
    if (a.list) {
      const rows = await prisma.knowledgePermission.findMany({ where: { canPublishGlobal: true }, select: { membershipId: true, updatedAt: true } });
      console.table(rows);
      return;
    }
    if (!a.membership || !a.reason?.trim() || Boolean(a.grant) === Boolean(a.revoke)) throw new Error('--membership, --reason, 그리고 --grant 또는 --revoke 중 하나가 필요합니다.');
    const canPublishGlobal = Boolean(a.grant);
    const m = await prisma.membership.findFirst({ where: { id: a.membership, role: 'THERAPIST', status: 'ACTIVE' }, select: { id: true, organizationId: true } });
    if (!m) throw new Error('활성 치료사 Membership이 아닙니다.');
    await prisma.$transaction([
      prisma.knowledgePermission.upsert({ where: { membershipId: m.id }, create: { membershipId: m.id, canPublishGlobal }, update: { canPublishGlobal } }),
      prisma.auditLog.create({
        data: { organizationId: m.organizationId, action: 'KNOWLEDGE_PERMISSION_CHANGED', resourceType: 'Membership', resourceId: m.id, metadata: { canPublishGlobal, via: 'ops-script', reason: a.reason.trim().slice(0, 500) } },
      }),
    ]);
    console.log(`공용 문서 공개 권한 ${canPublishGlobal ? '부여' : '회수'} 완료: ${m.id}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exitCode = 1;
});
