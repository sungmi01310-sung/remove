/**
 * STEP 17 데모 기록: 담당 치료사가 있는 가상 환자 01에 측정·상담·운동 기록을 추가한다(있는 데이터는 바꾸지 않는다).
 * 내용은 모두 지어낸 것이다. 이미 추가했으면 아무것도 하지 않는다.
 *
 *   yarn workspace @remove/backend db:seed:copilot            기록과 동의
 *   yarn workspace @remove/backend db:seed:copilot --no-consent   기록만(동의가 없는 화면 확인용)
 */
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { assertSeedAllowed } from './seed.js';
import { syntheticRecords } from './synthetic-records.js';

async function main() {
  const url = assertSeedAllowed();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    const patient = await prisma.patient.findFirstOrThrow({ where: { membership: { user: { email: 'patient01.demo@example.test' } } }, select: { id: true, organizationId: true } });
    const a = await prisma.careAssignment.findFirstOrThrow({
      where: { patientId: patient.id, status: 'ACTIVE', therapist: { membership: { user: { email: 'therapist.demo@example.test' } } } },
      select: { therapist: { select: { id: true, membershipId: true, membership: { select: { userId: true } } } } },
    });
    const done = await prisma.motionSession.count({ where: { patientId: patient.id, idempotencyKey: { startsWith: 'synthetic-' } } });
    if (!done) {
      const s = syntheticRecords(prisma, { organizationId: patient.organizationId, patientId: patient.id, therapist: { therapistId: a.therapist.id, membershipId: a.therapist.membershipId, userId: a.therapist.membership.userId } });
      await s.standard({ consent: !process.argv.includes('--no-consent') });
    }
    console.log(JSON.stringify({ seedCopilot: done ? 'already-present' : 'ok', database: url.pathname.slice(1) }));
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch((error: unknown) => {
    console.error(`[seed-copilot] failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
