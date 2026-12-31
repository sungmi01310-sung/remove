import type { AppConfigService } from '../../src/config/app-config.service.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { createTestClient, testDatabaseUrl } from './test-db.js';

const EXPECTED_TABLES = [
  'users', 'organizations', 'memberships', 'patients', 'therapists', 'care_assignments', 'consents', 'media_assets',
  'assessments', 'assessment_metrics', 'exercise_templates', 'rehab_plans', 'rehab_plan_items', 'rehab_schedules',
  'motion_sessions', 'motion_metrics', 'motion_repetitions', 'motion_series_artifacts', 'gait_results', 'consultations',
  'transcripts', 'transcript_segments', 'therapy_notes', 'knowledge_documents', 'knowledge_chunks', 'model_versions',
  'model_evaluations', 'ai_jobs', 'ai_executions', 'ai_reports', 'notifications', 'audit_logs',
  // STEP 05 인증
  'auth_sessions', 'refresh_credentials', 'therapist_invitations',
  // STEP 06 환자 관리·재활
  'exercises', 'rehab_plan_versions', 'exercise_schedules', 'exercise_sessions', 'exercise_performances', 'patient_check_ins',
  'therapist_feedback', 'clinical_assessments', 'rehab_goals', 'rehab_plan_templates', 'rehab_plan_template_items',
  // STEP 07 비동기 AI 파이프라인
  'analysis_results', 'pipeline_check_results', 'outbox_events',
  // STEP 08 서버 Pose 진단 결과(좌표 기록은 기존 motion_sessions·motion_series_artifacts 재사용)
  'server_pose_results',
  // STEP 09 자세 측정 결과 검토·공개 이력
  'analysis_result_reviews', 'analysis_result_publications',
  // STEP 10 운동 동작 분석 정의·기준 동작(불변 버전)
  'exercise_analysis_definitions', 'exercise_reference_motions',
  // STEP 11 AI 운동 인식 결과 확인(치료사 확인·정정, 불변)
  'exercise_classification_confirmations',
  // STEP 13 실시간 분석 세션·중요 이벤트(프레임 단위 데이터 없음)
  'live_analysis_sessions', 'live_session_events',
  // STEP 14 상담 녹음·전사 Revision(기존 consultations·transcripts·transcript_segments 재사용)
  'consultation_recordings', 'transcript_revisions',
  // STEP 15 치료 일지 Revision·근거·검토 이력(불변)
  'therapy_note_revisions', 'therapy_note_evidence', 'therapy_note_reviews',
  // STEP 16 지식 문서 버전·벡터·질문·인용(knowledge_documents·knowledge_chunks는 기존 테이블 확장)
  'knowledge_document_versions', 'knowledge_embeddings', 'knowledge_embedding_indexes', 'knowledge_corpus_states', 'knowledge_permissions',
  'knowledge_publication_history', 'knowledge_questions', 'knowledge_citations', 'knowledge_retrieval_logs',
  // STEP 17 Copilot 대화·실행·근거·초안·검토(LangGraph Checkpoint는 별도 스키마 agent_checkpoint)
  'agent_threads', 'agent_runs', 'agent_tool_executions', 'agent_evidence_references', 'agent_drafts', 'agent_reviews', 'agent_trace_spans', 'agent_run_artifacts',
  // STEP 19 리포트·버전·근거·검토·PDF·공개 이력(STEP 18은 테이블을 추가하지 않았다)
  'reports', 'report_versions', 'report_evidence_references', 'report_reviews', 'report_artifacts', 'report_publication_history',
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

  it('85개 애플리케이션 테이블이 snake_case로 존재한다 (STEP 05 인증 3개 + STEP 06 재활 11개 + STEP 07 파이프라인 3개 + STEP 08 1개 + STEP 09 2개 + STEP 10 2개 + STEP 11 1개 + STEP 13 2개 + STEP 14 2개 + STEP 15 3개 + STEP 16 9개 + STEP 17 8개 + STEP 19 6개 포함)', async () => {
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
      await expect(service.latestMigration()).resolves.toMatch(/step19_/);
    } finally {
      await service.onModuleDestroy();
    }
  });
});
