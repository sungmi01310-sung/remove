import { createFactory, dbError } from './factory.js';
import { createTestClient } from './test-db.js';

describe('측정 데이터 제약', () => {
  const prisma = createTestClient();
  const f = createFactory(prisma);
  afterAll(() => prisma.$disconnect());

  async function metric(over: Record<string, unknown>) {
    const a = await f.tenant();
    const assessment = await f.assessment(a.org.id, a.patient.id);
    return prisma.assessmentMetric.create({
      data: {
        organizationId: a.org.id,
        assessmentId: assessment.id,
        metricCode: 'SHOULDER_TILT',
        unit: 'DEG',
        measurementMethod: 'TEST',
        value: 1,
        status: 'VALID',
        ...over,
      } as never,
    });
  }

  it('confidence 범위(0~1) 초과 거부', async () => {
    expect(await dbError(metric({ confidence: 1.5 }))).toMatch(/assessment_metrics_confidence_chk/);
  });

  it('측정 실패(UNAVAILABLE)는 값 없이 저장되고, 0을 넣으면 거부된다', async () => {
    await expect(metric({ status: 'UNAVAILABLE', value: null })).resolves.toMatchObject({ value: null });
    expect(await dbError(metric({ status: 'UNAVAILABLE', value: 0 }))).toMatch(/assessment_metrics_status_value_chk/);
  });

  it('값이 없는 LOW_CONFIDENCE는 허용, 값 없는 VALID는 거부', async () => {
    await expect(metric({ status: 'LOW_CONFIDENCE', value: null, confidence: 0.3 })).resolves.toBeTruthy();
    expect(await dbError(metric({ status: 'VALID', value: null }))).toMatch(/assessment_metrics_status_value_chk/);
  });

  it('NaN / Infinity 측정값 거부', async () => {
    expect(await dbError(metric({ value: Number.NaN }))).toMatch(/assessment_metrics_value_finite_chk|NaN/i);
    expect(await dbError(metric({ value: Number.POSITIVE_INFINITY }))).toMatch(/assessment_metrics_value_finite_chk|Infinity/i);
  });

  it('AI 작업 progress 0~100 범위', async () => {
    const a = await f.tenant();
    const assessment = await f.assessment(a.org.id, a.patient.id);
    expect(
      await dbError(
        prisma.aIJob.create({
          data: { organizationId: a.org.id, requestedByUserId: a.creator.id, jobType: 'POSTURE_ANALYSIS', assessmentId: assessment.id, idempotencyKey: `p-${f.tag()}`, progress: 101 },
        }),
      ),
    ).toMatch(/ai_jobs_progress_chk/);
  });

  it('음수 반복 횟수 거부', async () => {
    const a = await f.tenant();
    expect(
      await dbError(
        prisma.motionSession.create({
          data: { organizationId: a.org.id, patientId: a.patient.id, exerciseTemplateId: a.template.id, analysisConfigSnapshot: {}, idempotencyKey: `n-${f.tag()}`, detectedRepetitions: -1 },
        }),
      ),
    ).toMatch(/motion_sessions_reps_chk/);
  });

  it('종료 시각이 시작 시각보다 이전이면 거부(세션·반복)', async () => {
    const a = await f.tenant();
    expect(
      await dbError(
        prisma.motionSession.create({
          data: {
            organizationId: a.org.id, patientId: a.patient.id, exerciseTemplateId: a.template.id, analysisConfigSnapshot: {}, idempotencyKey: `t-${f.tag()}`,
            startedAt: new Date('2027-01-01T10:00:00Z'), endedAt: new Date('2027-01-01T09:00:00Z'),
          },
        }),
      ),
    ).toMatch(/motion_sessions_period_chk/);
    const s = await f.motionSession(a.org.id, a.patient.id, a.template.id);
    expect(
      await dbError(prisma.motionRepetition.create({ data: { organizationId: a.org.id, motionSessionId: s.id, repetitionIndex: 0, startOffsetMs: 500, endOffsetMs: 100, qualityStatus: 'VALID' } })),
    ).toMatch(/motion_repetitions_offsets_chk/);
  });

  it('유효 프레임 수는 전체 프레임 수를 넘을 수 없다', async () => {
    const a = await f.tenant();
    expect(
      await dbError(
        prisma.motionSession.create({
          data: { organizationId: a.org.id, patientId: a.patient.id, exerciseTemplateId: a.template.id, analysisConfigSnapshot: {}, idempotencyKey: `fr-${f.tag()}`, validFrameCount: 10, totalFrameCount: 5 },
        }),
      ),
    ).toMatch(/motion_sessions_frames_chk/);
  });

  it('파일 크기 음수 거부', async () => {
    const a = await f.tenant();
    expect(
      await dbError(
        prisma.mediaAsset.create({ data: { organizationId: a.org.id, ownerUserId: a.creator.id, mediaType: 'DOCUMENT', bucket: 'b', storageKey: `k/${f.tag()}`, mimeType: 'application/pdf', sizeBytes: -1n } }),
      ),
    ).toMatch(/media_assets_size_chk/);
  });

  it('재활 계획 종료일은 시작일 이후, ACTIVE는 시작일 필수', async () => {
    const a = await f.tenant();
    const base = { organizationId: a.org.id, patientId: a.patient.id, therapistId: a.therapist.id, title: 'x' };
    expect(await dbError(prisma.rehabPlan.create({ data: { ...base, startDate: new Date('2027-02-01'), endDate: new Date('2027-01-01') } }))).toMatch(/rehab_plans_date_range_chk/);
    expect(await dbError(prisma.rehabPlan.create({ data: { ...base, status: 'ACTIVE' } }))).toMatch(/rehab_plans_active_dates_chk/);
  });

  it('랜드마크 인덱스 범위(0~32) 밖 템플릿 거부', async () => {
    const a = await f.tenant();
    const head = await prisma.exercise.create({ data: { organizationId: a.org.id, code: 'BAD_LM', title: 'x', category: 'OTHER', bodyRegion: 'FULL_BODY' } });
    expect(
      await dbError(
        prisma.exerciseTemplate.create({
          data: { organizationId: a.org.id, exerciseId: head.id, createdByUserId: a.creator.id, exerciseCode: 'BAD_LM', name: 'x', category: 'OTHER', analysisType: 'REPETITION_COUNT', requiredLandmarks: [40], analysisConfig: {} },
        }),
      ),
    ).toMatch(/exercise_templates_landmarks_chk/);
  });
});
