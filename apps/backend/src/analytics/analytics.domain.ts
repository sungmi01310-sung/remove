import { type AnalyticsAggregate, type AnalyticsComparison, type AnalyticsComparisonReason, type AnalyticsGroup, type AnalyticsMetricDefinition, type AnalyticsQuality, EXERCISE_LABELS, SIDE_LABELS, VIEW_LABELS } from '@remove/shared-types';

const WALKING: Record<string, string> = { OVERGROUND: '지면 보행', TREADMILL: '트레드밀', UNKNOWN: '보행 방식 미상' };
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** SQL group_key(촬영 방향|프로토콜|알고리즘 주 버전|운동|측면|보행 방식) → 묶음 정보 */
export function parseGroup(key: string): AnalyticsGroup {
  const [view, protocol, major, exercise, side, walking] = key.split('|').map((x) => x || null) as (string | null)[];
  const parts = [exercise ? (EXERCISE_LABELS[exercise] ?? exercise) : null, side ? (SIDE_LABELS[side] ?? side) : null, view && !side ? (VIEW_LABELS[view] ?? '촬영 방향 미상') : null, walking ? (WALKING[walking] ?? walking) : null];
  return { key, label: parts.filter(Boolean).join(' · ') || '조건 기록 없음', captureView: view ?? null, protocolVersion: protocol ?? null, algorithmMajor: major ?? '', exerciseType: exercise ?? null, bodySide: side ?? null, walkingMode: walking ?? null };
}
/** 이름이 같은 묶음이 둘 이상이면(프로토콜·알고리즘 버전만 다름) 버전을 붙여 구분한다 */
export function labelGroups(keys: Iterable<string>): Map<string, AnalyticsGroup> {
  const groups = [...new Set(keys)].map(parseGroup);
  const seen = new Map<string, number>();
  for (const g of groups) seen.set(g.label, (seen.get(g.label) ?? 0) + 1);
  return new Map(groups.map((g) => [g.key, seen.get(g.label)! > 1 ? { ...g, label: `${g.label} (촬영 규칙 ${g.protocolVersion ?? '-'}, 분석 ${g.algorithmMajor}.x)` } : g]));
}

export interface Measured {
  value: number;
  unit: string;
  at: string | null;
  quality: AnalyticsQuality;
  groupKey: string;
  /** 알고리즘 세부 버전·설정·자세 모델 */
  engine: string;
}

/**
 * 두 값의 산술 비교. 좋아짐·나빠짐을 판단하지 않는다.
 * 단위·촬영 조건·알고리즘 주 버전이 다르면 비교하지 않는다(groupKey에 들어 있다). 세부 버전·품질 차이는 LIMITED로 알린다.
 */
export function compareValues(def: AnalyticsMetricDefinition, previous: Measured | null, current: Measured | null): AnalyticsComparison {
  const reasons: AnalyticsComparisonReason[] = [];
  let blocked = false;
  const stop = (r: AnalyticsComparisonReason) => {
    blocked = true;
    reasons.push(r);
  };
  if (!current) stop('INSUFFICIENT_DATA');
  else if (!previous) stop('NO_BASELINE');
  if (previous && current) {
    if (previous.unit !== current.unit) stop('UNIT_MISMATCH');
    const [p, c] = [parseGroup(previous.groupKey), parseGroup(current.groupKey)];
    if (p.algorithmMajor !== c.algorithmMajor) stop('ALGORITHM_VERSION_MISMATCH');
    else if (previous.engine !== current.engine) reasons.push('ALGORITHM_VERSION_MISMATCH');
    if (p.captureView !== c.captureView || p.protocolVersion !== c.protocolVersion || p.exerciseType !== c.exerciseType || p.bodySide !== c.bodySide || p.walkingMode !== c.walkingMode) stop('PROTOCOL_MISMATCH');
    if (previous.quality !== 'OK' || current.quality !== 'OK') reasons.push('LOW_QUALITY');
  }
  const delta = !blocked && previous && current ? round6(current.value - previous.value) : null;
  return {
    status: blocked ? 'NOT_COMPARABLE' : reasons.length ? 'LIMITED' : 'COMPARABLE',
    reasons,
    previous: previous?.value ?? null,
    current: current?.value ?? null,
    previousAt: previous?.at ?? null,
    currentAt: current?.at ?? null,
    delta,
    percent: delta !== null && def.comparisonPolicy.percentChange && previous!.value > 0 ? round6((delta / previous!.value) * 100) : null,
  };
}

export const emptyAggregate = (): AnalyticsAggregate => ({ sessions: 0, missing: 0, latest: null, latestAt: null, median: null, min: null, max: null, q1: null, q3: null, iqr: null, mad: null });

/** SQL이 계산한 요약에서 이 지표에 허용한 것만 남긴다. 세션이 하나면 퍼짐을 말할 수 없다. */
export function allowedAggregate(def: AnalyticsMetricDefinition, a: AnalyticsAggregate): AnalyticsAggregate {
  const can = (k: 'MEDIAN' | 'IQR' | 'MAD') => def.supportedAggregation.includes(k);
  const spread = a.sessions >= 2;
  return { ...a, median: can('MEDIAN') ? a.median : null, q1: can('IQR') && spread ? a.q1 : null, q3: can('IQR') && spread ? a.q3 : null, iqr: can('IQR') && spread ? a.iqr : null, mad: can('MAD') && spread ? a.mad : null };
}
