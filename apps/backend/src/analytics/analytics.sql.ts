import type { AnalyticsMetricDefinition, AnalyticsPeriod, MeasurementSource } from '@remove/shared-types';
import { Prisma } from '../generated/prisma/client.js';

/** 조회 범위. 값은 서버 인증 정보에서만 만든다(요청 본문의 기관·역할을 쓰지 않는다). */
export interface AnalyticsScope {
  organizationId: string;
  /** null이면 담당 환자 전체(치료사 개요) */
  patientId: string | null;
  /** 치료사면 활성 담당 관계를 모든 SQL에서 다시 확인한다 */
  therapistId: string | null;
  /** Copilot 실행은 요청한 사람만 볼 수 있다 */
  membershipId: string;
  /** 환자 본인: 공개된 결과만 */
  publishedOnly: boolean;
  /** 환자가 분석 결과 이용에 동의하고 있는가. 아니면 측정값을 읽지 않는다(치료사에게는 기록 수만, 환자에게는 그것도 없음) */
  consented: boolean;
}
export type Range = Pick<AnalyticsPeriod, 'start' | 'end'>;
export const ANALYSIS_TYPE: Record<MeasurementSource, 'POSTURE_ANALYSIS' | 'MOTION_ANALYSIS' | 'GAIT_ANALYSIS'> = { POSTURE: 'POSTURE_ANALYSIS', MOTION: 'MOTION_ANALYSIS', GAIT: 'GAIT_ANALYSIS' };

const { sql, join, empty } = Prisma;
/** SQL에 넣을 수 있는 열은 여기 적힌 것뿐이다. 요청 값은 모두 매개변수로 전달한다. */
type PatientColumn = 'ar.patient_id' | 'x.patient_id' | 't.patient_id' | 'c.patient_id' | 'p.id';

/** 기관·환자·담당 관계 조건.  */
export function patientIs(s: AnalyticsScope, name: PatientColumn = 'x.patient_id'): Prisma.Sql {
  const c = Prisma.raw(name);
  const one = s.patientId ? sql`${c} = ${s.patientId}::uuid` : sql`TRUE`;
  if (!s.therapistId) return s.patientId ? one : sql`FALSE`;
  return sql`${one} AND ${c} IN (
    SELECT ca.patient_id FROM care_assignments ca JOIN patients cp ON cp.organization_id = ca.organization_id AND cp.id = ca.patient_id AND cp.deleted_at IS NULL
    WHERE ca.organization_id = ${s.organizationId}::uuid AND ca.therapist_id = ${s.therapistId}::uuid AND ca.status = 'ACTIVE')`;
}
/** [start, end) */
export const during = (expr: Prisma.Sql, r: Range): Prisma.Sql => sql`${r.start ? sql`${expr} >= ${new Date(r.start)} AND` : empty} ${expr} < ${new Date(r.end)}`;
export const consultedAt = sql`COALESCE(c.started_at, c.created_at)`;
export const localDay = (expr: Prisma.Sql, timezone: string): Prisma.Sql => sql`(${expr} AT TIME ZONE ${timezone})`;

/**
 * 촬영 세션마다 대표 결과 하나(effective). 다시 분석한 세션을 두 번 세지 않는다.
 * 고르는 순서: 검토 완료 → 검토 전 → 제외, 같으면 가장 최근에 만든 결과.
 */
