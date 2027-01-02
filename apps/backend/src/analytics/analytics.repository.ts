import { Injectable } from '@nestjs/common';
import {
  type AnalyticsAggregate, type AnalyticsBucket, type AnalyticsBucketPoint, type AnalyticsComparison, type AnalyticsMetricDefinition, type AnalyticsPoint, type AnalyticsQuality, type AnalyticsReview, type AnalyticsTimelineEvent, MAX_SERIES_POINTS, MEASUREMENT_SOURCES,
  type MeasurementCounts, type MeasurementSource, type MetricSeries,
} from '@remove/shared-types';
import { Prisma } from '../generated/prisma/client.js';
import { allowedAggregate, compareValues, labelGroups, type Measured } from './analytics.domain.js';
import { ANALYSIS_TYPE, type AnalyticsScope, consultedAt, during, effectiveResults, localDay, metricValues, patientIs, type Range } from './analytics.sql.js';

const { sql } = Prisma;
/** PrismaService 또는 트랜잭션. 리포트(STEP 19)는 REPEATABLE READ 트랜잭션 하나로 모든 조회를 묶는다. */
export type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;
type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string | Date).toISOString());
const zeroCounts = (): MeasurementCounts => ({ sessions: 0, confirmed: 0, pendingReview: 0, rejected: 0, limitedQuality: 0, insufficientQuality: 0 });
const SOURCE_OF = Object.fromEntries(MEASUREMENT_SOURCES.map((s) => [ANALYSIS_TYPE[s], s])) as Record<string, MeasurementSource>;

const COUNT_COLUMNS = sql`
  count(*) AS sessions,
  count(*) FILTER (WHERE review = 'REVIEWED' AND quality <> 'INSUFFICIENT') AS confirmed,
  count(*) FILTER (WHERE review = 'NOT_REVIEWED') AS pending,
  count(*) FILTER (WHERE review = 'REJECTED') AS rejected,
  count(*) FILTER (WHERE quality = 'LIMITED') AS limited,
  count(*) FILTER (WHERE quality = 'INSUFFICIENT') AS insufficient`;
const toCounts = (r: Row): MeasurementCounts => ({ sessions: num(r.sessions), confirmed: num(r.confirmed), pendingReview: num(r.pending), rejected: num(r.rejected), limitedQuality: num(r.limited), insufficientQuality: num(r.insufficient) });
const bucketColumn = (at: Prisma.Sql, bucket: AnalyticsBucket, timezone: string) => sql`to_char(date_trunc(${bucket.toLowerCase()}, ${localDay(at, timezone)}), 'YYYY-MM-DD')`;

interface StatRow {
  group_key: string;
  metric_id: string;
  n: number;
  missing: number;
  p: number[] | null;
  min: number | null;
  max: number | null;
  mad: number | null;
  recent: { v: number; t: string; q: AnalyticsQuality; e: string }[] | null;
}
interface SessionRow {
  id: string;
  group_key: string;
  measured_at: string;
  review: AnalyticsReview;
  algorithm_version: string;
  total: number;
  vals: Record<string, { v: number | null; q: AnalyticsQuality }>;
}

/** 통계 SQL. 문자열로 SQL을 잇지 않고 모든 값을 매개변수로 넘긴다. */
@Injectable()
export class AnalyticsRepository {
  async counts(db: Db, s: AnalyticsScope, r: Range): Promise<Record<MeasurementSource, MeasurementCounts>> {
    const rows = await db.$queryRaw<Row[]>`WITH ${effectiveResults(s, MEASUREMENT_SOURCES, r)} SELECT analysis_type, ${COUNT_COLUMNS} FROM effective GROUP BY 1`;
    const out = { POSTURE: zeroCounts(), MOTION: zeroCounts(), GAIT: zeroCounts() };
    for (const row of rows) out[SOURCE_OF[row.analysis_type as string]!] = toCounts(row);
    return out;
  }

