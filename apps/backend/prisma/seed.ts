/**
 * RE:MOVE 가상 데모 데이터 Seed (멱등: 고정 UUID + upsert — 반복 실행해도 데이터가 늘지 않는다)
 *
 *   yarn db:seed            (= prisma db seed → tsx prisma/seed.ts)
 *
 * 원칙
 * - 모든 데이터는 가상이다: 기관 isDemo=true, 이메일 *.demo@example.test, 측정값 synthetic 표시.
 * - 실제 AI 추론 결과·모델 평가·정확도를 만들지 않는다(ModelVersion/ModelEvaluation/AIExecution 미생성).
 *   시연용 측정값은 algorithmVersion='synthetic-seed', measurementMethod='SYNTHETIC_SEED'로 식별한다.
 * - 비밀번호를 소스에 쓰지 않는다. SEED_DEMO_PASSWORD(15자 이상)가 있으면 Argon2id 해시로 저장, 없으면 null(로그인 불가).
 * - 인증 테스트 구성(STEP 05): 기관 A(ADMIN 1·THERAPIST 2·PATIENT 5), 기관 B(ADMIN 1·THERAPIST 1(+A2 겸직)·PATIENT 2),
 *   공개 가입 기관 demo-personal. 담당: A1↔환자 01·02·03, A2↔04·05, B1↔B01 (B02는 비담당).
 * - 보호: NODE_ENV=production 이면 거부, 로컬이 아닌 DB 호스트는 SEED_ALLOW_REMOTE=true 일 때만 허용.
 */
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { config as loadEnv } from 'dotenv';
import { checkPasswordPolicy, hashPassword } from '../src/auth/services/password.service.js';
import { PrismaClient, type Prisma } from '../src/generated/prisma/client.js';
import { seedExerciseAnalysis } from './seed-exercise-analysis.js';
import { seedRehabilitation } from './seed-rehab.js';

loadEnv({ path: path.join(import.meta.dirname, '..', '.env'), quiet: true });

// ── 보호 장치 ────────────────────────────────────────────────────────────────
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', 'postgres']);

export function assertSeedAllowed(env: NodeJS.ProcessEnv = process.env): URL {
  if (env.NODE_ENV === 'production') {
    throw new Error('[seed] NODE_ENV=production 에서는 데모 Seed를 실행하지 않습니다.');
  }
  if (!env.DATABASE_URL) throw new Error('[seed] DATABASE_URL 이 설정되지 않았습니다.');
  const url = new URL(env.DATABASE_URL);
  if (!LOCAL_HOSTS.has(url.hostname) && env.SEED_ALLOW_REMOTE !== 'true') {
    throw new Error('[seed] 로컬이 아닌 DB 호스트입니다. 의도한 개발/테스트 DB라면 SEED_ALLOW_REMOTE=true 로 실행하세요.');
  }
  return url;
}

// ── 고정 식별자 (UUID 형식, 데모 전용 네임스페이스 0de30000-...) ─────────────────
const uid = (group: string, n: number) => `0de30000-0000-7000-8${group}-${n.toString(16).padStart(12, '0')}`;
const ID = {
  orgA: uid('001', 1),
  orgB: uid('001', 2),
  /** 공개 회원가입(PATIENT) 기관 — PUBLIC_SIGNUP_ORGANIZATION_SLUG=demo-personal */
  orgPersonal: uid('001', 3),
  user: (n: number) => uid('002', n),
  membership: (n: number) => uid('003', n),
  patient: (n: number) => uid('004', n),
  therapist: (n: number) => uid('005', n),
  assignment: (n: number) => uid('006', n),
  consent: (n: number) => uid('007', n),
  template: (n: number) => uid('008', n),
  plan: (n: number) => uid('009', n),
  planItem: (n: number) => uid('00a', n),
  schedule: (n: number) => uid('00b', n),
  assessment: (n: number) => uid('00c', n),
  metric: (n: number) => uid('00d', n),
  session: (n: number) => uid('00e', n),
  motionMetric: (n: number) => uid('00f', n),
  repetition: (n: number) => uid('010', n),
  consultation: (n: number) => uid('011', n),
  transcript: (n: number) => uid('012', n),
  segment: (n: number) => uid('013', n),
  note: (n: number) => uid('014', n),
  job: (n: number) => uid('015', n),
  notification: (n: number) => uid('016', n),
};

