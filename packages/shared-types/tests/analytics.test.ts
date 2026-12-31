import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANALYTICS_METRICS, AnalyticsPeriodError, analyticsContractErrors, autoBucket, bucketStart, listBuckets, localDate, metricsOf, minMaxDownsample, nextBucket, POSTURE_METRIC_DEFINITIONS, previousPeriod, resolvePeriod, startOfLocalDate,
} from '../src/index.js';

const SEOUL = 'Asia/Seoul';
const at = (s: string) => new Date(s);
const reason = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof AnalyticsPeriodError) return `${e.field}:${e.reason}`;
    throw e;
  }
  return null;
};

describe('기간 계산', () => {
  it('최근 7일은 오늘을 포함한 달력 날짜 7일이고 끝은 포함하지 않는다', () => {
    const p = resolvePeriod({ period: 'LAST_7_DAYS' }, at('2027-01-10T03:00:00Z'));
    expect(p).toMatchObject({ from: '2027-01-04', to: '2027-01-10', start: '2027-01-03T15:00:00.000Z', end: '2027-01-10T15:00:00.000Z', timezone: SEOUL });
  });
  it('한국 자정 앞뒤로 오늘이 바뀐다', () => {
    expect(resolvePeriod({ period: 'TODAY' }, at('2027-01-09T14:59:59.999Z')).to).toBe('2027-01-09');
    expect(resolvePeriod({ period: 'TODAY' }, at('2027-01-09T15:00:00.000Z')).to).toBe('2027-01-10');
  });
  it('월말·연말·윤년을 넘는다', () => {
    expect(resolvePeriod({ period: 'LAST_30_DAYS' }, at('2027-01-05T00:00:00Z')).from).toBe('2026-12-07');
    expect(resolvePeriod({ period: 'LAST_7_DAYS' }, at('2028-03-02T00:00:00Z')).from).toBe('2028-02-25');
    expect(resolvePeriod({ period: 'CUSTOM', from: '2024-02-29', to: '2024-02-29' }, at('2027-01-05T00:00:00Z')).end).toBe('2024-02-29T15:00:00.000Z');
  });
  it('서머타임이 바뀌는 날은 23시간·25시간이다', () => {
    const hours = (d: string, next: string, tz: string) => (startOfLocalDate(next, tz).getTime() - startOfLocalDate(d, tz).getTime()) / 3_600_000;
    expect(hours('2026-03-08', '2026-03-09', 'America/New_York')).toBe(23);
    expect(hours('2026-11-01', '2026-11-02', 'America/New_York')).toBe(25);
    // 자정이 없는 날(상파울루 2018-11-04)은 첫 순간인 01시에 시작한다
    const start = startOfLocalDate('2018-11-04', 'America/Sao_Paulo');
    expect(start.toISOString()).toBe('2018-11-04T03:00:00.000Z');
    expect(localDate(new Date(start.getTime() - 1), 'America/Sao_Paulo')).toBe('2018-11-03');
  });
  it('잘못된 입력을 거부한다', () => {
    const now = at('2027-01-10T03:00:00Z');
    const c = (from?: string, to?: string) => () => resolvePeriod({ period: 'CUSTOM', from, to }, now);
    expect(reason(c())).toBe('from:REQUIRED');
    expect(reason(c('2027-02-30', '2027-01-01'))).toBe('from:INVALID_DATE');
    expect(reason(c('2027-01-09', '2027-01-08'))).toBe('to:BEFORE_FROM');
    expect(reason(c('2027-01-09', '2027-01-11'))).toBe('to:FUTURE');
    expect(reason(c('2020-01-01', '2027-01-01'))).toBe('to:TOO_LONG');
    expect(reason(() => resolvePeriod({ period: 'TODAY', from: '2027-01-01' }, now))).toBe('from:ONLY_FOR_CUSTOM');
    expect(reason(() => resolvePeriod({ period: 'X' as never }, now))).toBe('period:INVALID_PERIOD');
    expect(reason(() => resolvePeriod({ period: 'TODAY' }, now, 'Mars/Base'))).toBe('timezone:INVALID_TIMEZONE');
  });
  it('앞 기간은 길이가 같고 맞닿아 있다. 전체 기간에는 없다', () => {
    const p = resolvePeriod({ period: 'LAST_30_DAYS' }, at('2027-01-10T03:00:00Z'));
    expect(previousPeriod(p)).toMatchObject({ from: '2026-11-12', to: '2026-12-11', end: p.start });
    expect(previousPeriod(resolvePeriod({ period: 'ALL' }, at('2027-01-10T03:00:00Z')))).toBeNull();
  });
  it('주는 월요일에 시작하고 빈 구간도 목록에 있다', () => {
    expect(bucketStart('2027-01-10', 'WEEK')).toBe('2027-01-04');
    expect(bucketStart('2027-01-04', 'WEEK')).toBe('2027-01-04');
    expect(nextBucket('2026-12-01', 'MONTH')).toBe('2027-01-01');
    expect(listBuckets('2026-12-30', '2027-01-12', 'WEEK')).toEqual(['2026-12-28', '2027-01-04', '2027-01-11']);
    expect([autoBucket('2027-01-01', '2027-01-31'), autoBucket('2027-01-01', '2027-02-01'), autoBucket('2026-01-01', '2027-01-01')]).toEqual(['DAY', 'WEEK', 'MONTH']);
    expect(reason(() => listBuckets('2020-01-01', '2027-01-01', 'DAY'))).toBe('bucket:TOO_MANY_BUCKETS');
  });
});

