import { createFactory, dbError } from './factory.js';
import { createTestClient } from './test-db.js';

/**
 * 기관별 데이터 격리: (organization_id, *_id) 복합 FK가 교차 기관 연결을 DB 수준에서 차단하는지 검증.
 * (API 수준 인가는 STEP 05에서 구현 — 이 테스트는 DB 제약만 검증한다)
 */
describe('기관 간 데이터 격리 (DB 제약)', () => {
  const prisma = createTestClient();
  const f = createFactory(prisma);
  afterAll(() => prisma.$disconnect());

  it('기관 A 환자 ↔ 기관 B 치료사 담당 배정 차단', async () => {
    const a = await f.tenant();
    const b = await f.tenant();
    expect(await dbError(prisma.careAssignment.create({ data: { organizationId: a.org.id, patientId: a.patient.id, therapistId: b.therapist.id } }))).toMatch(
      /care_assignments_organization_id_therapist_id_fkey/,
    );
    expect(await dbError(prisma.careAssignment.create({ data: { organizationId: b.org.id, patientId: a.patient.id, therapistId: b.therapist.id } }))).toMatch(
      /care_assignments_organization_id_patient_id_fkey/,
    );
  });

  it('기관 A 환자를 기관 B 재활 계획에 연결 차단', async () => {
    const a = await f.tenant();
    const b = await f.tenant();
    expect(await dbError(prisma.rehabPlan.create({ data: { organizationId: b.org.id, patientId: a.patient.id, therapistId: b.therapist.id, title: 'x' } }))).toMatch(
      /rehab_plans_organization_id_patient_id_fkey/,
    );
  });

  it('기관 B 계획에 기관 A 운동 템플릿 항목 연결 차단', async () => {
    const a = await f.tenant();
    const b = await f.tenant();
    const plan = await prisma.rehabPlan.create({ data: { organizationId: b.org.id, patientId: b.patient.id, therapistId: b.therapist.id, title: 'x' } });
    expect(
      await dbError(prisma.rehabPlanItem.create({ data: { organizationId: b.org.id, rehabPlanId: plan.id, exerciseTemplateId: a.template.id, analysisConfigSnapshot: {}, targetType: 'MANUAL', scheduleDays: [1] } })),
    ).toMatch(/rehab_plan_items_organization_id_exercise_template_id_fkey/);
  });

  it('기관 A Assessment에 기관 B 측정값 연결 차단', async () => {
    const a = await f.tenant();
    const b = await f.tenant();
    const assessment = await f.assessment(a.org.id, a.patient.id);
    expect(
      await dbError(
        prisma.assessmentMetric.create({
          data: { organizationId: b.org.id, assessmentId: assessment.id, metricCode: 'SHOULDER_TILT', value: 1, unit: 'DEG', status: 'VALID', measurementMethod: 'TEST' },
        }),
      ),
    ).toMatch(/assessment_metrics_organization_id_assessment_id_fkey/);
  });

  it('Patient는 PATIENT 역할 Membership에만 연결된다(역할 불일치 차단)', async () => {
    const org = await f.organization();
    const therapistMembership = await f.membership(org.id, 'THERAPIST');
    expect(await dbError(prisma.patient.create({ data: { organizationId: org.id, membershipId: therapistMembership.id, patientCode: `X-${f.tag()}`, displayName: 'x' } }))).toMatch(
      /patients_membership_id_organization_id_membership_role_fkey/,
    );
  });

  it('다른 기관 Membership으로 Therapist 프로필 생성 차단', async () => {
    const [a, b] = [await f.organization(), await f.organization()];
    const m = await f.membership(a.id, 'THERAPIST');
    expect(await dbError(prisma.therapist.create({ data: { organizationId: b.id, membershipId: m.id, therapistCode: `T-${f.tag()}`, displayName: 'x' } }))).toMatch(
      /therapists_membership_id_organization_id_membership_role_fkey|therapists_organization_id_fkey/,
    );
  });

  it('보행 결과는 GAIT 측정에만 연결된다', async () => {
    const a = await f.tenant();
    const posture = await f.assessment(a.org.id, a.patient.id, 'POSTURE');
    expect(await dbError(prisma.gaitResult.create({ data: { organizationId: a.org.id, assessmentId: posture.id } }))).toMatch(
      /gait_results_assessment_id_organization_id_assessment_type_fkey/,
    );
    const gait = await f.assessment(a.org.id, a.patient.id, 'GAIT');
    await expect(prisma.gaitResult.create({ data: { organizationId: a.org.id, assessmentId: gait.id } })).resolves.toBeTruthy();
  });

  it('상담에 다른 환자의 동의 또는 녹음이 아닌 동의 연결 차단, 녹음은 동의 필수', async () => {
    const a = await f.tenant();
    const otherPatient = await f.patient(a.org.id);
    const otherConsent = await prisma.consent.create({ data: { organizationId: a.org.id, patientId: otherPatient.id, consentType: 'AUDIO_RECORDING', policyVersion: 'test' } });
    const cameraConsent = await prisma.consent.create({ data: { organizationId: a.org.id, patientId: a.patient.id, consentType: 'CAMERA', policyVersion: 'test' } });
    const base = { organizationId: a.org.id, patientId: a.patient.id, therapistId: a.therapist.id };
    expect(await dbError(prisma.consultation.create({ data: { ...base, consentId: otherConsent.id } }))).toMatch(/consultations_consent_id_organization_id_patient_id_consen_fkey/);
    expect(await dbError(prisma.consultation.create({ data: { ...base, consentId: cameraConsent.id } }))).toMatch(/consultations_consent_id_organization_id_patient_id_consen_fkey/);
    const media = await prisma.mediaAsset.create({
      data: { organizationId: a.org.id, ownerUserId: a.creator.id, patientId: a.patient.id, mediaType: 'AUDIO', bucket: 'audio', storageKey: `test/${f.tag()}.webm`, mimeType: 'audio/webm', sizeBytes: 10n },
    });
    expect(await dbError(prisma.consultation.create({ data: { ...base, mediaAssetId: media.id } }))).toMatch(/consultations_recording_requires_consent_chk/);
  });

  it('organizationId 조건으로 조회하면 다른 기관 데이터가 나오지 않는다', async () => {
    const a = await f.tenant();
    const b = await f.tenant();
    await f.assessment(a.org.id, a.patient.id);
    await f.assessment(b.org.id, b.patient.id);
    const rows = await prisma.assessment.findMany({ where: { organizationId: a.org.id } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.organizationId === a.org.id)).toBe(true);
  });
});
