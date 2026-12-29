import { randomUUID } from 'node:crypto';
import { AnalysisContextFactory } from '../../src/analysis/analysis-context.factory.js';
import type { AuthContext } from '../../src/auth/interfaces/auth-context.interface.js';
import { as, createApp, createPlan, FIXED_NOW, setTestEnv, todaySchedule, world, type TestApp } from './helpers.js';

setTestEnv({ APP_FIXED_NOW: FIXED_NOW });

describe('동의 관리 · AI 분석 연동 계약(AnalysisContext)', () => {
  let t: TestApp;
  let W: Awaited<ReturnType<typeof world>>;

  beforeAll(async () => {
    t = await createApp();
    W = await world(t);
  });
  afterAll(() => t.close());

  const ctxOf = async (membershipId: string): Promise<AuthContext> => {
    const m = await t.prisma.membership.findUniqueOrThrow({ where: { id: membershipId }, include: { user: true, organization: true, patient: true, therapist: true } });
    return {
      userId: m.userId,
      sessionId: randomUUID(),
      membershipId: m.id,
      organizationId: m.organizationId,
      organizationName: m.organization.name,
      role: m.role,
      patientId: m.patient?.id ?? null,
      therapistId: m.therapist?.id ?? null,
      email: m.user.email,
      name: m.user.displayName,
    };
  };

  it('동의·철회 이력: 철회 후 상태 REVOKED, 재동의는 새 행, 감사 로그 CONSENT_CHANGED', async () => {
    const p = await as(t, W.A.p1.email);
    expect((await p.get('/patients/me/consents')).body.data.find((c: { consentType: string }) => c.consentType === 'CAMERA').status).toBe('NONE');
    await p.post('/patients/me/consents', { consentType: 'CAMERA', policyVersion: 'demo-2026-12' });
    await p.post('/patients/me/consents', { consentType: 'AI_PROCESSING', policyVersion: 'demo-2026-12' });
    expect((await p.post('/patients/me/consents', { consentType: 'CAMERA', policyVersion: 'demo-2026-12' })).status).toBe(201);
    expect(await t.prisma.consent.count({ where: { patientId: W.A.p1.patientId!, consentType: 'CAMERA' } })).toBe(1);
    const revoked = await p.post('/patients/me/consents/CAMERA/revoke', {});
    expect(revoked.body.data.find((c: { consentType: string }) => c.consentType === 'CAMERA').status).toBe('REVOKED');
    await p.post('/patients/me/consents', { consentType: 'CAMERA', policyVersion: 'demo-2026-12' });
    expect(await t.prisma.consent.count({ where: { patientId: W.A.p1.patientId!, consentType: 'CAMERA' } })).toBe(2);
    expect(await t.prisma.auditLog.count({ where: { action: 'CONSENT_CHANGED', actorUserId: W.A.p1.user.id } })).toBe(4);
    expect((await p.post('/patients/me/consents/UNKNOWN/revoke', {})).status).toBe(400);
  });

  it('AnalysisContext: 서버 관계로 계획·버전·운동 버전을 결정, 계정 정보 미포함', async () => {
    const therapist = await as(t, W.A.t1.email);
    const plan = await createPlan(therapist, W.A.p1.patientId!, [W.A.ex1.versionId], { activate: true });
    const p = await as(t, W.A.p1.email);
    const session = (await p.post('/exercise-sessions/start', { exerciseScheduleId: (await todaySchedule(p)).schedules[0]!.id, clientRequestId: randomUUID() })).body.data;
    const factory = t.app.get(AnalysisContextFactory);
    const ctx = await factory.create(await ctxOf(W.A.p1.membershipId), { analysisType: 'EXERCISE_MOTION', exerciseSessionId: session.id, rehabPlanItemId: plan.exercises[0]!.id }, 'req-test-1');
    expect(ctx).toEqual({
      organizationId: W.A.org.id,
      patientId: W.A.p1.patientId,
      rehabPlanId: plan.id,
      rehabPlanVersionId: session.rehabPlanVersionId,
      exerciseSessionId: session.id,
      exerciseVersionId: W.A.ex1.versionId,
      analysisType: 'EXERCISE_MOTION',
      requestedByMembershipId: W.A.p1.membershipId,
      requestId: 'req-test-1',
    });
    expect(JSON.stringify(ctx)).not.toMatch(/email|password|token/i);
  });

  it('동의 철회 이후 신규 분석 컨텍스트 생성 차단(CONSENT_REQUIRED), 다른 환자 세션 거부', async () => {
    const p = await as(t, W.A.p1.email);
    await p.post('/patients/me/consents/AI_PROCESSING/revoke', {});
    const factory = t.app.get(AnalysisContextFactory);
    await expect(factory.create(await ctxOf(W.A.p1.membershipId), { analysisType: 'POSTURE' }, 'req-test-2')).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
    const session = await t.prisma.exerciseSession.findFirstOrThrow({ where: { patientId: W.A.p1.patientId! } });
    await expect(factory.create(await ctxOf(W.A.p2.membershipId), { analysisType: 'EXERCISE_MOTION', exerciseSessionId: session.id }, 'req-test-3')).rejects.toMatchObject({ code: 'EXERCISE_SESSION_INVALID' });
    await expect(factory.create(await ctxOf(W.A.t2.membershipId), { analysisType: 'POSTURE', patientId: W.A.p1.patientId! }, 'req-test-4')).rejects.toMatchObject({ code: 'EXERCISE_SESSION_INVALID' });
  });
});