  /** 세션 대표값과 요약을 한 번에 읽는다. 요약은 기간 전체로, 점은 묶음마다 최근 것만. */
  async series(db: Db, s: AnalyticsScope, source: MeasurementSource, metrics: readonly AnalyticsMetricDefinition[], r: Range, includeUnreviewed: boolean): Promise<MetricSeries[]> {
    if (!s.consented) return [];
    const [row] = await db.$queryRaw<{ stats: StatRow[] | null; sessions: SessionRow[] | null }[]>`
      WITH ${metricValues(s, source, metrics, r, includeUnreviewed)},
      stats AS (
        SELECT group_key, metric_id, count(value)::int AS n, (count(*) - count(value))::int AS missing, percentile_cont(ARRAY[0.25, 0.5, 0.75]) WITHIN GROUP (ORDER BY value) AS p, min(value) AS min, max(value) AS max,
          (array_agg(jsonb_build_object('v', value, 't', measured_at, 'q', quality, 'e', engine_key) ORDER BY measured_at DESC, id DESC) FILTER (WHERE value IS NOT NULL))[1:2] AS recent
        FROM vals GROUP BY 1, 2),
      spread AS (
        SELECT v.group_key, v.metric_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY abs(v.value - st.p[2])) AS mad
        FROM vals v JOIN stats st ON st.group_key = v.group_key AND st.metric_id = v.metric_id GROUP BY 1, 2),
      numbered AS (
        SELECT id, group_key, measured_at, review, algorithm_version, ROW_NUMBER() OVER (PARTITION BY group_key ORDER BY measured_at DESC, id DESC) AS k, (count(*) OVER (PARTITION BY group_key))::int AS total FROM chosen),
      recent AS (
        SELECT n.id, n.group_key, n.measured_at, n.review, n.algorithm_version, n.total, jsonb_object_agg(v.metric_id, jsonb_build_object('v', v.value, 'q', v.quality)) AS vals
        FROM numbered n JOIN vals v ON v.id = n.id WHERE n.k <= ${MAX_SERIES_POINTS} GROUP BY 1, 2, 3, 4, 5, 6)
      SELECT
        (SELECT jsonb_agg(to_jsonb(st) || jsonb_build_object('mad', sp.mad)) FROM stats st JOIN spread sp ON sp.group_key = st.group_key AND sp.metric_id = st.metric_id) AS stats,
        (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.measured_at, x.id) FROM recent x) AS sessions`;
    const sessions = row?.sessions ?? [];
    const groups = labelGroups((row?.stats ?? []).map((x) => x.group_key).toSorted());
    const by = new Map((row?.stats ?? []).map((x) => [`${x.group_key}\n${x.metric_id}`, x]));
    return [...groups.values()].flatMap((group) =>
      metrics.flatMap((def): MetricSeries[] => {
        const st = by.get(`${group.key}\n${def.metricId}`);
        if (!st) return [];
        const own = sessions.filter((x) => x.group_key === group.key);
        const points = own.map((x): AnalyticsPoint => {
          const v = x.vals[def.metricId]!;
          return { measuredAt: iso(x.measured_at)!, value: v.v, unit: def.unit, quality: v.q, review: x.review, sourceId: x.id, algorithmVersion: x.algorithm_version };
        });
        return [{ metricId: def.metricId, group, points, totalSessions: own[0]?.total ?? 0, aggregate: allowedAggregate(def, this.aggregate(st)), change: this.change(def, st) }];
      }),
    );
  }

  private aggregate(st: StatRow): AnalyticsAggregate {
    const [q1, median, q3] = st.p ?? [];
    return { sessions: st.n, missing: st.missing, latest: st.recent?.[0]?.v ?? null, latestAt: iso(st.recent?.[0]?.t), median: median ?? null, min: st.min, max: st.max, q1: q1 ?? null, q3: q3 ?? null, iqr: q1 !== undefined && q3 !== undefined ? q3 - q1 : null, mad: st.mad };
  }
  private change(def: AnalyticsMetricDefinition, st: StatRow): AnalyticsComparison {
    const m = (x: NonNullable<StatRow['recent']>[number] | undefined): Measured | null => (x ? { value: x.v, unit: def.unit, at: iso(x.t), quality: x.q, groupKey: st.group_key, engine: x.e } : null);
    return compareValues(def, m(st.recent?.[1]), m(st.recent?.[0]));
  }

