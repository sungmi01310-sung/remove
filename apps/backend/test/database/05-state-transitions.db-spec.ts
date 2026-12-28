import { createFactory, dbError } from './factory.js';
import { createTestClient } from './test-db.js';

describe('상태 전이·불변성 (DB 트리거)', () => {
  const prisma = createTestClient();
  const f = createFactory(prisma);
  afterAll(() => prisma.$disconnect());

  it('운동 세션: CREATED → IN_PROGRESS → COMPLETED, 완료 후 되돌리기 금지', async () => {
    const a = await f.tenant();
    const s = await f.motionSession(a.org.id, a.patient.id, a.template.id);
    await prisma.motionSession.update({ where: { id: s.id }, data: { status: 'IN_PROGRESS', startedAt: new Date('2027-01-01T00:00:00Z') } });
    await prisma.motionSession.update({ where: { id: s.id }, data: { status: 'COMPLETED', endedAt: new Date('2027-01-01T00:01:00Z') } });
    expect(await dbError(prisma.motionSession.update({ where: { id: s.id }, data: { status: 'IN_PROGRESS' } }))).toMatch(/REMOVE_INVALID_STATE_TRANSITION/);
  });

  it('운동 세션: CREATED에서 바로 COMPLETED 금지', async () => {
    const a = await f.tenant();
    const s = await f.motionSession(a.org.id, a.patient.id, a.template.id);
    expect(
      await dbError(prisma.motionSession.update({ where: { id: s.id }, data: { status: 'COMPLETED', startedAt: new Date(), endedAt: new Date() } })),
    ).toMatch(/REMOVE_INVALID_STATE_TRANSITION/);
  });

  it('AI 작업: QUEUED→RUNNING→SUCCEEDED, 성공 후 재실행 금지, FAILED→QUEUED 재시도 허용', async () => {
    const a = await f.tenant();
    const mk = async () =>
      prisma.aIJob.create({
        data: { organizationId: a.org.id, requestedByUserId: a.creator.id, jobType: 'POSTURE_ANALYSIS', assessmentId: (await f.assessment(a.org.id, a.patient.id)).id, idempotencyKey: `s-${f.tag()}` },
      });
    const job = await mk();
    await prisma.aIJob.update({ where: { id: job.id }, data: { status: 'RUNNING', startedAt: new Date() } });
    await prisma.aIJob.update({ where: { id: job.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), progress: 100 } });
    expect(await dbError(prisma.aIJob.update({ where: { id: job.id }, data: { status: 'RUNNING' } }))).toMatch(/REMOVE_INVALID_STATE_TRANSITION/);

    const failing = await mk();
    await prisma.aIJob.update({ where: { id: failing.id }, data: { status: 'RUNNING' } });
    await prisma.aIJob.update({ where: { id: failing.id }, data: { status: 'FAILED', errorCode: 'AI_TIMEOUT' } });
    await expect(prisma.aIJob.update({ where: { id: failing.id }, data: { status: 'QUEUED', attempts: 1 } })).resolves.toMatchObject({ status: 'QUEUED' });

    const cancel = await mk();
    await prisma.aIJob.update({ where: { id: cancel.id }, data: { status: 'RUNNING' } });
    expect(await dbError(prisma.aIJob.update({ where: { id: cancel.id }, data: { status: 'CANCELLED' } }))).toMatch(/REMOVE_INVALID_STATE_TRANSITION/);
  });

  it('치료 기록: 승인은 승인자·시각 필수, 승인 후 내용 수정·삭제 금지, 새 버전으로 대체', async () => {
    const a = await f.tenant();
    const reviewer = await f.user();
    const base = { organizationId: a.org.id, patientId: a.patient.id, therapistId: a.therapist.id };
    const draft = await prisma.therapyNote.create({ data: { ...base, subjective: { items: [] } } });
    expect(await dbError(prisma.therapyNote.update({ where: { id: draft.id }, data: { status: 'APPROVED' } }))).toMatch(/therapy_notes_approval_chk/);
    await prisma.therapyNote.update({ where: { id: draft.id }, data: { status: 'APPROVED', approvedByUserId: reviewer.id, approvedAt: new Date() } });
    expect(await dbError(prisma.therapyNote.update({ where: { id: draft.id }, data: { plan: { items: [{ text: '임의 수정' }] } } }))).toMatch(/REMOVE_APPROVED_NOTE_IMMUTABLE/);
    expect(await dbError(prisma.therapyNote.delete({ where: { id: draft.id } }))).toMatch(/REMOVE_APPROVED_NOTE_IMMUTABLE/);

    const v2 = await prisma.therapyNote.create({ data: { ...base, parentNoteId: draft.id, version: 2 } });
    await prisma.$transaction([
      prisma.therapyNote.update({ where: { id: v2.id }, data: { status: 'APPROVED', approvedByUserId: reviewer.id, approvedAt: new Date() } }),
      prisma.therapyNote.update({ where: { id: draft.id }, data: { status: 'SUPERSEDED' } }),
    ]);
    const old = await prisma.therapyNote.findUniqueOrThrow({ where: { id: draft.id } });
    expect(old.status).toBe('SUPERSEDED');
    expect(old.approvedByUserId).toBe(reviewer.id);
  });

  it('동의: 철회는 기록을 남기고, 철회된 동의를 다시 GRANTED로 되돌릴 수 없다(재동의는 새 행)', async () => {
    const a = await f.tenant();
    const c = await prisma.consent.create({ data: { organizationId: a.org.id, patientId: a.patient.id, consentType: 'CAMERA', policyVersion: 'v1' } });
    const revoked = await prisma.consent.update({ where: { id: c.id }, data: { status: 'REVOKED', revokedAt: new Date() } });
    expect(revoked.grantedAt.getTime()).toBe(c.grantedAt.getTime());
    expect(await dbError(prisma.consent.update({ where: { id: c.id }, data: { status: 'GRANTED', revokedAt: null } }))).toMatch(/REMOVE_CONSENT_ALREADY_REVOKED/);
    await expect(prisma.consent.create({ data: { organizationId: a.org.id, patientId: a.patient.id, consentType: 'CAMERA', policyVersion: 'v2' } })).resolves.toBeTruthy();
    expect(await dbError(prisma.consent.create({ data: { organizationId: a.org.id, patientId: a.patient.id, consentType: 'CAMERA', policyVersion: 'v3' } }))).toMatch(
      /P2002|consents_one_granted_per_type_key/,
    );
  });

  it('감사 로그: UPDATE·DELETE 금지, 보관 배치 설정 시에만 삭제 허용', async () => {
    const org = await f.organization();
    const log = await prisma.auditLog.create({ data: { organizationId: org.id, action: 'READ', resourceType: 'Patient', resourceId: 'x', metadata: { fields: 2 } } });
    expect(await dbError(prisma.auditLog.update({ where: { id: log.id }, data: { resourceType: 'Changed' } }))).toMatch(/REMOVE_AUDIT_LOG_APPEND_ONLY/);
    expect(await dbError(prisma.auditLog.delete({ where: { id: log.id } }))).toMatch(/REMOVE_AUDIT_LOG_APPEND_ONLY/);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('remove.audit_purge', 'on', true)`;
      await tx.auditLog.delete({ where: { id: log.id } });
    });
    await expect(prisma.auditLog.findUnique({ where: { id: log.id } })).resolves.toBeNull();
  });

  it('운동 세션 완료와 측정 결과는 하나의 트랜잭션으로 저장된다(실패 시 전체 롤백)', async () => {
    const a = await f.tenant();
    const s = await f.motionSession(a.org.id, a.patient.id, a.template.id);
    await prisma.motionSession.update({ where: { id: s.id }, data: { status: 'IN_PROGRESS', startedAt: new Date('2027-01-01T00:00:00Z') } });
    await expect(
      prisma.$transaction([
        prisma.motionSession.update({ where: { id: s.id }, data: { status: 'COMPLETED', endedAt: new Date('2027-01-01T00:01:00Z'), detectedRepetitions: 1 } }),
        prisma.motionRepetition.create({ data: { organizationId: a.org.id, motionSessionId: s.id, repetitionIndex: 0, startOffsetMs: 10, endOffsetMs: 5, qualityStatus: 'VALID' } }),
      ]),
    ).rejects.toBeTruthy();
    const after = await prisma.motionSession.findUniqueOrThrow({ where: { id: s.id } });
    expect(after.status).toBe('IN_PROGRESS');
    await expect(prisma.motionRepetition.count({ where: { motionSessionId: s.id } })).resolves.toBe(0);
  });
});
