import { type AdminAiJobAnalytics, type AdminOperationsAnalytics, type AgentResultAnalytics, type AnalyticsTimelinePage, type ConsultationAnalytics, type DataQualityAnalytics, type ExerciseAnalytics, type ExerciseMotionAnalysisOutput, type GaitAnalytics, type MeasurementAnalytics, type MetricDetailAnalytics, metricsOf, type MotionAnalytics, type PatientAnalyticsOverview, type PeriodComparisonAnalytics, type PostureAnalysisOutput, resolvePeriod, type TherapistAnalyticsOverview } from '@remove/shared-types';
import { AnalyticsService } from '../../src/analytics/analytics.service.js';
import { compareExercise } from '../../src/exercise-analysis/exercise-analysis.service.js';
import { compareGait } from '../../src/gait-analysis/gait-analysis.service.js';
import { comparePosture } from '../../src/posture-results/posture-results.service.js';
import { type AgentApp, createAgentApp, daysAgo, get, reanalyse, setAgentEnv, simpleScript, work, world, type World } from './helpers.js';

/** 기대값은 모두 손으로 계산한 상수다. 통계 코드로 만들지 않는다. */
let t: AgentApp;
let w: World;
let base: string;
const T = 'SHOULDER_TILT_DEG';
const ids: Record<string, string> = {};

beforeAll(async () => {
  setAgentEnv();
  t = await createAgentApp();
  w = await world(t);
  base = `/patients/${w.m.p1.patientId}/analytics`;
  const r = w.records.p1;
  // 정면 자세 확정 4건(4, 2, 9, 1) + 값 없음 1건
  ids.first = (await r.posture(daysAgo(25), { [T]: 4 })).id;
  await r.posture(daysAgo(20), { [T]: 2 });
  await r.posture(daysAgo(15), { [T]: 9 });
  await r.posture(daysAgo(12), { [T]: null });
  ids.last = (await r.posture(daysAgo(10), { [T]: 1 })).id;
  // 통계에 들어가면 안 되는 것: 검토 전, 검토 제외, 다른 방향, 품질 부족, 30일 밖, 다른 환자
  await r.posture(daysAgo(9), { [T]: 100 }, { review: null });
  await r.posture(daysAgo(8), { [T]: 200 }, { review: 'REJECTED' });
  await r.posture(daysAgo(7), {}, { view: 'LEFT_SIDE' });
  await r.posture(daysAgo(6), { [T]: 300 }, { quality: 'INSUFFICIENT_DATA' });
  await r.posture(daysAgo(45), { [T]: 6 });
  await r.posture(daysAgo(40), { [T]: 8 });
  await w.records.p2.posture(daysAgo(5), { [T]: 999 });
  // 같은 세션을 다시 분석(검토 전) → 세션은 한 번, 값은 검토한 결과
  await reanalyse(t.prisma, ids.last, (d) => ((d as unknown as PostureAnalysisOutput).metrics.find((m) => m.code === T)!.value = 50));
});
afterAll(() => t.app.close());

const front = (v: MeasurementAnalytics, metricId = T) => v.series.find((s) => s.metricId === metricId && s.group.captureView === 'FRONT')!;

