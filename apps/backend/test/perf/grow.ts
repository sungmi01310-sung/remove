import type { PrismaClient } from '../../src/generated/prisma/client.js';

/** 환자를 patients명까지 늘린다(합성). 앞의 19명은 therapistId가 담당(기존 환자 1명과 합쳐 20명) */
export async function addPatients(prisma: PrismaClient, x: { organizationId: string; therapistId: string; patients: number }) {
  await prisma.$executeRaw`WITH u AS (INSERT INTO users (id, email, display_name, password_hash, status, updated_at) SELECT gen_random_uuid(), 'perf-' || g || '@example.test', '환자 ' || g, 'x', 'ACTIVE', now() FROM generate_series(1, ${x.patients - 1}) g RETURNING id, email),
    m AS (INSERT INTO memberships (id, organization_id, user_id, role, status, updated_at) SELECT gen_random_uuid(), ${x.organizationId}::uuid, id, 'PATIENT', 'ACTIVE', now() FROM u RETURNING id)
    INSERT INTO patients (id, organization_id, membership_id, patient_code, display_name, updated_at) SELECT gen_random_uuid(), ${x.organizationId}::uuid, id, 'PF-' || row_number() OVER (), '환자', now() FROM m`;
  await prisma.$executeRaw`INSERT INTO care_assignments (id, organization_id, therapist_id, patient_id, status, updated_at) SELECT gen_random_uuid(), ${x.organizationId}::uuid, ${x.therapistId}::uuid, id, 'ACTIVE', now() FROM patients WHERE patient_code LIKE 'PF-%' ORDER BY patient_code LIMIT 19`;
}

/** 견본 결과 세 개를 복사해 목표 건수까지 채운다(세션·작업·실행·결과·검토) */
export async function growResults(prisma: PrismaClient, x: { organizationId: string; membershipId: string; patientId: string; patients: number; sample: string[] }, target: number) {
  const have = await prisma.analysisResult.count();
  for (let from = have; from < target; from += 10_000) {
    const n = Math.min(10_000, target - from);
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`CREATE TEMP TABLE plan ON COMMIT DROP AS
          SELECT gen_random_uuid() AS session_id, gen_random_uuid() AS job_id, gen_random_uuid() AS execution_id, gen_random_uuid() AS result_id, src.id AS src_id, src.motion_session_id AS src_session, src.ai_job_id AS src_job, src.execution_id AS src_execution, pt.id AS patient_id,
            now() - ((g * 7919) % 31536000) * interval '1 second' - interval '1 day' AS at, g
          FROM generate_series(${from}::int, ${from + n - 1}::int) g
          JOIN (SELECT *, row_number() OVER (ORDER BY id) - 1 AS k FROM analysis_results WHERE id = ANY(${x.sample}::uuid[])) src ON src.k = g % 3
          JOIN (SELECT id, row_number() OVER (ORDER BY (id = ${x.patientId}::uuid) DESC, id) - 1 AS k FROM patients WHERE organization_id = ${x.organizationId}::uuid AND (patient_code LIKE 'PF-%' OR id = ${x.patientId}::uuid)) pt ON pt.k = (g / 3) % ${x.patients}`;
        const copy = async (table: string, alias: string, over: string, join: string) => {
          const cols = (await tx.$queryRawUnsafe<{ c: string }[]>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' AND is_generated = 'NEVER' ORDER BY ordinal_position`)).map((x) => x.c);
          const set = new Map(over.split(';').map((x) => x.split('=').map((y) => y.trim()) as [string, string]));
          await tx.$executeRawUnsafe(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(',')}) SELECT ${cols.map((c) => set.get(c) ?? `${alias}."${c}"`).join(',')} FROM plan p JOIN ${table} ${alias} ON ${alias}.id = p.${join}`);
        };
        await copy('motion_sessions', 's', "id=p.session_id;patient_id=p.patient_id;started_at=p.at;ended_at=p.at + interval '20 seconds';created_at=p.at;idempotency_key='pf-' || p.g", 'src_session');
        await copy('ai_jobs', 's', "id=p.job_id;patient_id=p.patient_id;motion_session_id=p.session_id;created_at=p.at;started_at=p.at;finished_at=p.at + interval '2 minutes';idempotency_key='pf-' || p.g", 'src_job');
        await copy('ai_executions', 's', "id=p.execution_id;ai_job_id=p.job_id;created_at=p.at;started_at=p.at;finished_at=p.at + interval '2 minutes'", 'src_execution');
        await copy('analysis_results', 's', "id=p.result_id;patient_id=p.patient_id;motion_session_id=p.session_id;ai_job_id=p.job_id;execution_id=p.execution_id;created_at=p.at + interval '2 minutes';time_series_object_key=CASE WHEN s.time_series_object_key IS NULL THEN NULL ELSE 'pf/' || p.g END", 'src_id');
        await tx.$executeRaw`INSERT INTO analysis_result_reviews (id, organization_id, analysis_result_id, reviewer_membership_id, decision, created_at) SELECT gen_random_uuid(), ${x.organizationId}::uuid, result_id, ${x.membershipId}::uuid, (CASE WHEN g % 20 = 0 THEN 'REJECTED' ELSE 'REVIEWED' END)::"analysis_review_status", at + interval '1 hour' FROM plan WHERE g % 10 <> 0`;
      },
      { timeout: 300_000, maxWait: 60_000 },
    );
  }
  await prisma.$executeRawUnsafe('ANALYZE');
}
