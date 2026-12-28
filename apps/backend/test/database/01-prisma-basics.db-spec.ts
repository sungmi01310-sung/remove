import type { AppConfigService } from '../../src/config/app-config.service.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { createTestClient, testDatabaseUrl } from './test-db.js';

const EXPECTED_TABLES = [
  'users', 'organizations', 'memberships', 'patients', 'therapists', 'care_assignments', 'consents', 'media_assets',
  'assessments', 'assessment_metrics', 'exercise_templates', 'rehab_plans', 'rehab_plan_items', 'rehab_schedules',
  'motion_sessions', 'motion_metrics', 'motion_repetitions', 'motion_series_artifacts', 'gait_results', 'consultations',
  'transcripts', 'transcript_segments', 'therapy_notes', 'knowledge_documents', 'knowledge_chunks', 'model_versions',
  'model_evaluations', 'ai_jobs', 'ai_executions', 'ai_reports', 'notifications', 'audit_logs',
];

describe('Prisma 기본 (실제 PostgreSQL)', () => {
  const prisma = createTestClient();
  afterAll(() => prisma.$disconnect());

  it('PostgreSQL 연결 및 기본 쿼리', async () => {
    const rows = await prisma.$queryRaw<Array<{ ok: number; v: string }>>`SELECT 1::int AS ok, current_setting('server_version') AS v`;
    expect(rows[0].ok).toBe(1);
    expect(Number(rows[0].v.split('.')[0])).toBeGreaterThanOrEqual(15);
  });

  it('마이그레이션이 실패 없이 적용되어 있다', async () => {
    const rows = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>>`
      SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at`;
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.finished_at !== null && r.rolled_back_at === null)).toBe(true);
  });

  it('32개 애플리케이션 테이블이 snake_case로 존재한다', async () => {
    const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    expect(rows.map((r) => r.tablename).sort()).toEqual([...EXPECTED_TABLES].sort());
  });

  it('수동 CHECK 제약·트리거·부분 유니크 인덱스가 적용되어 있다', async () => {
    const checks = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*)::bigint AS n FROM pg_constraint c JOIN pg_namespace ns ON ns.oid = c.connamespace
      WHERE ns.nspname = 'public' AND c.contype = 'c' AND c.conname LIKE '%\_chk' ESCAPE '\'`;
    expect(Number(checks[0].n)).toBeGreaterThanOrEqual(60);
    const triggers = await prisma.$queryRaw<Array<{ tgname: string }>>`
      SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname`;
    expect(triggers.map((t) => t.tgname)).toEqual(
      expect.arrayContaining(['ai_jobs_transition_guard', 'audit_logs_append_only', 'consents_guard', 'motion_sessions_transition_guard', 'therapy_notes_guard']),
    );
    const partial = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexdef LIKE '%WHERE%'`;
    expect(partial.length).toBeGreaterThanOrEqual(8);
  });

  it('PrismaService.ping / latestMigration 이 실제 DB에서 동작한다', async () => {
    const service = new PrismaService({ databaseUrl: testDatabaseUrl(), databasePoolMax: 2, healthCheckTimeoutMs: 2000 } as unknown as AppConfigService);
    try {
      await expect(service.ping(2000)).resolves.toMatchObject({ ok: true });
      await expect(service.latestMigration()).resolves.toMatch(/init_remove_schema/);
    } finally {
      await service.onModuleDestroy();
    }
  });
});