describe('자세 통계', () => {
  it('세션 대표값의 요약이 손으로 계산한 값과 같고, 검토 전·제외·품질 부족·다른 방향은 섞지 않는다', async () => {
    const v = await get<MeasurementAnalytics>(w.c.lead, `${base}/posture?period=LAST_30_DAYS`);
    const s = front(v);
    // [1, 2, 4, 9]: 중앙값 3, Q1 1.75, Q3 5.25, |x−3| = [2, 1, 1, 6] → MAD 1.5
    expect(s.aggregate).toMatchObject({ sessions: 4, median: 3, min: 1, max: 9, q1: 1.75, q3: 5.25, iqr: 3.5, mad: 1.5, latest: 1 });
    expect(s.points.map((p) => p.value)).toEqual([4, 2, 9, null, 1, null]);
    expect(s.points.map((p) => p.quality).at(-1)).toBe('INSUFFICIENT');
    expect(s.points.at(-2)).toMatchObject({ sourceId: ids.last, measuredAt: daysAgo(10).toISOString(), unit: 'deg', review: 'REVIEWED' });
    expect(s.aggregate.missing).toBe(2);
    // 직전 값 9 → 1. 부호가 있는 각도라 변화율은 계산하지 않는다
    expect(s.change).toMatchObject({ status: 'COMPARABLE', previous: 9, current: 1, delta: -8, percent: null });
    // 확정 6(정면 5 + 측면 1), 검토 전 1, 제외 1, 품질 부족 1
    expect(v.counts).toEqual({ sessions: 9, confirmed: 6, pendingReview: 1, rejected: 1, limitedQuality: 0, insufficientQuality: 1 });
    expect(new Set(v.series.map((x) => x.group.captureView))).toEqual(new Set(['FRONT', 'LEFT_SIDE']));
  });
  it('검토 전 결과는 요청할 때만 상태를 붙여 보여 주고, 제외한 결과는 보여 주지 않는다', async () => {
    const s = front(await get<MeasurementAnalytics>(w.c.lead, `${base}/posture?period=LAST_30_DAYS&includeUnreviewed=true`));
    expect(s.points.filter((p) => p.review === 'NOT_REVIEWED').map((p) => p.value)).toEqual([100]);
    expect(s.points.some((p) => p.value === 200)).toBe(false);
  });
  it('주별 구간은 월요일에 시작하고, 기록이 없는 구간은 0이 아니라 null이다', async () => {
    const v = await get<MetricDetailAnalytics>(w.c.lead, `${base}/metrics/${T}?period=LAST_30_DAYS&bucket=WEEK`);
    const s = v.series.find((x) => x.group.captureView === 'FRONT')!;
    expect(s.buckets.every((b) => new Date(`${b.bucket}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
    expect(s.buckets.reduce((a, b) => a + b.count, 0)).toBe(4);
    const day = await get<MetricDetailAnalytics>(w.c.lead, `${base}/metrics/${T}?period=LAST_30_DAYS&bucket=DAY`);
    const days = day.series.find((x) => x.group.captureView === 'FRONT')!.buckets;
    expect(days).toHaveLength(30);
    expect(days.filter((b) => b.count === 0).every((b) => b.median === null && b.min === null)).toBe(true);
    expect(days.filter((b) => b.count).map((b) => b.median)).toEqual([4, 2, 9, 1]);
  });
  it('앞 기간과 비교: 중앙값 7 → 3, 차이 −4', async () => {
    const v = await get<PeriodComparisonAnalytics>(w.c.lead, `${base}/compare?metricId=${T}&period=LAST_30_DAYS`);
    const g = v.groups.find((x) => x.group.captureView === 'FRONT')!;
    expect(g.previous).toMatchObject({ sessions: 2, median: 7 });
    expect(g.comparison).toMatchObject({ status: 'COMPARABLE', previous: 7, current: 3, delta: -4, percent: null });
    const side = await get<PeriodComparisonAnalytics>(w.c.lead, `${base}/compare?metricId=${T}&period=LAST_7_DAYS`);
    expect(side.groups.filter((x) => x.comparison.delta !== null)).toEqual([]);
  });
  it('세션이 하나면 퍼짐을 말하지 않는다', async () => {
    const day = new Date(daysAgo(10).getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
    const s = front(await get<MeasurementAnalytics>(w.c.lead, `${base}/posture?period=CUSTOM&from=${day}&to=${day}`));
    expect(s.aggregate).toMatchObject({ sessions: 1, median: 1, iqr: null, mad: null, q1: null });
    expect(s.change).toMatchObject({ status: 'NOT_COMPARABLE', reasons: ['NO_BASELINE'], delta: null });
  });
  it('기간 경계는 기관 시간대 자정이고 끝은 포함하지 않는다', async () => {
    const at = (iso: string) => w.records.b.posture(new Date(iso), { [T]: 1 });
    await at('2026-02-28T14:59:59.999Z'); // 서울 2월 28일 23:59:59.999
    await at('2026-02-28T15:00:00.000Z'); // 서울 3월 1일 00:00
    await at('2026-03-31T14:59:59.999Z'); // 서울 3월 31일
    await at('2026-03-31T15:00:00.000Z'); // 서울 4월 1일
    const v = await get<MeasurementAnalytics>(w.c.bLead, `/patients/${w.m.bPatient.patientId}/analytics/posture?period=CUSTOM&from=2026-03-01&to=2026-03-31`);
    expect(v.period).toMatchObject({ start: '2026-02-28T15:00:00.000Z', end: '2026-03-31T15:00:00.000Z' });
    expect(v.counts.sessions).toBe(2);
  });
});

describe('기존 비교 화면과 같은 값', () => {
  it('자세·동작·보행 모든 지표의 값이 기존 비교 함수가 읽는 값과 같다', async () => {
    const r = w.records.p2;
    const made = {
      POSTURE: await r.posture(daysAgo(4), { [T]: 3.25 }),
      MOTION: await r.motion(daysAgo(4), { repetitions: 7, maximumAngle: 131.5 }),
      GAIT: await r.gait(daysAgo(4), { cadence: 101.5, steps: 13 }),
    };
    const old = {
      POSTURE: comparePosture(made.POSTURE.details as never, made.POSTURE.details as never, '', '', '', '').metrics,
      MOTION: compareExercise(made.MOTION.details as unknown as ExerciseMotionAnalysisOutput, made.MOTION.details as unknown as ExerciseMotionAnalysisOutput, '', '', '', '').metrics,
      GAIT: compareGait(made.GAIT.details as never, made.GAIT.details as never, '', '', '', '').metrics,
    };
    for (const source of ['POSTURE', 'MOTION', 'GAIT'] as const) {
      const v = await get<MeasurementAnalytics>(w.c.other, `/patients/${w.m.p2.patientId}/analytics/${source.toLowerCase()}?period=LAST_7_DAYS`);
      let compared = 0;
      for (const m of metricsOf(source)) {
        const before = old[source].find((x) => x.code === m.metricId);
        const point = v.series.find((s) => s.metricId === m.metricId)?.points.find((p) => p.sourceId === made[source].id);
        if (!before || !point) continue;
        compared += 1;
        expect([m.metricId, m.unit, point.value]).toEqual([m.metricId, before.unit, before.currentValue]);
      }
      expect(compared).toBeGreaterThanOrEqual(source === 'POSTURE' ? 4 : metricsOf(source).length);
    }
  });
});

describe('동작·보행', () => {
  it('운동·측면이 다르면 나누고, 반복 횟수는 중앙값을 만들지 않으며, 실험용 분류와 실시간 결과는 따로 센다', async () => {
    const r = w.records.p1;
    await r.motion(daysAgo(6), { repetitions: 8, side: 'LEFT' });
    await r.motion(daysAgo(3), { repetitions: 12, side: 'LEFT' });
    await r.motion(daysAgo(2), { repetitions: 5, side: 'RIGHT' });
    await r.classification(daysAgo(2));
    const v = await get<MotionAnalytics>(w.c.lead, `${base}/motion?period=LAST_7_DAYS`);
    const reps = v.series.filter((s) => s.metricId === 'REPETITION_COUNT');
    expect(reps.map((s) => [s.group.bodySide, s.aggregate.sessions, s.aggregate.median, s.aggregate.latest, s.aggregate.max])).toEqual(expect.arrayContaining([['LEFT', 2, null, 12, 12], ['RIGHT', 1, null, 5, 5]]));
    expect(v.counts.sessions).toBe(3);
    expect(v.experimental).toEqual({ total: 1, therapistConfirmed: 0, byType: [{ exerciseType: 'ELBOW_FLEXION_EXTENSION', count: 1 }] });
    expect(v.live).toEqual({ total: 0, provisionalOnly: 0 });
  });
  it('분당 걸음 수 80 → 100은 +20, 25%이고 거리·속도 지표는 없다', async () => {
    await w.records.p1.gait(daysAgo(6), { cadence: 80 });
    await w.records.p1.gait(daysAgo(3), { cadence: 100 });
    await w.records.p1.gait(daysAgo(2), { cadence: 60, mode: 'TREADMILL' });
    const v = await get<GaitAnalytics>(w.c.lead, `${base}/gait?period=LAST_7_DAYS`);
    const s = v.series.find((x) => x.metricId === 'CADENCE_STEPS_PER_MIN' && x.aggregate.sessions === 2)!;
    expect(s.change).toMatchObject({ delta: 20, percent: 25 });
    expect(s.aggregate.median).toBe(90);
    expect(JSON.stringify(v.metrics)).not.toMatch(/SPEED|DISTANCE|속도|거리/);
    expect(v.cycle === null || v.cycle.sides[0]!.median.length > 10).toBe(true);
  });
});

describe('운동·상담·Copilot', () => {
  it('이행률: 완료 2 / 대상 4 = 50%. 취소·앞으로의 일정은 빼고, 기존 진행 현황과 같다', async () => {
    const r = w.records.p1;
    const plan = await r.plan(daysAgo(20), '계획');
    await r.session(plan, daysAgo(5), 10);
    await r.session(plan, daysAgo(4), 12);
    const at = (d: number) => new Date(`${new Date(daysAgo(d).getTime() + 9 * 3_600_000).toISOString().slice(0, 10)}T00:00:00Z`);
    const schedule = (d: number, status: string) =>
      t.prisma.exerciseSchedule.create({ data: { organizationId: w.a.id, patientId: w.m.p1.patientId!, rehabPlanId: plan.id, rehabPlanVersionId: plan.versionId, scheduledDate: at(d), timezone: 'Asia/Seoul', status: status as never, ...(status === 'CANCELLED' ? { cancelledAt: new Date() } : {}), ...(status === 'SKIPPED' ? { skippedAt: new Date(), skipReason: 'OTHER' } : {}) } as never });
    await schedule(3, 'SCHEDULED');
    await schedule(2, 'SKIPPED');
    await schedule(1, 'CANCELLED');
    await schedule(-3, 'SCHEDULED');
    const v = await get<ExerciseAnalytics>(w.c.lead, `${base}/exercise?period=LAST_7_DAYS`);
    expect(v).toMatchObject({ completionRate: 50, counts: { eligible: 4, completed: 2, skipped: 1, missed: 1, cancelled: 1 }, sessions: 2, activeDays: 2 });
    expect(v.buckets.reduce((a, b) => a + b.eligible, 0)).toBe(4);
    expect(v.byExercise).toEqual([expect.objectContaining({ performances: 2, completed: 2 })]);
    const p = await get<{ adherence: { completionRate: number; eligibleCount: number } }>(w.c.lead, `/patients/${w.m.p1.patientId}/progress?from=${v.period.from}&to=${v.period.to}`);
    expect(JSON.stringify(p)).toContain('"completionRate":50');
    const none = await get<ExerciseAnalytics>(w.c.other, `/patients/${w.m.p2.patientId}/analytics/exercise`);
    expect(none.completionRate).toBeNull();
  });
  it('승인한 일지만 확정으로 센다. 본문은 나오지 않는다', async () => {
    const r = w.records.p1;
    await r.consultation(daysAgo(6), { lines: [['PATIENT', '비밀 문장']], note: { subjective: ['비밀 문장'] } });
    await r.consultation(daysAgo(5), { note: { subjective: ['비밀 문장'] }, approved: false });
    await r.consultation(daysAgo(4), { lines: [['PATIENT', '비밀 문장']], finalized: false });
    const v = await get<ConsultationAnalytics>(w.c.lead, `${base}/consultations?period=LAST_7_DAYS`);
    expect(v).toMatchObject({ consultations: { total: 3, completed: 3 }, transcripts: { confirmed: 1, inReview: 1 }, notes: { confirmed: 1, draft: 1, inReview: 0 } });
    expect(v.buckets.reduce((a, b) => a + b.confirmedNotes, 0)).toBe(1);
    expect(JSON.stringify(v)).not.toContain('비밀');
  });
  it('검토 대기는 승인이 아니고, 다른 사람의 요청은 세지 않는다', async () => {
    await w.f.assign(w.a.id, w.m.other.therapistId!, w.m.p1.patientId!);
    t.ai.script = simpleScript([['get_patient_record_summary']], { review: true });
    for (const who of [w.c.lead, w.c.other]) {
      const runId = await w.start(who, w.m.p1.patientId, '다음 상담에서 볼 자세 기록을 정리해 줘.');
      await work(t, runId);
      expect((await t.prisma.agentRun.findUniqueOrThrow({ where: { id: runId } })).status).toBe('WAITING_FOR_REVIEW');
    }
    const v = await get<AgentResultAnalytics>(w.c.lead, `${base}/agent-results?period=LAST_7_DAYS`);
    expect(v).toMatchObject({ total: 1, waitingReview: 1, approved: 0, answered: 0 });
    expect(JSON.stringify(v)).not.toContain('정리해 줘');
  });
});

describe('개요·타임라인·품질·운영', () => {
  it('개요의 숫자는 각 탭의 숫자와 같다', async () => {
    const q = '?period=LAST_30_DAYS';
    const o = await get<PatientAnalyticsOverview>(w.c.lead, `${base}/overview${q}`);
    for (const k of ['POSTURE', 'MOTION', 'GAIT'] as const) expect(o.counts[k]).toEqual((await get<MeasurementAnalytics>(w.c.lead, `${base}/${k.toLowerCase()}${q}`)).counts);
    const e = await get<ExerciseAnalytics>(w.c.lead, `${base}/exercise${q}`);
    expect(o.exercise).toEqual({ completionRate: e.completionRate, eligible: e.counts.eligible, completed: e.counts.completed, sessions: e.sessions });
    expect(o.coverage.buckets.reduce((a, b) => a + b.posture, 0)).toBe(o.counts.POSTURE.sessions);
    const all = await get<TherapistAnalyticsOverview>(w.c.lead, `/analytics/therapist/overview${q}`);
    expect(all).toMatchObject({ assignedPatients: 1, patientsWithRecords: 1, activePlans: 1, exerciseSessions: 2, consultations: 3, confirmedNotes: 1, copilotWaitingReview: 1, measurements: o.counts });
    expect(all.recentPatients[0]!.lastRecordAt).toBe(o.lastRecordAt);
  });
  it('타임라인은 시각이 같아도 빠지거나 겹치지 않고 이어진다', async () => {
    const at = daysAgo(11);
    for (let i = 0; i < 5; i += 1) await w.records.p1.consultation(at, {});
    const whole = await get<AnalyticsTimelinePage>(w.c.lead, `${base}/timeline?period=ALL&limit=50`);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: AnalyticsTimelinePage = await get(w.c.lead, `${base}/timeline?period=ALL&limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(whole.items.map((i) => i.id));
    expect(new Set(seen).size).toBe(seen.length);
    expect([...whole.items].map((i) => i.occurredAt)).toEqual(whole.items.map((i) => i.occurredAt).toSorted().toReversed());
    expect(new Set(whole.items.map((i) => i.type))).toEqual(new Set(['POSTURE_RESULT', 'MOTION_RESULT', 'GAIT_RESULT', 'EXERCISE_SESSION', 'CONSULTATION', 'NOTE_CONFIRMED', 'PLAN_STARTED']));
  });
  it('품질 화면은 값을 못 만든 지표와 세션 수를 보여 주고 점수를 만들지 않는다', async () => {
    const v = await get<DataQualityAnalytics>(w.c.lead, `${base}/data-quality?period=LAST_30_DAYS`);
    const p = v.sources.find((s) => s.source === 'POSTURE')!;
    expect(p.missingMetrics.find((m) => m.metricId === T)).toMatchObject({ sessions: 2 });
    expect(p).toMatchObject({ groups: 2, counts: { insufficientQuality: 1 } });
    expect(JSON.stringify(v)).not.toMatch(/score/i);
  });
  it('운영 통계: 실패율의 분모는 성공 + 실패이고, 재지 않은 시간은 null이다', async () => {
    const fail = (status: string) => t.prisma.aIJob.create({ data: { organizationId: w.b.id, requestedByUserId: w.m.bLead.user.id, requestedByMembershipId: w.m.bLead.membershipId, jobType: 'PIPELINE_CHECK', status, idempotencyKey: `f-${Math.random()}`, errorCode: status === 'FAILED' ? 'TEST_ERROR' : null, finishedAt: new Date(), cancelledAt: status === 'CANCELLED' ? new Date() : null } as never });
    await fail('FAILED');
    await fail('CANCELLED');
    const adminB = await w.f.member(w.b.id, 'ADMIN');
    const { as } = await import('../pose/helpers.js');
    const c = await as(t, adminB.email);
    const v = await get<AdminOperationsAnalytics>(c, '/admin/analytics/operations?period=ALL');
    // B 기관: 자세 분석 성공 4, 실패 1, 취소 1 → 1/5 = 20%
    expect(v).toMatchObject({ jobs: { total: 6, succeeded: 4, failed: 1, cancelled: 1, open: 0 }, failureRate: 20, processing: { samples: 4, p50Ms: 100, p95Ms: 100 } });
    const j = await get<AdminAiJobAnalytics>(c, '/admin/analytics/ai-jobs?period=ALL');
    expect(j.types.find((x) => x.jobType === 'PIPELINE_CHECK')).toMatchObject({ failureRate: 100, processing: { samples: 0, p50Ms: null, p95Ms: null } });
    expect(j.errors).toEqual([{ jobType: 'PIPELINE_CHECK', code: 'TEST_ERROR', count: 1 }]);
    await get(c, '/admin/analytics/model-status?period=ALL');
  });
});

describe('리포트 입력(STEP 19)', () => {
  it('화면과 같은 숫자이고 승인한 기록만 담는다', async () => {
    const period = resolvePeriod({ period: 'LAST_30_DAYS' }, new Date(), 'Asia/Seoul');
    const input = await t.prisma.$transaction(
      (tx) => t.app.get(AnalyticsService).reportInput(tx, { organizationId: w.a.id, patientId: w.m.p1.patientId!, therapistId: w.m.lead.therapistId!, membershipId: w.m.lead.membershipId }, period, ['POSTURE', 'MOTION', 'GAIT', 'EXERCISE', 'CONSULTATION', 'COPILOT']),
      { isolationLevel: 'RepeatableRead' },
    );
    const screen = await get<MeasurementAnalytics>(w.c.lead, `${base}/posture?period=LAST_30_DAYS`);
    const s = front(screen);
    expect(input.aggregateMetrics.find((m) => m.metricId === T && m.groupKey === s.group.key)!.aggregate).toEqual(s.aggregate);
    expect(input.timeSeries.find((m) => m.metricId === T && m.groupKey === s.group.key)!.points).toEqual(s.points);
    expect(input.reviewedRecords.confirmedNotes).toBe(1);
    expect(input.timeSeries.flatMap((x) => x.points).every((p) => p.review === 'REVIEWED')).toBe(true);
    expect(input.limitations).toContain('CAMERA_ROLL_UNVERIFIED');
  });
});
