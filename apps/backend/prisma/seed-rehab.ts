/**
 * STEP 06 합성 Seed — 운동 라이브러리, 재활 프로그램 버전·일정·수행 기록, 평가·목표·자기보고·피드백·템플릿.
 *
 * 원칙
 * - 모든 운동 내용·목표 수치는 UI·데이터 모델 검증용 합성 데이터다. 실제 치료 프로토콜·처방이 아니다([DEMO] 표기).
 * - 멱등: 고정 UUID upsert(update: {}) — 재실행 시 중복 생성·덮어쓰기 없음. 사용자가 만든 계획·기록(고정 ID가 아님)은 건드리지 않는다.
 * - 기존 Seed의 ACTIVE 계획(STEP 03 고정 ID)은 RehabPlanVersion이 하나도 없을 때 한 번만 "오늘 기준" 기간으로 옮기고
 *   v1 스냅샷·일정·과거 수행 기록을 만든다(시연 화면에 오늘의 운동이 보이도록). 이후 실행에서는 아무것도 바꾸지 않는다.
 * - 실제 AI 분석 완료 데이터는 만들지 않는다(MotionSession·AIJob 미생성).
 * - 현재 시각: APP_FIXED_NOW(테스트·E2E 고정 시각)가 있으면 그 값, 없으면 실행 시각. 날짜는 기관 시간대(Asia/Seoul) 기준.
 */
import { addDays, dateInTimeZone, toDbDate } from '../src/common/time/dates.js';
import type { PrismaClient, Prisma } from '../src/generated/prisma/client.js';
import {
  itemsForDate,
  scheduleDates,
} from '../src/rehab-plans/domain/schedule-generator.js';
import { RehabPlanVersionService } from '../src/rehab-plans/rehab-plan-version.service.js';

const uid = (group: string, n: number) =>
  `0de30000-0000-7000-8${group}-${n.toString(16).padStart(12, '0')}`;
const RID = {
  exercise: (n: number) => uid('017', n),
  version: (n: number) => uid('018', n),
  template: (n: number) => uid('019', n),
  clinical: (n: number) => uid('01a', n),
  goal: (n: number) => uid('01b', n),
  feedback: (n: number) => uid('01c', n),
  checkIn: (n: number) => uid('01d', n),
};

interface SeedIds {
  orgA: string;
  orgB: string;
  user: (n: number) => string;
  patient: (n: number) => string;
  therapist: (n: number) => string;
  membership: (n: number) => string;
  plan: (n: number) => string;
  planItem: (n: number) => string;
  template: (n: number) => string;
}

type Cat =
  'MOBILITY' | 'STRETCHING' | 'STRENGTHENING' | 'BALANCE' | 'GAIT' | 'POSTURE';
type Region =
  | 'NECK'
  | 'SHOULDER'
  | 'ELBOW'
  | 'WRIST'
  | 'BACK'
  | 'HIP'
  | 'KNEE'
  | 'ANKLE'
  | 'FULL_BODY';
type AType = 'REPETITION_COUNT' | 'HOLD_DURATION' | 'GAIT_SEQUENCE';

const NOTE =
  '[DEMO] 시연용 합성 콘텐츠입니다. 실제 치료 프로토콜·처방이 아닙니다.';
const CAUTION =
  '[DEMO] 통증이나 불편감이 느껴지면 즉시 멈추고 담당 치료사에게 알려주세요.';

/** n, 기관, 코드, 이름, 분류, 부위, 준비물, 분석 방식, 상태 */
const EXERCISES: Array<
  [
    number,
    'A' | 'B',
    string,
    string,
    Cat,
    Region,
    string | null,
    AType,
    'PUBLISHED' | 'DRAFT' | 'ARCHIVED',
  ]