export function effectiveResults(s: AnalyticsScope, sources: readonly MeasurementSource[], r: Range): Prisma.Sql {
  const measuredAt = sql`COALESCE(ms.started_at, ar.created_at)`;
  return sql`
  results AS (
    SELECT ar.id, ar.patient_id, ar.analysis_type::text AS analysis_type, ar.motion_session_id, ar.created_at, ${measuredAt} AS measured_at,
      COALESCE(ar.algorithm_version, ar.engine_version) AS algorithm_version, ar.capture_view, ar.capture_protocol_version, ar.exercise_type, ar.analyzed_body_side, ar.walking_mode, ar.quality_flags,
      concat_ws('|', ar.algorithm_version, ar.configuration_hash, ms.model_checksum) AS engine_key,
      COALESCE(rv.decision, 'NOT_REVIEWED') AS review,
      CASE WHEN ar.quality_status IN ('SUFFICIENT_DATA', 'VALID') THEN 'OK' WHEN ar.quality_status IN ('PARTIAL_DATA', 'LIMITED') THEN 'LIMITED' ELSE 'INSUFFICIENT' END AS quality
    FROM analysis_results ar
    JOIN motion_sessions ms ON ms.organization_id = ar.organization_id AND ms.id = ar.motion_session_id
    LEFT JOIN LATERAL (
      SELECT v.decision::text AS decision FROM analysis_result_reviews v
      WHERE v.organization_id = ar.organization_id AND v.analysis_result_id = ar.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) rv ON TRUE
    WHERE ar.organization_id = ${s.organizationId}::uuid AND ${patientIs(s, 'ar.patient_id')}
      AND ar.analysis_type::text IN (${join(sources.map((x) => ANALYSIS_TYPE[x]))})
      ${/* 결과는 촬영보다 먼저 생길 수 없다. 색인을 쓰기 위한 조건 */ r.start ? sql`AND ar.created_at >= ${new Date(r.start)}` : empty}
      AND ${during(measuredAt, r)}
      ${s.publishedOnly ? sql`AND rv.decision = 'REVIEWED' AND EXISTS (SELECT 1 FROM analysis_result_publications p WHERE p.organization_id = ar.organization_id AND p.analysis_result_id = ar.id)` : empty}
      ${s.publishedOnly && !s.consented ? sql`AND FALSE` : empty}
  ),
  effective AS (
    SELECT * FROM (
      SELECT q.*, ROW_NUMBER() OVER (PARTITION BY q.motion_session_id, q.analysis_type ORDER BY CASE q.review WHEN 'REVIEWED' THEN 0 WHEN 'NOT_REVIEWED' THEN 1 ELSE 2 END, q.created_at DESC, q.id DESC) AS pick
      FROM results q) z
    WHERE z.pick = 1
  )`;
}

/** 저장된 결과 원문에서 지표를 읽는 위치. 기존 비교 화면(comparePosture·compareExercise·compareGait)과 같은 값이어야 한다(테스트로 확인). */
interface Source {
  value: string;
  counts?: boolean;
  quality?: string;
}
const KNEE = (side: string): Source => ({ value: `$.jointAngleSummary.bySide.${side}.KNEE_FLEXION_PROXY_DEG.medianObservedRange` });
const PATHS: Record<string, Source> = {
  REPETITION_COUNT: { value: '$.repetitionSummary ? (@.countStatus == "DETERMINED").repetitionCount' },
  OBSERVED_ANGLE_RANGE: { value: '$.movementRangeSummary.smoothed.observedAngleRange' },
  MAXIMUM_ANGLE: { value: '$.movementRangeSummary.smoothed.maximumAngle' },
  MINIMUM_ANGLE: { value: '$.movementRangeSummary.smoothed.minimumAngle' },
  MEDIAN_REPETITION_DURATION: { value: '$.tempoSummary.medianRepetitionDurationMs' },
  ESTIMATED_STEP_COUNT: { value: '$.stepSummary.estimatedStepCount' },
  CADENCE_STEPS_PER_MIN: { value: '$.cadenceSummary.value' },
  MEAN_STEP_TIME_MS: { value: '$.cadenceSummary ? (@.value != null).meanStepTimeMs' },
  LEFT_MEDIAN_STRIDE_TIME_MS: { value: '$.strideSummary.bySide.LEFT.medianStrideTimeMs' },
  RIGHT_MEDIAN_STRIDE_TIME_MS: { value: '$.strideSummary.bySide.RIGHT.medianStrideTimeMs' },
  LEFT_KNEE_FLEXION_PROXY_RANGE_DEG: KNEE('LEFT'),
  RIGHT_KNEE_FLEXION_PROXY_RANGE_DEG: KNEE('RIGHT'),
  STEP_TIME_SYMMETRY_INDEX_PERCENT: { value: '$.symmetrySummary[*] ? (@.metric == "STEP_TIME_MS").symmetryIndexPercent' },
  VALID_CYCLE_COUNT: { value: '$.strideSummary.cycles[*] ? (@.strideTimeValid == true)', counts: true },
};
export const metricSource = (m: AnalyticsMetricDefinition): Source =>
  m.sourceType === 'POSTURE' ? { value: `$.metrics[*] ? (@.code == "${m.metricId}").value`, quality: `$.metrics[*] ? (@.code == "${m.metricId}").qualityStatus` } : PATHS[m.metricId]!;

