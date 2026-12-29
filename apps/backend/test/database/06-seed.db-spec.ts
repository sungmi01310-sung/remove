import { assertSeedAllowed, seed } from '../../prisma/seed.js';
import { createTestClient, truncateAll } from './test-db.js';

describe('Seed (가상 데모 데이터)', () => {
  const prisma = createTestClient();
  afterAll(() => prisma.$disconnect());

  it('보호 장치: production·원격 호스트 거부', () => {
    expect(() => assertSeedAllowed({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/x' })).toThrow(/production/);
    expect(() => assertSeedAllowed({ DATABASE_URL: 'postgresql://u:p@db.example.com:5432/x' })).toThrow(/로컬이 아닌/);
    expect(() => assertSeedAllowed({ DATABASE_URL: 'postgresql://u:p@db.example.com:5432/x', SEED_ALLOW_REMOTE: 'true' })).not.toThrow();
  });

  it('최초 실행과 두 번째 실행이 모두 성공하고 데이터가 늘지 않는다', async () => {
    await truncateAll(prisma);
    delete process.env.SEED_DEMO_PASSWORD;
    const first = await seed(prisma);
    const second = await seed(prisma);
    expect(second).toEqual(first);
    expect(first.organizations).toBe(3); // 기관 A·B + 공개 가입 기관(demo-personal)
    expect(first.patients).toBeGreaterThanOrEqual(5);
    expect(first.therapists).toBeGreaterThanOrEqual(2);
  });

  it('가상 데이터임을 식별할 수 있고, 실제 AI 결과·평가는 만들지 않는다', async () => {
    const orgs = await prisma.organization.findMany();
    expect(orgs.every((o) => o.isDemo)).toBe(true);
    const users = await prisma.user.findMany();
    expect(users.every((u) => u.email.endsWith('.demo@example.test'))).toBe(true);
    expect(users.every((u) => u.passwordHash === null)).toBe(true); // SEED_DEMO_PASSWORD 미설정
    await expect(prisma.modelEvaluation.count()).resolves.toBe(0);
    await expect(prisma.aIExecution.count()).resolves.toBe(0);
    await expect(prisma.modelVersion.count()).resolves.toBe(0);
    const assessments = await prisma.assessment.findMany({ where: { status: 'COMPLETED' } });
    expect(assessments.every((a) => a.algorithmVersion === 'synthetic-seed' && (a.captureMetadata as { synthetic?: boolean }).synthetic === true)).toBe(true);
    const jobs = await prisma.aIJob.findMany();
    expect(jobs.every((j) => j.status === 'QUEUED')).toBe(true);
    const notes = await prisma.therapyNote.findMany();
    expect(notes.every((n) => n.status === 'DRAFT' && n.approvedAt === null)).toBe(true);
    const templates = await prisma.exerciseTemplate.findMany();
    expect(templates.every((t) => t.isDemo && (t.analysisConfig as { demoOnly?: boolean }).demoOnly === true)).toBe(true);
  });

  it('담당 배정은 모두 같은 기관의 환자·치료사로 구성된다', async () => {
    const rows = await prisma.careAssignment.findMany({ include: { patient: true, therapist: true } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.patient.organizationId === r.organizationId && r.therapist.organizationId === r.organizationId)).toBe(true);
  });
});