> = [
  [
    1,
    'A',
    'DEMO_NECK_ROTATION',
    '[DEMO] 목 좌우 회전',
    'MOBILITY',
    'NECK',
    null,
    'REPETITION_COUNT',
    'PUBLISHED',
  ],
  [
    2,
    'A',
    'DEMO_SHOULDER_PENDULUM',
    '[DEMO] 어깨 진자 운동',
    'MOBILITY',
    'SHOULDER',
    null,
    'HOLD_DURATION',
    'PUBLISHED',
  ],
  [
    3,
    'A',
    'DEMO_WALL_SLIDE',
    '[DEMO] 벽 짚고 팔 올리기',
    'STRETCHING',
    'SHOULDER',
    '벽',
    'REPETITION_COUNT',
    'PUBLISHED',
  ],
  [
    4,
    'A',
    'DEMO_WRIST_FLEX_STRETCH',
    '[DEMO] 손목 굽힘 스트레칭',
    'STRETCHING',
    'WRIST',
    null,
    'HOLD_DURATION',
    'PUBLISHED',
  ],
  [
    5,
    'A',
    'DEMO_CAT_CAMEL',
    '[DEMO] 고양이-낙타 자세',
    'MOBILITY',
    'BACK',
    '매트',
    'REPETITION_COUNT',
    'PUBLISHED',
  ],
  [
    6,
    'A',
    'DEMO_BRIDGE',
    '[DEMO] 브리지',
    'STRENGTHENING',
    'HIP',
    '매트',
    'REPETITION_COUNT',
    'PUBLISHED',
  ],
  [
    7,
    'A',
    'DEMO_CLAMSHELL',
    '[DEMO] 옆으로 누워 다리 벌리기',
    'STRENGTHENING',
    'HIP',
    '매트',
    'REPETITION_COUNT',
    'PUBLISHED',
  ],
  [
    8,
    'A',
    'DEMO_SIT_TO_STAND',
    '[DEMO] 의자에서 일어서기',
    'STRENGTHENING',
    'KNEE',
    '의자',
    'REPETITION_COUNT',
    'PUBLISHED',
  ],
  [
    9,
    'A',
    'DEMO_HEEL_RAISE',
    '[DEMO] 발뒤꿈치 들기',
    'STRENGTHENING',
    'ANKLE',
    '의자(지지용)',
    'REPETITION_COUNT',
    'PUBLISHED',
  ],
  [
    10,
    'A',
    'DEMO_SINGLE_LEG_STANCE',
    '[DEMO] 한발 서기',
    'BALANCE',
    'ANKLE',
    '의자(지지용)',
    'HOLD_DURATION',
    'PUBLISHED',
  ],
  [
    11,
    'A',
    'DEMO_TANDEM_WALK',
    '[DEMO] 일자 걷기',
    'GAIT',
    'FULL_BODY',
    null,
    'GAIT_SEQUENCE',
    'PUBLISHED',
  ],
  [
    12,
    'A',
    'DEMO_CHIN_TUCK',
    '[DEMO] 턱 당기기',
    'POSTURE',
    'NECK',
    null,
    'HOLD_DURATION',
    'PUBLISHED',
  ],
  [
    13,
    'A',
    'DEMO_HAMSTRING_STRETCH',
    '[DEMO] 앉아서 허벅지 뒤 스트레칭',
    'STRETCHING',
    'KNEE',
    '의자',
    'HOLD_DURATION',
    'DRAFT',
  ],
  [
    14,
    'A',
    'DEMO_OLD_BAND_ROW',
    '[DEMO] 밴드 당기기(보관됨)',
    'STRENGTHENING',
    'SHOULDER',
    '탄력 밴드',
    'REPETITION_COUNT',
    'ARCHIVED',
  ],
  [
    15,
    'B',
    'DEMO_SIT_TO_STAND',
    '[DEMO] 의자에서 일어서기',
    'STRENGTHENING',
    'KNEE',
    '의자',
    'REPETITION_COUNT',
    'PUBLISHED',
  ],
  [
    16,
    'B',
    'DEMO_HEEL_RAISE',
    '[DEMO] 발뒤꿈치 들기',
    'STRENGTHENING',
    'ANKLE',
    '의자(지지용)',
    'REPETITION_COUNT',
    'PUBLISHED',
  ],
  [
    17,
    'B',
    'DEMO_SINGLE_LEG_STANCE',
    '[DEMO] 한발 서기',
    'BALANCE',
    'ANKLE',
    null,
    'HOLD_DURATION',
    'PUBLISHED',
  ],
];

const day = (d: string, hhmm = '01:00') => new Date(`${d}T${hhmm}:00.000Z`);

