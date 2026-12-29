import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../src/generated/prisma/client.js';

/** 테스트용 최소 데이터 생성기(가상 데이터). 각 호출은 고유 값을 사용한다. */
export function createFactory(prisma: PrismaClient) {
  const tag = () => randomUUID().slice(0, 8);

  async function organization() {
    const t = tag();
    return prisma.organization.create({ data: { name: `Test Org ${t}`, slug: `test-org-${t}`, isDemo: true } });
  }

  async function user(email = `user-${tag()}@example.test`) {
    return prisma.user.create({ data: { email, displayName: 'Test User' } });
  }

  async function membership(organizationId: string, role: 'PATIENT' | 'THERAPIST' | 'ADMIN') {
    const u = await user();
    return prisma.membership.create({ data: { organizationId, userId: u.id, role, status: 'ACTIVE' } });
  }

  async function patient(organizationId: string) {
    const m = await membership(organizationId, 'PATIENT');
    return prisma.patient.create({
      data: { organizationId, membershipId: m.id, patientCode: `P-${tag()}`, displayName: '테스트 환자' },
    });
  }

  async function therapist(organizationId: string) {
    const m = await membership(organizationId, 'THERAPIST');
    return prisma.therapist.create({
      data: { organizationId, membershipId: m.id, therapistCode: `T-${tag()}`, displayName: '테스트 치료사' },
    });
  }

  /** 운동 헤드(STEP 06) + 발행된 버전 1개 */
  async function template(organizationId: string, createdByUserId: string) {
    const code = `TEST_${tag().toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`;
    const head = await prisma.exercise.create({
      data: { organizationId, code, title: 'Test template', category: 'UPPER_BODY', bodyRegion: 'ELBOW', status: 'PUBLISHED', latestPublishedVersion: 1 },
    });
    return prisma.exerciseTemplate.create({
      data: {
        organizationId,
        exerciseId: head.id,
        versionStatus: 'PUBLISHED',
        publishedAt: new Date(),
        createdByUserId,
        exerciseCode: code,
        name: 'Test template',
        category: 'UPPER_BODY',
        analysisType: 'REPETITION_COUNT',
        requiredLandmarks: [12, 14, 16],
        analysisConfig: { schemaVersion: '1', trackedJoints: [12, 14, 16], captureDirection: 'SIDE' },
        isDemo: true,
      },
    });
  }

  async function assessment(organizationId: string, patientId: string, assessmentType: 'POSTURE' | 'GAIT' | 'MOTION' = 'POSTURE') {
    return prisma.assessment.create({
      data: { organizationId, patientId, assessmentType, capturedAt: new Date(), captureMetadata: { synthetic: true } },
    });
  }

  async function motionSession(organizationId: string, patientId: string, exerciseTemplateId: string) {
    return prisma.motionSession.create({
      data: { organizationId, patientId, exerciseTemplateId, analysisConfigSnapshot: { schemaVersion: '1' }, idempotencyKey: `idem-${tag()}` },
    });
  }

  /** 기관 1개 + 환자·치료사·템플릿 한 세트 */
  async function tenant() {
    const org = await organization();
    const p = await patient(org.id);
    const t = await therapist(org.id);
    const creator = await user();
    const tpl = await template(org.id, creator.id);
    return { org, patient: p, therapist: t, template: tpl, creator };
  }

  return { organization, user, membership, patient, therapist, template, assessment, motionSession, tenant, tag };
}

/**
 * DB 오류를 문자열로 모은다. Prisma 7 + driver adapter 오류는 code/meta/cause 에 원인이 들어 있다.
 * 테스트는 제약조건 이름 또는 REMOVE_ 트리거 코드로 "어떤 제약이 막았는지"를 확인한다.
 */
export async function dbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const parts: string[] = [];
    let cur: unknown = error;
    for (let i = 0; cur && i < 5; i += 1) {
      const e = cur as { code?: unknown; message?: unknown; meta?: unknown; cause?: unknown };
      const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v ?? ''));
      parts.push(text(e.code), text(e.message), JSON.stringify(e.meta ?? null));
      cur = e.cause;
    }
    return parts.join(' | ');
  }
  throw new Error('expected the database to reject the operation, but it succeeded');
}
