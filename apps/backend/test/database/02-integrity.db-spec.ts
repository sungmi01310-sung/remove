import { createFactory, dbError } from './factory.js';
import { createTestClient } from './test-db.js';

describe('데이터 무결성 (Unique·FK·멱등)', () => {
  const prisma = createTestClient();
  const f = createFactory(prisma);
  afterAll(() => prisma.$disconnect());

  it('동일 이메일 중복 생성 방지', async () => {
    const email = `dup-${f.tag()}@example.test`;
    await f.user(email);
    expect(await dbError(f.user(email))).toMatch(/P2002|users_email_key/);
  });

  it('이메일은 정규화된 소문자만 저장된다(CHECK)', async () => {
    expect(await dbError(f.user(`Upper-${f.tag()}@Example.test`))).toMatch(/users_email_normalized_chk/);
  });

  it('동일 기관·사용자 Membership 중복 방지', async () => {
    const org = await f.organization();
    const u = await f.user();
    await prisma.membership.create({ data: { organizationId: org.id, userId: u.id, role: 'PATIENT' } });
    expect(await dbError(prisma.membership.create({ data: { organizationId: org.id, userId: u.id, role: 'THERAPIST' } }))).toMatch(
      /P2002|memberships_organization_id_user_id_key/,
    );
  });

  it('한 사용자가 여러 기관에 참여할 수 있다', async () => {
    const [a, b] = [await f.organization(), await f.organization()];
    const u = await f.user();
    await prisma.membership.create({ data: { organizationId: a.id, userId: u.id, role: 'PATIENT' } });
    await expect(prisma.membership.create({ data: { organizationId: b.id, userId: u.id, role: 'THERAPIST' } })).resolves.toBeTruthy();
  });

  it('동일 기관 내 환자 코드 중복 방지(다른 기관은 허용)', async () => {
    const [a, b] = [await f.organization(), await f.organization()];
    const code = `DUP-${f.tag()}`;
    const m1 = await f.membership(a.id, 'PATIENT');
    await prisma.patient.create({ data: { organizationId: a.id, membershipId: m1.id, patientCode: code, displayName: 'x' } });
    const m2 = await f.membership(a.id, 'PATIENT');
    expect(await dbError(prisma.patient.create({ data: { organizationId: a.id, membershipId: m2.id, patientCode: code, displayName: 'y' } }))).toMatch(
      /P2002|patients_organization_id_patient_code_key/,
    );
    const m3 = await f.membership(b.id, 'PATIENT');
    await expect(prisma.patient.create({ data: { organizationId: b.id, membershipId: m3.id, patientCode: code, displayName: 'z' } })).resolves.toBeTruthy();
  });

  it('존재하지 않는 FK 연결 방지', async () => {
    const { org } = await f.tenant();
    expect(await dbError(f.assessment(org.id, '0de30000-0000-7000-8fff-000000000000'))).toMatch(/P2003|foreign key|fkey/i);
  });

  it('동일 운동 세션 중복 저장 방지(idempotencyKey)', async () => {
    const { org, patient, template } = await f.tenant();
    const data = { organizationId: org.id, patientId: patient.id, exerciseTemplateId: template.id, analysisConfigSnapshot: { schemaVersion: '1' }, idempotencyKey: `same-${f.tag()}` };
    await prisma.motionSession.create({ data });
    expect(await dbError(prisma.motionSession.create({ data }))).toMatch(/P2002|motion_sessions_organization_id_idempotency_key_key/);
  });

  it('중복 반복 인덱스 저장 방지', async () => {
    const { org, patient, template } = await f.tenant();
    const s = await f.motionSession(org.id, patient.id, template.id);
    const rep = { organizationId: org.id, motionSessionId: s.id, repetitionIndex: 0, startOffsetMs: 0, endOffsetMs: 100, qualityStatus: 'VALID' as const };
    await prisma.motionRepetition.create({ data: rep });
    expect(await dbError(prisma.motionRepetition.create({ data: rep }))).toMatch(/P2002|motion_repetitions_motion_session_id_repetition_index_key/);
  });

  it('중복 AI 작업 방지: 같은 idempotencyKey / 같은 대상에 진행 중 작업 1개', async () => {
    const { org, patient, creator } = await f.tenant();
    const a = await f.assessment(org.id, patient.id);
    const base = { organizationId: org.id, requestedByUserId: creator.id, patientId: patient.id, jobType: 'POSTURE_ANALYSIS' as const, assessmentId: a.id };
    const key = `job-${f.tag()}`;
    await prisma.aIJob.create({ data: { ...base, idempotencyKey: key } });
    expect(await dbError(prisma.aIJob.create({ data: { ...base, idempotencyKey: key } }))).toMatch(/P2002|ai_jobs_organization_id_idempotency_key_key/);
    expect(await dbError(prisma.aIJob.create({ data: { ...base, idempotencyKey: `${key}-2` } }))).toMatch(/P2002|ai_jobs_one_active_per_assessment_key/);
  });

  it('AI 작업 대상 FK는 작업 유형과 일치하고 정확히 하나여야 한다', async () => {
    const { org, patient, creator } = await f.tenant();
    const a = await f.assessment(org.id, patient.id);
    const base = { organizationId: org.id, requestedByUserId: creator.id, idempotencyKey: `job-${f.tag()}` };
    expect(await dbError(prisma.aIJob.create({ data: { ...base, jobType: 'TRANSCRIPTION', assessmentId: a.id } }))).toMatch(/ai_jobs_target_matches_type_chk/);
    expect(await dbError(prisma.aIJob.create({ data: { ...base, jobType: 'POSTURE_ANALYSIS' } }))).toMatch(/ai_jobs_single_target_chk/);
  });

  it('활성 담당 배정 중복 방지(종료 후 재배정은 허용)', async () => {
    const { org, patient, therapist } = await f.tenant();
    const data = { organizationId: org.id, patientId: patient.id, therapistId: therapist.id };
    const first = await prisma.careAssignment.create({ data });
    expect(await dbError(prisma.careAssignment.create({ data }))).toMatch(/P2002|care_assignments_active_pair_key/);
    await prisma.careAssignment.update({ where: { id: first.id }, data: { status: 'ENDED', endedAt: new Date() } });
    await expect(prisma.careAssignment.create({ data })).resolves.toBeTruthy();
  });

  it('환자당 ACTIVE 재활 계획은 하나', async () => {
    const { org, patient, therapist } = await f.tenant();
    const data = { organizationId: org.id, patientId: patient.id, therapistId: therapist.id, title: 'plan', status: 'ACTIVE' as const, startDate: new Date('2027-01-01'), endDate: new Date('2027-01-31'), activatedAt: new Date() };
    await prisma.rehabPlan.create({ data });
    expect(await dbError(prisma.rehabPlan.create({ data }))).toMatch(/P2002|rehab_plans_one_active_per_patient_key/);
  });
});