export async function seedRehabilitation(
  prisma: PrismaClient,
  ids: SeedIds,
): Promise<Record<string, number>> {
  const now = process.env.APP_FIXED_NOW
    ? new Date(process.env.APP_FIXED_NOW)
    : new Date();
  const org = { A: ids.orgA, B: ids.orgB };
  const today = dateInTimeZone(now, 'Asia/Seoul');
  const creatorUser = { A: ids.user(2), B: ids.user(4) };
  const creatorTherapist = { A: ids.therapist(2), B: ids.therapist(4) };

  // ── 운동 라이브러리 ─────────────────────────────────────────────────────────
  for (const [
    n,
    o,
    code,
    title,
    category,
    bodyRegion,
    equipment,
    analysisType,
    status,
  ] of EXERCISES) {
    const published = status !== 'DRAFT';
    await prisma.$transaction(async (tx) => {
      await tx.exercise.upsert({
        where: { id: RID.exercise(n) },
        update: {},
        create: {
          id: RID.exercise(n),
          organizationId: org[o],
          code,
          title,
          category,
          bodyRegion,
          equipment,
          status,
          latestPublishedVersion: published ? (n === 5 ? 2 : 1) : null,
          createdByTherapistId: creatorTherapist[o],
          archivedAt: status === 'ARCHIVED' ? day('2026-12-15') : null,
        },
      });
      const base = {
        organizationId: org[o],
        exerciseId: RID.exercise(n),
        createdByUserId: creatorUser[o],
        exerciseCode: code,
        name: title,
        category,
        analysisType,
        requiredLandmarks: [],
        analysisConfig: { demoOnly: true },
        isDemo: true,
        precautions: CAUTION,
      };
      await tx.exerciseTemplate.upsert({
        where: { id: RID.version(n) },
        update: {},
        create: {
          ...base,
          id: RID.version(n),
          version: 1,
          description: NOTE,
          instructions:
            '[DEMO] 1) 편안한 자세로 시작합니다. 2) 천천히 동작을 수행합니다. 3) 처음 자세로 돌아옵니다.',
          versionStatus: published ? 'PUBLISHED' : 'DRAFT',
          publishedAt: published ? day('2026-12-01') : null,
          publishedByTherapistId: published ? creatorTherapist[o] : null,
        },
      });
      if (n === 5) {
        // 콘텐츠 버전 관리 시연: 설명을 고친 v2 발행(v1은 그대로 보존)
        await tx.exerciseTemplate.upsert({
          where: { id: RID.version(100 + n) },
          update: {},
          create: {
            ...base,
            id: RID.version(100 + n),
            version: 2,
            description: `${NOTE} (v2: 안내 문구 보완)`,
            instructions:
              '[DEMO] 1) 네발 기기 자세로 시작합니다. 2) 숨을 내쉬며 등을 둥글게 말아 올립니다. 3) 숨을 들이쉬며 천천히 내립니다.',
            versionStatus: 'PUBLISHED',
            publishedAt: day('2026-12-10'),
            publishedByTherapistId: creatorTherapist[o],
          },
        });
      }
    });
  }

  // ── 프로그램 템플릿(기관 A, 치료사 A1) ─────────────────────────────────────
  const templates: Array<
    [
      number,
      string,
      number,
      Array<[number, number | null, number | null, number[]]>,
    ]
  > = [
    [
      1,
      '[DEMO] 하지 근력 기본 구성',
      28,
      [
        [8, 10, null, [1, 3, 5]],
        [9, 12, null, [1, 3, 5]],
        [10, null, 20, [1, 2, 3, 4, 5, 6, 7]],
      ],
    ],
    [
      2,
      '[DEMO] 목·어깨 가동성 구성',
      21,
      [
        [1, 8, null, [1, 2, 3, 4, 5, 6, 7]],
        [12, null, 10, [1, 2, 3, 4, 5, 6, 7]],
        [3, 8, null, [2, 4, 6]],
      ],
    ],
  ];
  for (const [n, title, duration, items] of templates) {
    await prisma.$transaction(async (tx) => {
      const exists = await tx.rehabPlanTemplate.findUnique({
        where: { id: RID.template(n) },
        select: { id: true },
      });
      if (exists) return;
      await tx.rehabPlanTemplate.create({
        data: {
          id: RID.template(n),
          organizationId: ids.orgA,
          createdByTherapistId: ids.therapist(2),
          title,
          description: NOTE,
          defaultDurationDays: duration,
        },
      });
      await tx.rehabPlanTemplateItem.createMany({
        data: items.map(([ex, reps, secs, days], i) => ({
          organizationId: ids.orgA,
          templateId: RID.template(n),
          exerciseVersionId: RID.version(ex),
          sortOrder: i,
          targetType: reps ? ('REPETITION' as const) : ('DURATION' as const),
          targetSets: 2,
          targetRepetitions: reps,
          targetDurationSeconds: secs,
          restDurationSeconds: 30,
          scheduleDays: days,
          therapistInstruction: '[DEMO] 시연용 안내',
        })),
      });
    });
  }

  // ── 기존 Seed ACTIVE 계획을 오늘 기준 기간으로(최초 1회) + v1 스냅샷·일정·과거 수행 기록 ───────
  const versions = new RehabPlanVersionService();
  const plans: Array<{
    plan: number;
    patient: number;
    therapist: number;
    org: string;
    itemDays: Record<number, number[]>;
  }> = [
    {
      plan: 1,
      patient: 11,
      therapist: 2,
      org: ids.orgA,
      itemDays: { 1: [1, 2, 3, 4, 5, 6, 7], 2: [1, 3, 5] },
    },
    {
      plan: 2,
      patient: 12,
      therapist: 2,
      org: ids.orgA,
      itemDays: { 3: [1, 2, 3, 4, 5, 6, 7] },
    },
    {
      plan: 4,
      patient: 14,
      therapist: 3,
      org: ids.orgA,
      itemDays: { 5: [1, 2, 3, 4, 5, 6, 7] },
    },
    {
      plan: 5,
      patient: 21,
      therapist: 4,
      org: ids.orgB,
      itemDays: { 6: [1, 2, 3, 4, 5, 6, 7] },
    },
  ];
  for (const p of plans) {
    const planId = ids.plan(p.plan);
    const row = await prisma.rehabPlan.findUnique({
      where: { id: planId },
      select: { status: true, _count: { select: { versions: true } } },
    });
    if (!row || row.status !== 'ACTIVE' || row._count.versions > 0) continue;
    await prisma.$transaction(async (tx) => {
      const start = addDays(today, -20);
      const end = addDays(today, 20);
      await tx.rehabPlan.update({
        where: { id: planId },
        data: {
          startDate: toDbDate(start),
          endDate: toDbDate(end),
          activatedAt: day(start),
        },
      });
      for (const [item, days] of Object.entries(p.itemDays)) {
        await tx.rehabPlanItem.update({
          where: { id: ids.planItem(Number(item)) },
          data: { scheduleDays: days },
        });
      }
      const v = await versions.createVersion(tx, {
        organizationId: p.org,
        planId,
        version: 1,
        changeReason: '[DEMO] 최초 활성화(Seed)',
        membershipId: ids.membership(p.therapist),
      });
      const dates = scheduleDates(
        start,
        end,
        Object.values(p.itemDays).map((d) => ({ scheduleDays: d })),
      );
      for (const [i, d] of dates.entries()) {
        const past = d < today;
        const status:
          'COMPLETED' | 'PARTIALLY_COMPLETED' | 'SKIPPED' | 'SCHEDULED' = !past
          ? 'SCHEDULED'
          : i % 7 === 3
            ? 'SKIPPED'
            : i % 7 === 5
              ? 'PARTIALLY_COMPLETED'
              : i % 11 === 9
                ? 'SCHEDULED'
                : 'COMPLETED';
        const startedAt = day(d);
        const endedAt = day(d, '01:20');
        const schedule = await tx.exerciseSchedule.create({
          data: {
            organizationId: p.org,
            patientId: ids.patient(p.patient),
            rehabPlanId: planId,
            rehabPlanVersionId: v.id,
            scheduledDate: toDbDate(d),
            timezone: 'Asia/Seoul',
            status,
            startedAt:
              status === 'COMPLETED' || status === 'PARTIALLY_COMPLETED'
                ? startedAt
                : null,
            completedAt:
              status === 'COMPLETED' || status === 'PARTIALLY_COMPLETED'
                ? endedAt
                : null,
            skippedAt: status === 'SKIPPED' ? day(d, '12:00') : null,
          },
        });
        if (status !== 'COMPLETED' && status !== 'PARTIALLY_COMPLETED')
          continue;
        const session = await tx.exerciseSession.create({
          data: {
            organizationId: p.org,
            patientId: ids.patient(p.patient),
            rehabPlanId: planId,
            rehabPlanVersionId: v.id,
            exerciseScheduleId: schedule.id,
            status: 'COMPLETED',
            source: 'MANUAL',
            startedAt,
            endedAt,
            clientRequestId: `seed-${schedule.id}`,
          },
        });
        const items = itemsForDate(v.snapshot.exercises, d);
        await tx.exercisePerformance.createMany({
          data: items.map((it, k) => {
            const done = status === 'COMPLETED' || k === 0;
            const single =
              status === 'PARTIALLY_COMPLETED' && items.length === 1;
            const perf: Prisma.ExercisePerformanceCreateManyInput = {
              organizationId: p.org,
              exerciseSessionId: session.id,
              rehabPlanId: planId,
              rehabPlanItemId: it.itemId,
              exerciseVersionId: it.exerciseVersionId,
              targetTypeSnapshot: it.targetType,
              targetSetsSnapshot: it.targetSets,
              targetRepetitionsSnapshot: it.targetRepetitions,
              targetDurationSecondsSnapshot: it.targetDurationSeconds,
              completedSets: done ? it.targetSets : null,
              completedRepetitions: done
                ? single
                  ? Math.max(1, (it.targetRepetitions ?? 2) - 2)
                  : it.targetRepetitions
                : null,
              durationSeconds: done ? it.targetDurationSeconds : null,
              completionStatus: single
                ? 'PARTIAL'
                : done
                  ? 'COMPLETED'
                  : 'SKIPPED',
              source: 'MANUAL',
              recordedAt: endedAt,
              clientRequestId: `seed-${session.id}-${k}`,
            };
            return perf;
          }),
        });
      }
    });
  }

  // ── 치료사 평가 · 목표 · 자기보고 · 피드백 (고정 ID, 최초 1회 생성) ───────────────
  const yesterday = addDays(today, -1);
  const A = {
    org: ids.orgA,
    patient: ids.patient(11),
    therapist: ids.therapist(2),
  };
  const B = {
    org: ids.orgB,
    patient: ids.patient(21),
    therapist: ids.therapist(4),
  };
  await prisma.clinicalAssessment.upsert({
    where: { id: RID.clinical(1) },
    update: {},
    create: {
      id: RID.clinical(1),
      organizationId: A.org,
      patientId: A.patient,
      therapistId: A.therapist,
      assessmentType: 'INITIAL',
      status: 'FINALIZED',
      assessedAt: toDbDate(addDays(today, -21)),
      patientReportedComplaint:
        '[DEMO] 계단을 오를 때 무릎 앞쪽이 불편하다고 말함(가상 진술)',
      observedMovement:
        '[DEMO] 의자에서 일어설 때 양손 지지를 사용함(치료사 관찰, 가상)',
      functionalGoal: '[DEMO] 손 지지 없이 의자에서 일어서기',
      therapistNote: '[DEMO] 내부 메모 — 환자 화면에 표시되지 않음',
      visibility: 'PATIENT_VISIBLE',
      finalizedAt: day(addDays(today, -21), '03:00'),
    },
  });
  await prisma.clinicalAssessment.upsert({
    where: { id: RID.clinical(2) },
    update: {},
    create: {
      id: RID.clinical(2),
      organizationId: A.org,
      patientId: A.patient,
      therapistId: A.therapist,
      assessmentType: 'FOLLOW_UP',
      status: 'DRAFT',
      assessedAt: toDbDate(yesterday),
      observedMovement: '[DEMO] 작성 중인 경과 평가(가상)',
      visibility: 'INTERNAL',
    },
  });
  await prisma.clinicalAssessment.upsert({
    where: { id: RID.clinical(3) },
    update: {},
    create: {
      id: RID.clinical(3),
      organizationId: B.org,
      patientId: B.patient,
      therapistId: B.therapist,
      assessmentType: 'INITIAL',
      status: 'FINALIZED',
      assessedAt: toDbDate(addDays(today, -21)),
      observedMovement: '[DEMO] 기관 B 환자 초기 평가(가상)',
      visibility: 'INTERNAL',
      finalizedAt: day(addDays(today, -21), '03:00'),
    },
  });
  const goals: Array<
    [
      number,
      typeof A,
      string,
      'IN_PROGRESS' | 'NOT_STARTED',
      'PATIENT_VISIBLE' | 'INTERNAL',
      number | null,
    ]
  > = [
    [
      1,
      A,
      '[DEMO] 손 지지 없이 의자에서 일어서기',
      'IN_PROGRESS',
      'PATIENT_VISIBLE',
      1,
    ],
    [
      2,
      A,
      '[DEMO] 계단 10개 쉬지 않고 오르기',
      'NOT_STARTED',
      'PATIENT_VISIBLE',
      null,
    ],
    [
      3,
      A,
      '[DEMO] 내부 검토용 목표(환자 비공개)',
      'NOT_STARTED',
      'INTERNAL',
      null,
    ],
    [4, B, '[DEMO] 기관 B 환자 목표', 'IN_PROGRESS', 'PATIENT_VISIBLE', 5],
  ];
  for (const [n, who, title, status, visibility, plan] of goals) {
    await prisma.rehabGoal.upsert({
      where: { id: RID.goal(n) },
      update: {},
      create: {
        id: RID.goal(n),
        organizationId: who.org,
        patientId: who.patient,
        therapistId: who.therapist,
        rehabPlanId: plan ? ids.plan(plan) : null,
        title,
        status,
        visibility,
        targetDate: toDbDate(addDays(today, 30)),
      },
    });
  }
  const checkIns: Array<
    [number, typeof A, number, number, string | null, boolean, string]
  > = [
    [
      1,
      A,
      2,
      2,
      '[DEMO] 운동 후 가벼운 뻐근함(가상 자기보고)',
      false,
      addDays(today, -3),
    ],
    [
      2,
      A,
      5,
      3,
      '[DEMO] 오늘은 무릎이 평소보다 불편했어요(가상)',
      true,
      yesterday,
    ],
    [3, B, 1, 2, null, false, yesterday],
  ];
  for (const [n, who, discomfort, difficulty, note, review, d] of checkIns) {
    await prisma.patientCheckIn.upsert({
      where: { id: RID.checkIn(n) },
      update: {},
      create: {
        id: RID.checkIn(n),
        organizationId: who.org,
        patientId: who.patient,
        discomfortScore: discomfort,
        perceivedDifficulty: difficulty,
        conditionNote: note,
        requestsTherapistReview: review,
        recordedAt: day(d, '02:00'),
        clientRequestId: `seed-checkin-${n}`,
      },
    });
  }
  const feedback: Array<
    [
      number,
      typeof A,
      string,
      'INTERNAL' | 'PATIENT_VISIBLE',
      'DRAFT' | 'PUBLISHED',
    ]
  > = [
    [
      1,
      A,
      '[DEMO] 지난주 운동을 꾸준히 기록해 주셨어요. 불편감이 있으면 언제든 중단하고 알려주세요.',
      'PATIENT_VISIBLE',
      'PUBLISHED',
    ],
    [
      2,
      A,
      '[DEMO] 내부 기록: 다음 내원 시 일어서기 동작 재확인(환자 비공개)',
      'INTERNAL',
      'DRAFT',
    ],
    [3, B, '[DEMO] 기관 B 환자 공개 피드백', 'PATIENT_VISIBLE', 'PUBLISHED'],
  ];
  for (const [n, who, content, visibility, status] of feedback) {
    await prisma.therapistFeedback.upsert({
      where: { id: RID.feedback(n) },
      update: {},
      create: {
        id: RID.feedback(n),
        organizationId: who.org,
        patientId: who.patient,
        therapistId: who.therapist,
        content,
        visibility,
        status,
        publishedAt:
          status === 'PUBLISHED' ? day(addDays(today, -2), '05:00') : null,
      },
    });
  }

  const counts = await Promise.all([
    prisma.exercise.count({ where: { code: { startsWith: 'DEMO_' } } }),
    prisma.rehabPlanTemplate.count(),
    prisma.rehabPlanVersion.count(),
    prisma.exerciseSchedule.count(),
    prisma.exerciseSession.count(),
    prisma.exercisePerformance.count(),
    prisma.clinicalAssessment.count(),
    prisma.rehabGoal.count(),
    prisma.patientCheckIn.count(),
    prisma.therapistFeedback.count(),
  ]);
  return {
    exercises: counts[0],
    rehabPlanTemplates: counts[1],
    rehabPlanVersions: counts[2],
    exerciseSchedules: counts[3],
    exerciseSessions: counts[4],
    exercisePerformances: counts[5],
    clinicalAssessments: counts[6],
    rehabGoals: counts[7],
    patientCheckIns: counts[8],
    therapistFeedback: counts[9],
  };
}