  async metricBuckets(db: Db, s: AnalyticsScope, def: AnalyticsMetricDefinition, r: Range, includeUnreviewed: boolean, bucket: AnalyticsBucket, timezone: string): Promise<Map<string, AnalyticsBucketPoint[]>> {
    if (!s.consented) return new Map();
    const rows = await db.$queryRaw<{ group_key: string; bucket: string; n: number; median: number | null; min: number | null; max: number | null }[]>`
      WITH ${metricValues(s, def.sourceType, [def], r, includeUnreviewed)}
      SELECT group_key, bucket, count(value)::int AS n, percentile_cont(0.5) WITHIN GROUP (ORDER BY value) AS median, min(value) AS min, max(value) AS max
      FROM (SELECT v.*, ${bucketColumn(sql`v.measured_at`, bucket, timezone)} AS bucket FROM vals v) b GROUP BY 1, 2 ORDER BY 1, 2`;
    const out = new Map<string, AnalyticsBucketPoint[]>();
    for (const x of rows) out.set(x.group_key, [...(out.get(x.group_key) ?? []), { bucket: x.bucket, count: x.n, median: def.supportedAggregation.includes('MEDIAN') ? x.median : null, min: x.min, max: x.max }]);
    return out;
  }

  async quality(db: Db, s: AnalyticsScope, r: Range) {
    const cte = effectiveResults(s, MEASUREMENT_SOURCES, r);
    const [row] = await db.$queryRaw<{ sources: Row[] | null; flags: Row[] | null; versions: Row[] | null }[]>`
      WITH ${cte},
      flagged AS (SELECT DISTINCT e.id, e.analysis_type, f.code FROM effective e CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.quality_flags) = 'array' THEN e.quality_flags ELSE '[]'::jsonb END) AS f(code)),
      ranked AS (SELECT analysis_type, code, count(*) AS n, ROW_NUMBER() OVER (PARTITION BY analysis_type ORDER BY count(*) DESC, code) AS k FROM flagged GROUP BY 1, 2)
      SELECT
        (SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT analysis_type, ${COUNT_COLUMNS}, max(measured_at) AS last_at FROM effective GROUP BY 1) x) AS sources,
        (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.k) FROM ranked x WHERE x.k <= 10) AS flags,
        (SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT analysis_type, algorithm_version AS version, count(*) AS n FROM effective GROUP BY 1, 2 ORDER BY 2 DESC) x) AS versions`;
    const of = <T>(rows: Row[] | null, source: MeasurementSource, f: (r: Row) => T) => (rows ?? []).filter((x) => x.analysis_type === ANALYSIS_TYPE[source]).map(f);
    return MEASUREMENT_SOURCES.map((source) => ({
      source,
      counts: of(row!.sources, source, toCounts)[0] ?? zeroCounts(),
      lastMeasuredAt: of(row!.sources, source, (x) => iso(x.last_at))[0] ?? null,
      flags: of(row!.flags, source, (x) => ({ code: x.code as string, sessions: num(x.n) })),
      algorithmVersions: of(row!.versions, source, (x) => ({ version: x.version as string, sessions: num(x.n) })),
    }));
  }