/**
 * 큰 원문(details, 보행 약 24KB)은 압축해 저장되어 있어 '->'를 쓸 때마다 다시 푼다.
 * 아래에서 `|| '{}'`와 OFFSET 0으로 한 번만 풀고 필요한 가지만 떼어 둔다(10만 건 기준 81ms → 21ms, docs/155).
 */
const BRANCHES: Record<MeasurementSource, readonly string[]> = {
  POSTURE: ['metrics'],
  MOTION: ['repetitionSummary', 'movementRangeSummary', 'tempoSummary'],
  GAIT: ['stepSummary', 'cadenceSummary', 'strideSummary', 'jointAngleSummary', 'symmetrySummary'],
};

/** chosen(세션)과 vals(세션 × 지표). 값이 없거나 세션 품질이 부족하면 value는 null이다. */
export function metricValues(s: AnalyticsScope, source: MeasurementSource, metrics: readonly AnalyticsMetricDefinition[], r: Range, includeUnreviewed: boolean): Prisma.Sql {
  const src = metrics.map(metricSource);
  const branches = join(BRANCHES[source].map((b) => sql`${b}::text, x.body -> ${b}::text`));
  return sql`
  ${effectiveResults(s, [source], r)},
  chosen AS MATERIALIZED (
    SELECT e.*, concat_ws('|', COALESCE(e.capture_view, ''), COALESCE(e.capture_protocol_version, ''), split_part(e.algorithm_version, '.', 1), COALESCE(e.exercise_type, ''), COALESCE(e.analyzed_body_side, ''), COALESCE(e.walking_mode, '')) AS group_key,
      jsonb_build_object(${branches}) AS doc
    FROM effective e JOIN analysis_results d ON d.id = e.id
    CROSS JOIN LATERAL (SELECT d.details || '{}'::jsonb AS body OFFSET 0) x
    WHERE e.review = 'REVIEWED' ${includeUnreviewed ? sql`OR e.review = 'NOT_REVIEWED'` : empty}
  ),
  vals AS MATERIALIZED (
    SELECT c.id, c.group_key, c.measured_at, c.engine_key, m.metric_id,
      CASE WHEN c.quality = 'OK' AND m.quality_path <> '' AND (jsonb_path_query_first(c.doc, m.quality_path::jsonpath) #>> '{}') = 'LIMITED' THEN 'LIMITED' ELSE c.quality END AS quality,
      CASE WHEN c.quality = 'INSUFFICIENT' THEN NULL
        WHEN m.counts THEN jsonb_array_length(jsonb_path_query_array(c.doc, m.path::jsonpath))::float8
        ELSE (jsonb_path_query_first(c.doc, m.path::jsonpath) #>> '{}')::float8 END AS value
    FROM chosen c CROSS JOIN unnest(${metrics.map((m) => m.metricId)}::text[], ${src.map((x) => x.value)}::text[], ${src.map((x) => x.counts ?? false)}::boolean[], ${src.map((x) => x.quality ?? '')}::text[], ${metrics.map((m) => m.views?.join(',') ?? '')}::text[])
      AS m(metric_id, path, counts, quality_path, views)
    WHERE m.views = '' OR c.capture_view = ANY(string_to_array(m.views, ','))
  )`;
}