const POLICY = 'demo-policy-2026-12';
const T = (iso: string) => new Date(iso);
const DEMO_NOTICE = '시연용 예시 설정입니다. 실제 치료 처방·치료 기준이 아닙니다.';

type UserSpec = {
  n: number;
  email: string;
  name: string;
  org: string;
  role: 'ADMIN' | 'THERAPIST' | 'PATIENT';
};

const USERS: UserSpec[] = [
  { n: 1, email: 'admin.demo@example.test', name: '데모 관리자', org: ID.orgA, role: 'ADMIN' },
  { n: 2, email: 'therapist.demo@example.test', name: '데모 치료사 A1', org: ID.orgA, role: 'THERAPIST' },
  { n: 3, email: 'therapist02.demo@example.test', name: '데모 치료사 A2', org: ID.orgA, role: 'THERAPIST' },
  { n: 4, email: 'therapist.b.demo@example.test', name: '데모 치료사 B1', org: ID.orgB, role: 'THERAPIST' },
  { n: 5, email: 'admin.b.demo@example.test', name: '데모 관리자 B', org: ID.orgB, role: 'ADMIN' },
  { n: 11, email: 'patient01.demo@example.test', name: '가상 환자 01', org: ID.orgA, role: 'PATIENT' },
  { n: 12, email: 'patient02.demo@example.test', name: '가상 환자 02', org: ID.orgA, role: 'PATIENT' },
  { n: 13, email: 'patient03.demo@example.test', name: '가상 환자 03', org: ID.orgA, role: 'PATIENT' },
  { n: 14, email: 'patient04.demo@example.test', name: '가상 환자 04', org: ID.orgA, role: 'PATIENT' },
  { n: 15, email: 'patient05.demo@example.test', name: '가상 환자 05', org: ID.orgA, role: 'PATIENT' },
  { n: 21, email: 'patient.b01.demo@example.test', name: '가상 환자 B01', org: ID.orgB, role: 'PATIENT' },
  { n: 22, email: 'patient.b02.demo@example.test', name: '가상 환자 B02', org: ID.orgB, role: 'PATIENT' },
];

/** 복수 기관 Membership(기관 전환 시연): 데모 치료사 A2가 기관 B에도 THERAPIST로 소속 */
const EXTRA_MEMBERSHIPS = [{ n: 103, user: 3, org: ID.orgB, role: 'THERAPIST' as const, code: 'DEMO-TH-B02', name: '데모 치료사 A2' }];

const armConfig = {
  schemaVersion: '1',
  trackedJoints: [12, 14, 16],
  captureDirection: 'SIDE',
  side: 'RIGHT',
  direction: 'DECREASING',
  startAngle: 160,
  targetAngle: 70,
  hysteresis: 10,
  minRepMs: 800,
  minVisibility: 0.6,
  demoOnly: true,
} satisfies Prisma.InputJsonObject;

const kneeConfig = {
  schemaVersion: '1',
  trackedJoints: [24, 26, 28],
  captureDirection: 'SIDE',
  side: 'RIGHT',
  direction: 'INCREASING',
  startAngle: 90,
  targetAngle: 160,
  hysteresis: 10,
  minRepMs: 1000,
  minVisibility: 0.6,
  demoOnly: true,
} satisfies Prisma.InputJsonObject;

const walkConfig = {
  schemaVersion: '1',
  trackedJoints: [23, 24, 25, 26, 27, 28, 29, 30, 31, 32],
  captureDirection: 'SIDE',
  minVisibility: 0.6,
  demoOnly: true,
} satisfies Prisma.InputJsonObject;

