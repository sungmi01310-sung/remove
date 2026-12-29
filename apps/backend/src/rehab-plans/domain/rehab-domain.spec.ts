import { addDays, dateInTimeZone, isDateOnly, isoWeekday } from '../../common/time/dates.js';
import { computeAdherence, dailyActivity, scheduleOutcome, type ScheduleFact } from './adherence.js';
import { normalizePlanExerciseInputs } from './plan-inputs.js';
import { RehabPlanStatePolicy } from './rehab-plan-state.policy.js';
import { itemsForDate, scheduleDates } from './schedule-generator.js';

describe('RehabPlanStatePolicy', () => {
  it.each([
    ['DRAFT', 'activate', 'ACTIVE'],
    ['DRAFT', 'cancel', 'CANCELLED'],
    ['ACTIVE', 'pause', 'PAUSED'],
    ['ACTIVE', 'complete', 'COMPLETED'],
    ['ACTIVE', 'cancel', 'CANCELLED'],
    ['PAUSED', 'resume', 'ACTIVE'],
    ['PAUSED', 'complete', 'COMPLETED'],
    ['PAUSED', 'cancel', 'CANCELLED'],
  ] as const)('%s --%s--> %s', (from, action, to) => {
    expect(RehabPlanStatePolicy.next(from, action)).toBe(to);
  });

  it.each([
    ['DRAFT', 'pause'],
    ['DRAFT', 'complete'],
    ['ACTIVE', 'activate'],
    ['ACTIVE', 'resume'],
    ['PAUSED', 'pause'],
    ['COMPLETED', 'activate'],
    ['CANCELLED', 'resume'],
    ['SUPERSEDED', 'activate'],
  ] as const)('%s --%s--> 거부(REHAB_PLAN_INVALID_TRANSITION)', (from, action) => {
    expect(() => RehabPlanStatePolicy.next(from, action)).toThrow(expect.objectContaining({ code: 'REHAB_PLAN_INVALID_TRANSITION' }));
  });

  it('종료 상태는 편집 불가·허용 전환 없음', () => {
    expect(RehabPlanStatePolicy.isEditable('COMPLETED')).toBe(false);
    expect(RehabPlanStatePolicy.allowedActions('CANCELLED')).toEqual([]);
    expect(RehabPlanStatePolicy.allowedActions('DRAFT').sort()).toEqual(['activate', 'cancel']);
  });
});

describe('날짜·시간대', () => {
  it('UTC 15:00 이후는 KST 다음 날(날짜 경계)', () => {
    expect(dateInTimeZone(new Date('2027-01-12T14:59:59Z'), 'Asia/Seoul')).toBe('2027-01-12');
    expect(dateInTimeZone(new Date('2027-01-12T15:00:00Z'), 'Asia/Seoul')).toBe('2027-01-13');
    expect(dateInTimeZone(new Date('2027-01-12T15:30:00Z'), 'UTC')).toBe('2027-01-12');
  });
  it('달력 날짜 검증·요일·월말 계산', () => {
    expect(isDateOnly('2027-02-29')).toBe(false);
    expect(isDateOnly('2028-02-29')).toBe(true);
    expect(isoWeekday('2027-01-13')).toBe(3);
    expect(isoWeekday('2027-01-17')).toBe(7);
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
  });
});

describe('일정 생성 규칙', () => {
  it('요일 합집합으로 날짜당 1건, fromDate 이전은 생성하지 않음', () => {
    const items = [{ scheduleDays: [1, 3] }, { scheduleDays: [3, 5] }];
    expect(scheduleDates('2027-01-11', '2027-01-17', items)).toEqual(['2027-01-11', '2027-01-13', '2027-01-15']);
    expect(scheduleDates('2027-01-11', '2027-01-17', items, '2027-01-13')).toEqual(['2027-01-13', '2027-01-15']);
    expect(scheduleDates('2027-01-11', '2027-01-12', items, '2027-01-13')).toEqual([]);
    expect(itemsForDate(items, '2027-01-15')).toEqual([{ scheduleDays: [3, 5] }]);
  });
});