describe('지표 정의', () => {
  const fixture = (name: string) => (JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', 'contracts', 'fixtures', 'valid', `${name}.json`), 'utf8')) as { payload: never }).payload;
  it('자세 지표는 엔진 목록과 코드·단위·촬영 방향이 같다', () => {
    expect(metricsOf('POSTURE').map((m) => [m.metricId, m.unit, m.views])).toEqual(POSTURE_METRIC_DEFINITIONS.map((d) => [d.code, d.unit, d.views]));
    const out = fixture('posture-analysis-output') as { algorithmVersion: string; metrics: { code: string; unit: string }[] };
    for (const m of out.metrics) expect(metricsOf('POSTURE').find((d) => d.metricId === m.code)?.unit).toBe(m.unit);
  });
  it('엔진 버전이 실제 결과의 버전과 같다', () => {
    for (const [source, file] of [['POSTURE', 'posture'], ['MOTION', 'exercise-motion'], ['GAIT', 'gait']] as const) {
      const v = (fixture(`${file}-analysis-output`) as { algorithmVersion: string }).algorithmVersion;
      expect(new Set(metricsOf(source).map((m) => m.algorithmVersion))).toEqual(new Set([v]));
    }
  });
  it('ID가 겹치지 않고, 부호가 있는 값은 변화율을, 개수는 중앙값을 쓰지 않는다', () => {
    expect(new Set(ANALYTICS_METRICS.map((m) => m.metricId)).size).toBe(ANALYTICS_METRICS.length);
    for (const m of ANALYTICS_METRICS) {
      expect(m.label).toBeTruthy();
      if (m.valueType === 'SIGNED') expect(m.comparisonPolicy.percentChange).toBe(false);
      expect(m.supportedAggregation.includes('MEDIAN')).toBe(m.valueType !== 'COUNT');
    }
  });
  it('점수·정상·위험·속도 지표가 없다', () => {
    expect(ANALYTICS_METRICS.filter((m) => /SCORE|NORMAL|RISK|RECOVERY|_CM|_MPS|SPEED/.test(m.metricId) || /점수|정상|위험|회복/.test(m.label))).toEqual([]);
  });
});

describe('응답 검증', () => {
  const point = { measuredAt: '2027-01-01T00:00:00.000Z', value: 1, unit: 'deg', quality: 'OK' };
  it('NaN·Infinity·undefined와 어긋난 상태를 찾는다', () => {
    expect(analyticsContractErrors({ a: [point, { ...point, value: null }] })).toEqual([]);
    expect(analyticsContractErrors({ a: [Number.NaN, Infinity], b: undefined })).toEqual(['$.a[0]: NOT_FINITE', '$.a[1]: NOT_FINITE', '$.b: UNDEFINED']);
    expect(analyticsContractErrors({ ...point, quality: 'INSUFFICIENT' })).toEqual(['$: VALUE_WITH_INSUFFICIENT_QUALITY']);
    expect(analyticsContractErrors({ status: 'NOT_COMPARABLE', delta: 1, percent: null })).toEqual(['$: DELTA_WITHOUT_COMPARISON']);
  });
});

describe('화면용 간추리기', () => {
  it('최솟값·최댓값·끊긴 곳을 남기고 순서를 지킨다', () => {
    const rows = Array.from({ length: 9000 }, (_, i) => ({ i, v: i >= 4000 && i < 4050 ? null : Math.sin(i / 50) + (i === 777 ? 9 : 0) - (i === 5555 ? 9 : 0) }));
    const out = minMaxDownsample(rows, (r) => r.v, 600);
    expect(out.length).toBeLessThanOrEqual(602);
    expect(out.map((r) => r.i)).toEqual(out.map((r) => r.i).toSorted((a, b) => a - b));
    for (const i of [0, 777, 5555, 8999]) expect(out.some((r) => r.i === i)).toBe(true);
    expect(out.some((r) => r.v === null)).toBe(true);
    expect(minMaxDownsample(rows.slice(0, 100), (r) => r.v, 600)).toHaveLength(100);
  });
});