  /** 최근 확정 보행 결과의 한 주기 무릎 각도 곡선(이미 저장된 값) */
  async gaitCycle(db: Db, s: AnalyticsScope, r: Range) {
    if (!s.consented) return null;
    const [row] = await db.$queryRaw<{ id: string; measured_at: Date; knee: Record<string, { metric: string; cycleCount: number; median: (number | null)[]; q1: (number | null)[]; q3: (number | null)[] } | null> }[]>`
      WITH ${effectiveResults(s, ['GAIT'], r)}
      SELECT e.id, e.measured_at, d.details #> '{waveformSummary,knee}' AS knee FROM effective e JOIN analysis_results d ON d.id = e.id
      WHERE e.review = 'REVIEWED' AND e.quality <> 'INSUFFICIENT' AND jsonb_typeof(d.details #> '{waveformSummary,knee}') = 'object' ORDER BY e.measured_at DESC, e.id DESC LIMIT 1`;
    return row ? { id: row.id, measuredAt: row.measured_at, knee: row.knee } : null;
  }
  async latestConfirmedId(db: Db, s: AnalyticsScope, source: MeasurementSource, r: Range): Promise<string | null> {
    if (!s.consented) return null;
    const [row] = await db.$queryRaw<{ id: string }[]>`WITH ${effectiveResults(s, [source], r)} SELECT id FROM effective WHERE review = 'REVIEWED' AND quality <> 'INSUFFICIENT' ORDER BY measured_at DESC, id DESC LIMIT 1`;
    return row?.id ?? null;
  }
  async liveSessions(db: Db, s: AnalyticsScope, r: Range) {
    const [row] = await db.$queryRaw<Row[]>`
      SELECT count(*) AS total, count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM analysis_results ar WHERE ar.organization_id = x.organization_id AND ar.motion_session_id = x.motion_session_id AND ar.analysis_type = 'MOTION_ANALYSIS')) AS provisional
      FROM live_analysis_sessions x WHERE x.organization_id = ${s.organizationId}::uuid AND ${patientIs(s)} AND x.started_at IS NOT NULL AND ${during(sql`x.started_at`, r)}`;
    return { total: num(row!.total), provisionalOnly: num(row!.provisional) };
  }
  async classifications(db: Db, s: AnalyticsScope, r: Range) {
    const rows = await db.$queryRaw<Row[]>`
      SELECT x.predicted_exercise_type AS type, count(*) AS n, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM exercise_classification_confirmations k WHERE k.organization_id = x.organization_id AND k.analysis_result_id = x.id)) AS confirmed
      FROM analysis_results x LEFT JOIN motion_sessions ms ON ms.organization_id = x.organization_id AND ms.id = x.motion_session_id
      WHERE x.organization_id = ${s.organizationId}::uuid AND ${patientIs(s)} AND x.analysis_type = 'EXERCISE_CLASSIFICATION' AND ${during(sql`COALESCE(ms.started_at, x.created_at)`, r)} GROUP BY 1 ORDER BY 2 DESC, 1`;
    return { total: rows.reduce((a, x) => a + num(x.n), 0), therapistConfirmed: rows.reduce((a, x) => a + num(x.confirmed), 0), byType: rows.filter((x) => x.type && s.consented).map((x) => ({ exerciseType: x.type as string, count: num(x.n) })) };
  }

  // ── 운동 ─────────────────────────────────────────────

  /** 일정은 날짜 값이라 기관 시간대 날짜로 거른다 */
  schedules(db: Db, s: AnalyticsScope, from: string | null, to: string) {
    return db.$queryRaw<{ day: string; status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'SKIPPED' | 'CANCELLED'; n: number }[]>`
      SELECT to_char(x.scheduled_date, 'YYYY-MM-DD') AS day, x.status::text AS status, count(*)::int AS n FROM exercise_schedules x
      WHERE x.organization_id = ${s.organizationId}::uuid AND ${patientIs(s)} ${from ? sql`AND x.scheduled_date >= ${from}::date` : Prisma.empty} AND x.scheduled_date <= ${to}::date GROUP BY 1, 2`;
  }
  async exerciseActivity(db: Db, s: AnalyticsScope, r: Range, timezone: string) {
    const [row] = await db.$queryRaw<{ sessions: number; days: number; items: Row[] | null }[]>`
      WITH own AS (SELECT x.id, x.started_at FROM exercise_sessions x WHERE x.organization_id = ${s.organizationId}::uuid AND ${patientIs(s)} AND ${during(sql`x.started_at`, r)}),
      items AS (
        SELECT v.name, count(*) AS n, count(*) FILTER (WHERE p.completion_status = 'COMPLETED') AS completed, count(*) FILTER (WHERE p.completion_status = 'PARTIAL') AS partial, count(*) FILTER (WHERE p.completion_status IN ('SKIPPED', 'ABORTED')) AS skipped
        FROM own JOIN exercise_performances p ON p.exercise_session_id = own.id JOIN exercise_templates v ON v.organization_id = p.organization_id AND v.id = p.exercise_version_id GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 20)
      SELECT (SELECT count(*)::int FROM own) AS sessions, (SELECT count(DISTINCT ${localDay(sql`started_at`, timezone)}::date)::int FROM own) AS days, (SELECT jsonb_agg(to_jsonb(i)) FROM items i) AS items`;
    return { sessions: row!.sessions, activeDays: row!.days, byExercise: (row!.items ?? []).map((x) => ({ name: x.name as string, performances: num(x.n), completed: num(x.completed), partial: num(x.partial), skipped: num(x.skipped) })) };
  }