describe('운동 이행률(adherence) — 의학적 회복률 아님', () => {
  const f = (d: string, status: ScheduleFact['status'], count?: number): ScheduleFact => ({ scheduledDate: d, status, count });
  it('예시: 예정 10(완료 7, 부분 1, 건너뜀 2) → 70%', () => {
    const facts = [...Array(7).fill(0).map((_, i) => f(`2027-01-0${i + 1}`, 'COMPLETED')), f('2027-01-08', 'PARTIALLY_COMPLETED'), f('2027-01-09', 'SKIPPED'), f('2027-01-09', 'SKIPPED')];
    const a = computeAdherence(facts, '2027-01-01', '2027-01-12', '2027-01-12', 'Asia/Seoul');
    expect(a).toEqual(expect.objectContaining({ scheduledCount: 10, eligibleCount: 10, completedCount: 7, partialCount: 1, skippedCount: 2, completionRate: 70, partialRate: 10 }));
  });
  it('미래·취소 제외, 오늘 미수행은 대기(pendingToday), 지난 SCHEDULED는 미수행', () => {
    const a = computeAdherence([f('2027-01-10', 'SCHEDULED'), f('2027-01-11', 'IN_PROGRESS'), f('2027-01-12', 'SCHEDULED'), f('2027-01-13', 'SCHEDULED'), f('2027-01-09', 'CANCELLED'), f('2027-01-12', 'COMPLETED')], '2027-01-01', '2027-01-31', '2027-01-12', 'UTC');
    expect(a).toEqual(expect.objectContaining({ missedCount: 2, pendingTodayCount: 1, upcomingCount: 1, cancelledCount: 1, completedCount: 1, eligibleCount: 3, completionRate: 33.3 }));
  });
  it('분모 0 → null·INSUFFICIENT_DATA, 기간 밖 제외, groupBy count 가중', () => {
    expect(computeAdherence([f('2027-02-01', 'COMPLETED')], '2027-01-01', '2027-01-31', '2027-01-15', 'UTC')).toEqual(expect.objectContaining({ completionRate: null, dataStatus: 'INSUFFICIENT_DATA' }));
    expect(computeAdherence([f('2027-01-02', 'COMPLETED', 3), f('2027-01-02', 'SKIPPED', 1)], '2027-01-01', '2027-01-31', '2027-01-15', 'UTC').completionRate).toBe(75);
  });
  it('일별 집계: 미래 미결 일정은 missed가 아님', () => {
    const d = dailyActivity([f('2027-01-10', 'SCHEDULED'), f('2027-01-12', 'SCHEDULED')], '2027-01-10', '2027-01-12', '2027-01-11');
    expect(d.map((p) => p.missed)).toEqual([1, 0, 0]);
  });
  it('세션 결과: 전부 완료 → COMPLETED, 일부 → PARTIALLY_COMPLETED, 없음 → NONE', () => {
    expect(scheduleOutcome(['a', 'b'], [{ rehabPlanItemId: 'a', completionStatus: 'COMPLETED' }, { rehabPlanItemId: 'b', completionStatus: 'COMPLETED' }])).toBe('COMPLETED');
    expect(scheduleOutcome(['a', 'b'], [{ rehabPlanItemId: 'a', completionStatus: 'COMPLETED' }, { rehabPlanItemId: 'b', completionStatus: 'SKIPPED' }])).toBe('PARTIALLY_COMPLETED');
    expect(scheduleOutcome(['a'], [{ rehabPlanItemId: 'a', completionStatus: 'SKIPPED' }])).toBe('NONE');
    expect(scheduleOutcome(['a'], [{ rehabPlanItemId: 'x', completionStatus: 'COMPLETED' }])).toBe('NONE');
  });
});

describe('계획 항목 정규화', () => {
  it('orderIndex 정렬·재번호, 목표 유형 추론, 일관성 오류', () => {
    const r = normalizePlanExerciseInputs([
      { exerciseVersionId: 'b', orderIndex: 5, targetDurationSeconds: 30 },
      { exerciseVersionId: 'a', orderIndex: 1, targetRepetitions: 10 },
      { exerciseVersionId: 'c' },
    ]);
    expect(r.map((x) => [x.exerciseVersionId, x.targetType])).toEqual([['a', 'REPETITION'], ['c', 'MANUAL'], ['b', 'DURATION']]);
    expect(r[1]!.scheduleDays).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(() => normalizePlanExerciseInputs([{ exerciseVersionId: 'a', targetType: 'REPETITION' }])).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
    expect(() => normalizePlanExerciseInputs([{ itemId: 'x', exerciseVersionId: 'a' }, { itemId: 'x', exerciseVersionId: 'b' }])).toThrow();
  });
});