export async function seed(prisma: PrismaClient): Promise<Record<string, number>> {
  const demoPassword = process.env.SEED_DEMO_PASSWORD;
  if (demoPassword && !checkPasswordPolicy(demoPassword).ok) {
    throw new Error('[seed] SEED_DEMO_PASSWORD가 비밀번호 정책(15자 이상, 128자 이하)을 충족하지 않습니다.');
  }
  const passwordHash = demoPassword ? await hashPassword(demoPassword) : null;

  // ── 기관 ──────────────────────────────────────────────────────────────────
  for (const [id, name, slug] of [
    [ID.orgA, 'RE:MOVE Demo Rehabilitation Center A', 'remove-demo-center-a'],
    [ID.orgB, 'RE:MOVE Demo Rehabilitation Center B', 'remove-demo-center-b'],
    [ID.orgPersonal, 'RE:MOVE 개인 사용자 (데모)', 'demo-personal'],
  ] as const) {
    await prisma.organization.upsert({
      where: { id },
      update: {},
      create: { id, name, slug, isDemo: true, description: '가상 데모 기관(실제 의료기관 아님)' },
    });
  }

  // ── 사용자 · Membership · 프로필 (사용자+Membership+프로필을 하나의 트랜잭션으로) ──
  let therapistSeq = 0;
  let patientSeq = 0;
  for (const u of USERS) {
    await prisma.$transaction(async (tx) => {
      await tx.user.upsert({
        where: { id: ID.user(u.n) },
        update: passwordHash ? { passwordHash } : {},
        create: { id: ID.user(u.n), email: u.email, displayName: u.name, passwordHash, status: 'ACTIVE' },
      });
      await tx.membership.upsert({
        where: { id: ID.membership(u.n) },
        update: {},
        create: {
          id: ID.membership(u.n),
          organizationId: u.org,
          userId: ID.user(u.n),
          role: u.role,
          status: 'ACTIVE',
          joinedAt: T('2026-12-01T00:00:00Z'),
        },
      });
      if (u.role === 'THERAPIST') {
        therapistSeq += 1;
        await tx.therapist.upsert({
          where: { id: ID.therapist(u.n) },
          update: {},
          create: {
            id: ID.therapist(u.n),
            organizationId: u.org,
            membershipId: ID.membership(u.n),
            therapistCode: `DEMO-TH-${String(therapistSeq).padStart(3, '0')}`,
            displayName: u.name,
            specialization: '근골격계 재활(가상)',
          },
        });
      }
      if (u.role === 'PATIENT') {
        patientSeq += 1;
        await tx.patient.upsert({
          where: { id: ID.patient(u.n) },
          update: {},
          create: {
            id: ID.patient(u.n),
            organizationId: u.org,
            membershipId: ID.membership(u.n),
            patientCode: `DEMO-P-${String(patientSeq).padStart(3, '0')}`,
            displayName: u.name,
            birthYear: 1960 + patientSeq * 3,
          },
        });
      }
    });
  }

  for (const x of EXTRA_MEMBERSHIPS) {
    await prisma.$transaction(async (tx) => {
      await tx.membership.upsert({
        where: { id: ID.membership(x.n) },
        update: {},
        create: { id: ID.membership(x.n), organizationId: x.org, userId: ID.user(x.user), role: x.role, status: 'ACTIVE', joinedAt: T('2026-12-10T00:00:00Z') },
      });
      await tx.therapist.upsert({
        where: { id: ID.therapist(x.n) },
        update: {},
        create: { id: ID.therapist(x.n), organizationId: x.org, membershipId: ID.membership(x.n), therapistCode: x.code, displayName: x.name, specialization: '근골격계 재활(가상)' },
      });
    });
  }

  // ── 담당 배정 (같은 기관끼리만) ───────────────────────────────────────────
  const assignments: Array<[number, number, number, string]> = [
    [1, 11, 2, ID.orgA],
    [2, 12, 2, ID.orgA],
    [3, 13, 2, ID.orgA],
    [4, 14, 3, ID.orgA],
    [5, 15, 3, ID.orgA],
    [6, 21, 4, ID.orgB],
  ];
  for (const [n, p, t, org] of assignments) {
    await prisma.careAssignment.upsert({
      where: { id: ID.assignment(n) },
      update: {},
      create: {
        id: ID.assignment(n),
        organizationId: org,
        patientId: ID.patient(p),
        therapistId: ID.therapist(t),
        assignedAt: T('2026-12-02T00:00:00Z'),
      },
    });
  }

  // ── 동의 (철회 이력 예시 포함) ────────────────────────────────────────────
  const consents: Array<{ n: number; p: number; org: string; type: Prisma.ConsentCreateManyInput['consentType']; revoked?: boolean }> = [
    { n: 1, p: 11, org: ID.orgA, type: 'CAMERA' },
    { n: 2, p: 11, org: ID.orgA, type: 'AI_PROCESSING' },
    { n: 3, p: 11, org: ID.orgA, type: 'AUDIO_RECORDING' },
    { n: 4, p: 12, org: ID.orgA, type: 'CAMERA' },
    { n: 5, p: 12, org: ID.orgA, type: 'AI_PROCESSING' },
    { n: 6, p: 13, org: ID.orgA, type: 'CAMERA' },
    { n: 7, p: 13, org: ID.orgA, type: 'AUDIO_RECORDING', revoked: true },
    { n: 8, p: 21, org: ID.orgB, type: 'CAMERA' },
  ];
  for (const c of consents) {
    await prisma.consent.upsert({
      where: { id: ID.consent(c.n) },
      update: {},
      create: {
        id: ID.consent(c.n),
        organizationId: c.org,
        patientId: ID.patient(c.p),
        consentType: c.type,
        policyVersion: POLICY,
        grantedAt: T('2026-12-03T00:00:00Z'),
        status: c.revoked ? 'REVOKED' : 'GRANTED',
        revokedAt: c.revoked ? T('2026-12-10T00:00:00Z') : null,
      },
    });
  }

  // ── 운동 템플릿 (시연용, 치료 처방 아님) ───────────────────────────────────
  const templates = [
    { n: 1, org: ID.orgA, by: 2, code: 'DEMO_ARM_MOTION', name: '[DEMO] 팔꿈치 굽힘 동작', category: 'UPPER_BODY', type: 'REPETITION_COUNT', lm: [12, 14, 16], cfg: armConfig },
    { n: 2, org: ID.orgA, by: 2, code: 'DEMO_KNEE_MOTION', name: '[DEMO] 앉은 자세 무릎 펴기', category: 'LOWER_BODY', type: 'REPETITION_COUNT', lm: [24, 26, 28], cfg: kneeConfig },
    { n: 3, org: ID.orgA, by: 2, code: 'DEMO_WALKING_SEQUENCE', name: '[DEMO] 보행 촬영 시퀀스', category: 'MOBILITY', type: 'GAIT_SEQUENCE', lm: [23, 24, 25, 26, 27, 28, 29, 30, 31, 32], cfg: walkConfig },
    { n: 4, org: ID.orgB, by: 4, code: 'DEMO_ARM_MOTION', name: '[DEMO] 팔꿈치 굽힘 동작', category: 'UPPER_BODY', type: 'REPETITION_COUNT', lm: [12, 14, 16], cfg: armConfig },
  ] as const;
  const BODY_REGION: Record<string, 'ELBOW' | 'KNEE' | 'FULL_BODY'> = { DEMO_ARM_MOTION: 'ELBOW', DEMO_KNEE_MOTION: 'KNEE', DEMO_WALKING_SEQUENCE: 'FULL_BODY' };
  for (const t of templates) {
    // STEP 06: 운동 버전은 헤드(Exercise)에 소속된다. 기존 DB는 마이그레이션이 (기관, 코드)별 헤드를 백필했으므로 코드로 찾는다.
    const head = await prisma.exercise.upsert({
      where: { organizationId_code: { organizationId: t.org, code: t.code } },
      update: {},
      create: { organizationId: t.org, code: t.code, title: t.name, category: t.category, bodyRegion: BODY_REGION[t.code]!, status: 'PUBLISHED', latestPublishedVersion: 1 },
    });
    // 마이그레이션 백필 시 카테고리 기준 기본값(SHOULDER)으로 분류된 팔 운동 헤드만 1회 보정
    if (t.code === 'DEMO_ARM_MOTION' && head.bodyRegion === 'SHOULDER') await prisma.exercise.update({ where: { id: head.id }, data: { bodyRegion: 'ELBOW' } });
    await prisma.exerciseTemplate.upsert({
      where: { id: ID.template(t.n) },
      update: {},
      create: {
        id: ID.template(t.n),
        exerciseId: head.id,
        versionStatus: 'PUBLISHED',
        publishedAt: T('2026-12-01T00:00:00Z'),
        organizationId: t.org,
        createdByUserId: ID.user(t.by),
        exerciseCode: t.code,
        name: t.name,
        description: DEMO_NOTICE,
        category: t.category,
        analysisType: t.type,
        requiredLandmarks: [...t.lm],
        analysisConfig: t.cfg,
        isDemo: true,
      },
    });
  }

  // ── 재활 계획 + 항목 (계획과 항목을 하나의 트랜잭션으로) ──────────────────────
  const plans = [
    { n: 1, org: ID.orgA, p: 11, t: 2, status: 'ACTIVE', items: [[1, 1, 10, 3, armConfig], [2, 2, 10, 2, kneeConfig]] },
    { n: 2, org: ID.orgA, p: 12, t: 2, status: 'ACTIVE', items: [[3, 1, 8, 2, armConfig]] },
    { n: 3, org: ID.orgA, p: 13, t: 2, status: 'DRAFT', items: [[4, 2, 10, 2, kneeConfig]] },
    { n: 4, org: ID.orgA, p: 14, t: 3, status: 'ACTIVE', items: [[5, 2, 12, 3, kneeConfig]] },
    { n: 5, org: ID.orgB, p: 21, t: 4, status: 'ACTIVE', items: [[6, 4, 10, 2, armConfig]] },
  ] as const;
  for (const plan of plans) {
    await prisma.$transaction(async (tx) => {
      await tx.rehabPlan.upsert({
        where: { id: ID.plan(plan.n) },
        update: {},
        create: {
          id: ID.plan(plan.n),
          organizationId: plan.org,
          patientId: ID.patient(plan.p),
          therapistId: ID.therapist(plan.t),
          title: '[DEMO] 시연용 재활 계획',
          description: DEMO_NOTICE,
          status: plan.status,
          activatedAt: plan.status === 'ACTIVE' ? T('2026-12-20T00:00:00Z') : null,
          startDate: plan.status === 'ACTIVE' ? T('2027-01-04T00:00:00Z') : null,
          endDate: plan.status === 'ACTIVE' ? T('2027-01-31T00:00:00Z') : null,
        },
      });
      for (const [idx, [itemN, templateN, reps, sets, cfg]] of plan.items.entries()) {
        await tx.rehabPlanItem.upsert({
          where: { id: ID.planItem(itemN) },
          update: {},
          create: {
            id: ID.planItem(itemN),
            organizationId: plan.org,
            rehabPlanId: ID.plan(plan.n),
            exerciseTemplateId: ID.template(templateN),
            sortOrder: idx,
            targetRepetitions: reps,
            targetSets: sets,
            therapistInstruction: '[DEMO] 시연용 지시사항',
            analysisConfigSnapshot: cfg,
            scheduleDays: [1, 2, 3, 4, 5, 6, 7],
          },
        });
      }
    });
  }

  for (const [n, item, at] of [
    [1, 1, '2027-01-04T01:00:00Z'],
    [2, 2, '2027-01-04T01:00:00Z'],
    [3, 1, '2027-01-06T01:00:00Z'],
  ] as const) {
    await prisma.rehabSchedule.upsert({
      where: { id: ID.schedule(n) },
      update: {},
      create: {
        id: ID.schedule(n),
        organizationId: ID.orgA,
        patientId: ID.patient(11),
        therapistId: ID.therapist(2),
        rehabPlanItemId: ID.planItem(item),
        scheduledAt: T(at),
      },
    });
  }

  // ── 자세 측정 (synthetic) ────────────────────────────────────────────────
  const synthetic = { synthetic: true, source: 'seed', coordinateSystem: 'IMAGE_NORMALIZED', imageWidth: 1280, imageHeight: 720, frameRate: 30 };
  await prisma.$transaction(async (tx) => {
    await tx.assessment.upsert({
      where: { id: ID.assessment(1) },
      update: {},
      create: {
        id: ID.assessment(1),
        organizationId: ID.orgA,
        patientId: ID.patient(11),
        therapistId: ID.therapist(2),
        assessmentType: 'POSTURE',
        captureDirection: 'FRONT',
        status: 'COMPLETED',
        capturedAt: T('2026-12-15T02:00:00Z'),
        completedAt: T('2026-12-15T02:00:05Z'),
        algorithmVersion: 'synthetic-seed',
        qualityScore: 0.9,
        captureMetadata: { ...synthetic, validFrameRatio: 0.9 },
      },
    });
    const metrics = [
      [1, 'SHOULDER_TILT', 'NONE', 1.8, 'DEG', 'VALID', 0.9],
      [2, 'PELVIS_TILT', 'NONE', 0.9, 'DEG', 'VALID', 0.88],
      [3, 'RIGHT_ELBOW_ANGLE', 'RIGHT', null, 'DEG', 'LOW_CONFIDENCE', 0.41],
      [4, 'LEFT_KNEE_ANGLE', 'LEFT', null, 'DEG', 'UNAVAILABLE', null],
    ] as const;
    for (const [n, code, side, value, unit, status, confidence] of metrics) {
      await tx.assessmentMetric.upsert({
        where: { id: ID.metric(n) },
        update: {},
        create: {
          id: ID.metric(n),
          organizationId: ID.orgA,
          assessmentId: ID.assessment(1),
          metricCode: code,
          bodySide: side,
          value,
          unit,
          status,
          confidence,
          sampleCount: status === 'UNAVAILABLE' ? 0 : 80,
          measurementMethod: 'SYNTHETIC_SEED',
        },
      });
    }
  });

  // 분석 대기 중인 측정 + QUEUED 작업(실행되지 않음)
  await prisma.assessment.upsert({
    where: { id: ID.assessment(2) },
    update: {},
    create: {
      id: ID.assessment(2),
      organizationId: ID.orgA,
      patientId: ID.patient(12),
      therapistId: ID.therapist(2),
      assessmentType: 'POSTURE',
      captureDirection: 'FRONT',
      status: 'PENDING',
      capturedAt: T('2026-12-20T02:00:00Z'),
      captureMetadata: synthetic,
    },
  });
  await prisma.aIJob.upsert({
    where: { id: ID.job(1) },
    update: {},
    create: {
      id: ID.job(1),
      organizationId: ID.orgA,
      requestedByUserId: ID.user(2),
      patientId: ID.patient(12),
      jobType: 'POSTURE_ANALYSIS',
      status: 'QUEUED',
      assessmentId: ID.assessment(2),
      idempotencyKey: 'seed-demo-job-0001',
      requestId: 'seed-demo-request-0001',
      configVersion: 'posture-config-1',
    },
  });

  // ── 운동 세션 (synthetic, 세션+지표+반복을 하나의 트랜잭션으로) ──────────────
  await prisma.$transaction(async (tx) => {
    await tx.motionSession.upsert({
      where: { id: ID.session(1) },
      update: {},
      create: {
        id: ID.session(1),
        organizationId: ID.orgA,
        patientId: ID.patient(11),
        rehabPlanItemId: ID.planItem(1),
        exerciseTemplateId: ID.template(1),
        algorithmVersion: 'synthetic-seed',
        status: 'COMPLETED',
        startedAt: T('2026-12-16T03:00:00Z'),
        endedAt: T('2026-12-16T03:00:12Z'),
        durationMs: 12_000,
        detectedRepetitions: 3,
        targetRepetitionsSnapshot: 10,
        rehabPlanVersionSnapshot: 1,
        validFrameCount: 330,
        totalFrameCount: 360,
        analysisConfigSnapshot: armConfig,
        idempotencyKey: 'seed-demo-motion-0001',
      },
    });
    const reps = [
      [1, 0, 1000, 3800, 72, 158, 'VALID'],
      [2, 1, 4200, 7300, 70, 157, 'VALID'],
      [3, 2, 7800, 11_200, 88, 155, 'PARTIAL'],
    ] as const;
    for (const [n, index, start, end, min, max, quality] of reps) {
      await tx.motionRepetition.upsert({
        where: { id: ID.repetition(n) },
        update: {},
        create: {
          id: ID.repetition(n),
          organizationId: ID.orgA,
          motionSessionId: ID.session(1),
          repetitionIndex: index,
          startOffsetMs: start,
          endOffsetMs: end,
          observedMinAngle: min,
          observedMaxAngle: max,
          confidence: 0.85,
          qualityStatus: quality,
        },
      });
    }
    const mm = [
      [1, 'REPETITION_COUNT', 3, 'COUNT', 'VALID'],
      [2, 'OBSERVED_ANGLE_RANGE', 87, 'DEG', 'VALID'],
      [3, 'VALID_FRAME_RATIO', 0.917, 'RATIO', 'VALID'],
      [4, 'REFERENCE_SEQUENCE_SIMILARITY', null, 'SCORE', 'UNAVAILABLE'],
    ] as const;
    for (const [n, code, value, unit, status] of mm) {
      await tx.motionMetric.upsert({
        where: { id: ID.motionMetric(n) },
        update: {},
        create: {
          id: ID.motionMetric(n),
          organizationId: ID.orgA,
          motionSessionId: ID.session(1),
          metricCode: code,
          value,
          unit,
          status,
          metadata: { synthetic: true },
        },
      });
    }
  });

  // ── 상담 · 전사 · SOAP 초안 (가상 문장, 녹음 없음, AI 생성 아님) ─────────────────
  const segments = [
    [1, 0, 0, 4200, '요즘 팔을 굽혔다 펼 때 조금 뻐근한 느낌이 있어요.'],
    [2, 1, 4300, 8600, '집에서 하는 운동은 하루에 한 번 정도 했어요.'],
    [3, 2, 8700, 13_000, '다음 주까지는 지금 계획 그대로 진행해 보겠습니다.'],
  ] as const;
  await prisma.$transaction(async (tx) => {
    await tx.consultation.upsert({
      where: { id: ID.consultation(1) },
      update: {},
      create: {
        id: ID.consultation(1),
        organizationId: ID.orgA,
        patientId: ID.patient(11),
        therapistId: ID.therapist(2),
        status: 'COMPLETED',
        startedAt: T('2026-12-18T05:00:00Z'),
        endedAt: T('2026-12-18T05:10:00Z'),
        durationMs: 600_000,
      },
    });
    await tx.transcript.upsert({
      where: { id: ID.transcript(1) },
      update: {},
      create: {
        id: ID.transcript(1),
        organizationId: ID.orgA,
        consultationId: ID.consultation(1),
        origin: 'SYNTHETIC',
        language: 'ko',
        transcriptText: segments.map((s) => s[4]).join(' '),
        status: 'COMPLETED',
      },
    });
    for (const [n, index, start, end, text] of segments) {
      await tx.transcriptSegment.upsert({
        where: { id: ID.segment(n) },
        update: {},
        create: {
          id: ID.segment(n),
          organizationId: ID.orgA,
          transcriptId: ID.transcript(1),
          segmentIndex: index,
          startOffsetMs: start,
          endOffsetMs: end,
          text,
          speakerLabel: null,
          confidence: null,
        },
      });
    }
    await tx.therapyNote.upsert({
      where: { id: ID.note(1) },
      update: {},
      create: {
        id: ID.note(1),
        organizationId: ID.orgA,
        consultationId: ID.consultation(1),
        patientId: ID.patient(11),
        therapistId: ID.therapist(2),
        transcriptId: ID.transcript(1),
        status: 'DRAFT',
        subjective: {
          items: [
            { text: '팔을 굽혔다 펼 때 뻐근한 느낌이 있다고 말함.', evidenceSegmentIds: [ID.segment(1)] },
            { text: '가정 운동을 하루 1회 정도 수행했다고 말함.', evidenceSegmentIds: [ID.segment(2)] },
          ],
        },
        // objective·assessment: 원문 근거 없음 → 생략(NULL, 미기재)
        plan: { items: [{ text: '다음 주까지 현재 계획 유지.', evidenceSegmentIds: [ID.segment(3)] }] },
        evidenceReferences: segments.map(([n, , start, end]) => ({ segmentId: ID.segment(n), startOffsetMs: start, endOffsetMs: end })),
      },
    });
  });

  await prisma.notification.upsert({
    where: { id: ID.notification(1) },
    update: {},
    create: {
      id: ID.notification(1),
      organizationId: ID.orgA,
      userId: ID.user(11),
      notificationType: 'THERAPIST_FEEDBACK',
      title: '새 피드백',
      message: '담당 치료사의 새 피드백이 있습니다.',
      linkPath: '/patient',
    },
  });

  // ── STEP 06: 운동 라이브러리·재활 프로그램·일정·수행 기록 등(합성 데이터) ──
  const rehab = await seedRehabilitation(prisma, { orgA: ID.orgA, orgB: ID.orgB, user: ID.user, patient: ID.patient, therapist: ID.therapist, membership: ID.membership, plan: ID.plan, planItem: ID.planItem, template: ID.template });

  // STEP 10: 운동 동작 분석 정의·합성 Reference·옆으로 팔 들기 운동(기존 행은 덮어쓰지 않음)
  const exerciseAnalysis = await seedExerciseAnalysis(prisma);

  return {
    ...rehab,
    ...exerciseAnalysis,
    // STEP 10 단계가 데모 운동 헤드를 추가하므로 운동 수는 모든 단계가 끝난 뒤 다시 센다(재실행 시 같은 값)
    exercises: await prisma.exercise.count({ where: { code: { startsWith: 'DEMO_' } } }),
    organizations: await prisma.organization.count({ where: { isDemo: true } }),
    users: await prisma.user.count({ where: { email: { endsWith: '.demo@example.test' } } }),
    memberships: await prisma.membership.count(),
    patients: await prisma.patient.count(),
    therapists: await prisma.therapist.count(),
    careAssignments: await prisma.careAssignment.count(),
    consents: await prisma.consent.count(),
    exerciseTemplates: await prisma.exerciseTemplate.count({ where: { isDemo: true } }),
    rehabPlans: await prisma.rehabPlan.count(),
    rehabPlanItems: await prisma.rehabPlanItem.count(),
    assessments: await prisma.assessment.count(),
    motionSessions: await prisma.motionSession.count(),
    consultations: await prisma.consultation.count(),
    therapyNotes: await prisma.therapyNote.count(),
    aiJobs: await prisma.aIJob.count(),
    modelEvaluations: await prisma.modelEvaluation.count(),
  };
}

async function main() {
  const url = assertSeedAllowed();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  try {
    const counts = await seed(prisma);
    // 접속 정보는 출력하지 않는다(DB 이름만)
    console.log(JSON.stringify({ seed: 'ok', database: url.pathname.slice(1), passwordSet: Boolean(process.env.SEED_DEMO_PASSWORD), counts }));
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isDirectRun) {
  main().catch((error: unknown) => {
    console.error(`[seed] failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