  // ── 상담·Copilot ─────────────────────────────────────

  async consultations(db: Db, s: AnalyticsScope, r: Range, bucket: AnalyticsBucket, timezone: string) {
    const scope = sql`own AS (SELECT c.id, c.status::text AS status, ${consultedAt} AS at FROM consultations c
        WHERE c.organization_id = ${s.organizationId}::uuid AND ${patientIs(s, 'c.patient_id')} AND ${during(consultedAt, r)}),
      notes AS (SELECT n.consultation_id, n.status::text AS status FROM therapy_notes n JOIN own ON own.id = n.consultation_id WHERE n.organization_id = ${s.organizationId}::uuid AND NOT n.is_mock AND n.status <> 'SUPERSEDED')`;
    const [row] = await db.$queryRaw<{ consultations: Row; transcripts: Row; notes: Row; buckets: Row[] | null; recent: Row[] | null }[]>`
      WITH ${scope}
      SELECT
        (SELECT to_jsonb(q) FROM (SELECT count(*) AS total, count(*) FILTER (WHERE status = 'COMPLETED') AS completed, count(*) FILTER (WHERE status = 'SCHEDULED') AS scheduled, count(*) FILTER (WHERE status = 'IN_PROGRESS') AS "inProgress", count(*) FILTER (WHERE status = 'CANCELLED') AS cancelled FROM own) q) AS consultations,
        (SELECT to_jsonb(q) FROM (SELECT count(*) FILTER (WHERE t.review_status = 'FINALIZED') AS confirmed, count(*) FILTER (WHERE t.review_status NOT IN ('FINALIZED', 'SUPERSEDED')) AS "inReview" FROM transcripts t JOIN own ON own.id = t.consultation_id WHERE t.organization_id = ${s.organizationId}::uuid) q) AS transcripts,
        (SELECT to_jsonb(q) FROM (SELECT count(*) FILTER (WHERE status = 'APPROVED') AS confirmed, count(*) FILTER (WHERE status = 'DRAFT') AS draft, count(*) FILTER (WHERE status = 'PENDING_REVIEW') AS "inReview", count(*) FILTER (WHERE status = 'REJECTED') AS rejected FROM notes) q) AS notes,
        (SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT b.bucket, count(*) AS consultations, sum(b.confirmed) AS "confirmedNotes" FROM (SELECT ${bucketColumn(sql`own.at`, bucket, timezone)} AS bucket, (SELECT count(*) FROM notes n WHERE n.consultation_id = own.id AND n.status = 'APPROVED') AS confirmed FROM own WHERE own.status <> 'CANCELLED') b GROUP BY 1) q) AS buckets,
        (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.at DESC, q.id DESC) FROM (SELECT own.id, own.at, own.status, EXISTS (SELECT 1 FROM notes n WHERE n.consultation_id = own.id AND n.status = 'APPROVED') AS confirmed, EXISTS (SELECT 1 FROM notes n WHERE n.consultation_id = own.id AND n.status IN ('DRAFT', 'PENDING_REVIEW')) AS open FROM own ORDER BY own.at DESC, own.id DESC LIMIT 10) q) AS recent`;
    const n = (o: Row) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, num(v)]));
    return {
      consultations: n(row!.consultations) as { total: number; completed: number; scheduled: number; inProgress: number; cancelled: number },
      transcripts: n(row!.transcripts) as { confirmed: number; inReview: number },
      notes: n(row!.notes) as { confirmed: number; draft: number; inReview: number; rejected: number },
      buckets: (row!.buckets ?? []).map((x) => ({ bucket: x.bucket as string, consultations: num(x.consultations), confirmedNotes: num(x.confirmedNotes) })),
      recent: (row!.recent ?? []).map((x) => ({ consultationId: x.id as string, at: iso(x.at)!, status: x.status as string, note: x.confirmed ? ('CONFIRMED' as const) : x.open ? ('IN_PROGRESS' as const) : ('NONE' as const) })),
    };
  }

  private agentRuns(s: AnalyticsScope, r: Range) {
    return sql`runs AS (
      SELECT x.id, x.status::text AS status, x.intent, x.created_at, EXISTS (SELECT 1 FROM agent_reviews v WHERE v.run_id = x.id AND v.decision = 'APPROVE') AS approved
      FROM agent_runs x JOIN agent_threads t ON t.organization_id = x.organization_id AND t.id = x.thread_id
      WHERE x.organization_id = ${s.organizationId}::uuid AND t.membership_id = ${s.membershipId}::uuid AND t.patient_id IS NOT NULL AND ${patientIs(s, 't.patient_id')} AND ${during(sql`x.created_at`, r)})`;
  }
  async agentResults(db: Db, s: AnalyticsScope, r: Range) {
    const [row] = await db.$queryRaw<{ counts: Row; recent: Row[] | null }[]>`
      WITH ${this.agentRuns(s, r)}
      SELECT (SELECT to_jsonb(q) FROM (SELECT count(*) AS total,
          count(*) FILTER (WHERE approved AND status IN ('COMPLETED', 'PARTIAL')) AS approved, count(*) FILTER (WHERE NOT approved AND status IN ('COMPLETED', 'PARTIAL')) AS answered,
          count(*) FILTER (WHERE status = 'WAITING_FOR_REVIEW') AS "waitingReview", count(*) FILTER (WHERE status = 'REJECTED') AS rejected, count(*) FILTER (WHERE status IN ('FAILED', 'CANCELLED', 'EXPIRED')) AS failed,
          count(*) FILTER (WHERE status IN ('CREATED', 'QUEUED', 'PLANNING', 'EXECUTING', 'AGGREGATING', 'GENERATING', 'VALIDATING', 'APPROVED')) AS running FROM runs) q) AS counts,
        (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC, q.id DESC) FROM (SELECT * FROM runs ORDER BY created_at DESC, id DESC LIMIT 10) q) AS recent`;
    const c = row!.counts;
    return {
      total: num(c.total), approved: num(c.approved), answered: num(c.answered), waitingReview: num(c.waitingReview), rejected: num(c.rejected), failed: num(c.failed), running: num(c.running),
      recent: (row!.recent ?? []).map((x) => ({ runId: x.id as string, at: iso(x.created_at)!, status: x.status as string, intent: (x.intent as string | null) ?? null, approved: x.approved as boolean })),
    };
  }

  /** STEP 19: 승인된 정리 전부(화면용 최근 10건과 달리 빠짐없이). 승인한 초안의 본문이 남아 있는 것만 */
  async approvedDrafts(db: Db, s: AnalyticsScope, r: Range) {
    const rows = await db.$queryRaw<Row[]>`
      WITH ${this.agentRuns(s, r)}
      SELECT runs.id, runs.created_at, d.version, d.content, v.created_at AS approved_at FROM runs
      JOIN agent_runs a ON a.id = runs.id JOIN agent_drafts d ON d.id = a.result_draft_id AND d.content IS NOT NULL
      JOIN agent_reviews v ON v.draft_id = d.id AND v.decision = 'APPROVE'
      WHERE runs.status IN ('COMPLETED', 'PARTIAL') ORDER BY v.created_at, runs.id`;
    return rows.map((x) => ({ runId: x.id as string, version: num(x.version), content: x.content, approvedAt: iso(x.approved_at)! }));
  }

  // ── 치료사 개요·기록 현황·타임라인 ───────────────────

  async therapistOverview(db: Db, s: AnalyticsScope, r: Range) {
    const org = sql`x.organization_id = ${s.organizationId}::uuid AND ${patientIs(s)}`;
    const [row] = await db.$queryRaw<Row[]>`
      WITH ${effectiveResults(s, MEASUREMENT_SOURCES, r)},
      activity AS (
        SELECT patient_id, measured_at AS at, (review = 'NOT_REVIEWED')::int AS pending FROM effective
        UNION ALL SELECT x.patient_id, x.started_at, 0 FROM exercise_sessions x WHERE ${org} AND ${during(sql`x.started_at`, r)}
        UNION ALL SELECT x.patient_id, COALESCE(x.started_at, x.created_at), 0 FROM consultations x WHERE ${org} AND x.status <> 'CANCELLED' AND ${during(sql`COALESCE(x.started_at, x.created_at)`, r)}),
      latest AS (SELECT patient_id, max(at) AS last_at, sum(pending)::int AS pending FROM activity GROUP BY 1)
      SELECT
        (SELECT count(*)::int FROM patients p WHERE p.organization_id = ${s.organizationId}::uuid AND ${patientIs(s, 'p.id')}) AS assigned,
        (SELECT count(*)::int FROM latest) AS with_records,
        (SELECT count(*)::int FROM rehab_plans x WHERE ${org} AND x.status = 'ACTIVE') AS plans,
        (SELECT count(*)::int FROM exercise_sessions x WHERE ${org} AND ${during(sql`x.started_at`, r)}) AS exercise,
        (SELECT count(*)::int FROM consultations x WHERE ${org} AND x.status <> 'CANCELLED' AND ${during(sql`COALESCE(x.started_at, x.created_at)`, r)}) AS consultations,
        (SELECT count(*)::int FROM therapy_notes x JOIN consultations c ON c.organization_id = x.organization_id AND c.id = x.consultation_id WHERE ${org} AND NOT x.is_mock AND x.status = 'APPROVED' AND ${during(consultedAt, r)}) AS notes,
        (SELECT count(*)::int FROM agent_runs a JOIN agent_threads t ON t.organization_id = a.organization_id AND t.id = a.thread_id WHERE a.organization_id = ${s.organizationId}::uuid AND t.membership_id = ${s.membershipId}::uuid AND a.status = 'WAITING_FOR_REVIEW' AND ${patientIs(s, 't.patient_id')}) AS waiting,
        (SELECT jsonb_agg(to_jsonb(q)) FROM (SELECT analysis_type, ${COUNT_COLUMNS} FROM effective GROUP BY 1) q) AS measurements,
        (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.last_at DESC, q.id) FROM (SELECT p.id, p.display_name, p.patient_code, l.last_at, l.pending FROM latest l JOIN patients p ON p.id = l.patient_id ORDER BY l.last_at DESC, p.id LIMIT 10) q) AS recent`;
    const measurements = { POSTURE: zeroCounts(), MOTION: zeroCounts(), GAIT: zeroCounts() };
    for (const x of (row!.measurements as Row[] | null) ?? []) measurements[SOURCE_OF[x.analysis_type as string]!] = toCounts(x);
    return {
      assignedPatients: num(row!.assigned), patientsWithRecords: num(row!.with_records), activePlans: num(row!.plans), exerciseSessions: num(row!.exercise), consultations: num(row!.consultations), confirmedNotes: num(row!.notes), copilotWaitingReview: num(row!.waiting),
      measurements,
      recentPatients: ((row!.recent as Row[] | null) ?? []).map((x) => ({ patientId: x.id as string, displayName: x.display_name as string, patientCode: x.patient_code as string, lastRecordAt: iso(x.last_at)!, pendingReview: num(x.pending) })),
    };
  }

  async coverage(db: Db, s: AnalyticsScope, r: Range, bucket: AnalyticsBucket, timezone: string) {
    const org = sql`x.organization_id = ${s.organizationId}::uuid AND ${patientIs(s)}`;
    return db.$queryRaw<{ bucket: string; kind: string; n: number }[]>`
      WITH ${effectiveResults(s, MEASUREMENT_SOURCES, r)}
      SELECT bucket, kind, count(*)::int AS n FROM (
        SELECT ${bucketColumn(sql`y.at`, bucket, timezone)} AS bucket, y.kind FROM (
          SELECT measured_at AS at, analysis_type AS kind FROM effective
          UNION ALL SELECT x.started_at, 'EXERCISE' FROM exercise_sessions x WHERE ${org} AND ${during(sql`x.started_at`, r)}
          UNION ALL SELECT COALESCE(x.started_at, x.created_at), 'CONSULTATION' FROM consultations x WHERE ${org} AND x.status <> 'CANCELLED' AND ${during(sql`COALESCE(x.started_at, x.created_at)`, r)}) y) z
      GROUP BY 1, 2 ORDER BY 1`;
  }
  async lastRecordAt(db: Db, s: AnalyticsScope): Promise<string | null> {
    const org = sql`x.organization_id = ${s.organizationId}::uuid AND ${patientIs(s)}`;
    const forever: Range = { start: null, end: '9999-01-01T00:00:00.000Z' };
    const [row] = await db.$queryRaw<{ at: Date | null }[]>`
      WITH ${effectiveResults(s, MEASUREMENT_SOURCES, forever)}
      SELECT GREATEST((SELECT max(measured_at) FROM effective), (SELECT max(x.started_at) FROM exercise_sessions x WHERE ${org})
        ${s.publishedOnly ? Prisma.empty : sql`, (SELECT max(COALESCE(x.started_at, x.created_at)) FROM consultations x WHERE ${org} AND x.status <> 'CANCELLED')`}) AS at`;
    return iso(row?.at);
  }

  /** 여러 종류의 기록을 한 줄로. 일어난 시각 → ID 순서라 같은 시각이 여러 개여도 빠지거나 겹치지 않는다. */
  async timeline(db: Db, s: AnalyticsScope, r: Range, cursor: { at: Date; id: string } | null, limit: number): Promise<AnalyticsTimelineEvent[]> {
    const org = sql`x.organization_id = ${s.organizationId}::uuid AND ${patientIs(s)}`;
    // 커서는 1/1000초까지만 담으므로 정렬·비교도 같은 자리에서 자른다(DB는 1/1000000초까지 저장한다)
    const ms = (at: Prisma.Sql) => sql`date_trunc('milliseconds', ${at})`;
    const page = (at: Prisma.Sql, id: Prisma.Sql) => sql`${during(at, r)} ${cursor ? sql`AND (${ms(at)}, ${id}) < (${cursor.at}, ${cursor.id}::uuid)` : Prisma.empty}`;
    const tail = sql`ORDER BY 3 DESC, 1 DESC LIMIT ${limit}`;
    const rows = await db.$queryRaw<Row[]>`
      WITH ${effectiveResults(s, MEASUREMENT_SOURCES, r)}, ${this.agentRuns(s, r)}
      SELECT * FROM (
        (SELECT e.id, replace(e.analysis_type, '_ANALYSIS', '_RESULT') AS type, ${ms(sql`e.measured_at`)} AS occurred_at, e.created_at AS recorded_at, e.review AS status, e.quality, COALESCE(e.exercise_type, e.capture_view)::text AS detail FROM effective e WHERE ${page(sql`e.measured_at`, sql`e.id`)} ${tail})
        UNION ALL (SELECT x.id, 'EXERCISE_SESSION', ${ms(sql`x.started_at`)}, x.created_at, x.status::text, NULL, NULL FROM exercise_sessions x WHERE ${org} AND ${page(sql`x.started_at`, sql`x.id`)} ${tail})
        UNION ALL (SELECT x.id, 'CONSULTATION', ${ms(sql`COALESCE(x.started_at, x.created_at)`)}, x.created_at, x.status::text, NULL, NULL FROM consultations x WHERE ${org} AND ${page(sql`COALESCE(x.started_at, x.created_at)`, sql`x.id`)} ${tail})
        UNION ALL (SELECT x.id, 'NOTE_CONFIRMED', ${ms(sql`x.approved_at`)}, x.approved_at, x.status::text, NULL, NULL FROM therapy_notes x WHERE ${org} AND NOT x.is_mock AND x.status = 'APPROVED' AND x.approved_at IS NOT NULL AND ${page(sql`x.approved_at`, sql`x.id`)} ${tail})
        UNION ALL (SELECT x.id, 'PLAN_STARTED', ${ms(sql`x.activated_at`)}, x.created_at, x.status::text, NULL, NULL FROM rehab_plans x WHERE ${org} AND x.activated_at IS NOT NULL AND ${page(sql`x.activated_at`, sql`x.id`)} ${tail})
        UNION ALL (SELECT a.id, 'COPILOT_APPROVED', ${ms(sql`a.created_at`)}, a.created_at, a.status, NULL, a.intent FROM runs a WHERE a.approved AND a.status IN ('COMPLETED', 'PARTIAL') AND ${page(sql`a.created_at`, sql`a.id`)} ${tail})
      ) u ORDER BY occurred_at DESC, id DESC LIMIT ${limit}`;
    return rows.map((x) => ({ id: x.id as string, type: x.type as AnalyticsTimelineEvent['type'], occurredAt: iso(x.occurred_at)!, recordedAt: iso(x.recorded_at)!, status: x.status as string | null, quality: x.quality as AnalyticsQuality | null, detail: x.detail as string | null }));
  }
}
