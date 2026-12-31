import { analyticsMetric, type AnalyticsPoint, REPORT_KIND_DEFINITIONS, REPORT_SECTIONS, REPORT_TEMPLATE_VERSION, type ReportKind, type ReportReference, type ReportSnapshot } from '@remove/shared-types';

const METRICS = ['SHOULDER_TILT_DEG', 'SHOULDER_HEIGHT_OFFSET_RATIO', 'HIP_LINE_TILT_DEG', 'FRONT_TRUNK_LEAN_DEG', 'HEAD_TILT_2D_DEG'];
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export interface FixtureOptions {
  kind?: ReportKind;
  /** 자세 측정 횟수 */
  points?: number;
  metrics?: number;
  groups?: number;
  missing?: boolean;
  note?: string;
  notes?: number;
  name?: string;
  copilot?: string[];
}
/** 렌더링·내용 시험용 스냅샷(지어낸 값). 실제 서비스가 만든 스냅샷 시험은 *.reports-spec.ts에서 DB로 한다. */
export function snapshotFixture(o: FixtureOptions = {}): ReportSnapshot {
  const n = o.points ?? 3;
  const kind = o.kind ?? 'COMPREHENSIVE_REPORT';
  const at = (i: number) => new Date(Date.UTC(2026, 11, 1, 3) + (i * 29 * 86_400_000) / Math.max(1, n)).toISOString();
  const references: ReportReference[] = Array.from({ length: n }, (_, i) => ({ no: i + 1, kind: 'ANALYSIS', sourceId: id(i + 1), version: '1.0.0', occurredAt: at(i), label: '자세 분석 결과' }));
  const noteCount = o.notes ?? 1;
  for (let i = 0; i < noteCount; i++) references.push({ no: references.length + 1, kind: 'SOAP', sourceId: id(1000 + i), version: '1', occurredAt: '2026-12-28T03:00:00.000Z', label: '승인된 치료 일지' });
  if (o.copilot) references.push({ no: references.length + 1, kind: 'COPILOT_DRAFT', sourceId: id(2000), version: '1', occurredAt: '2026-12-29T03:00:00.000Z', label: '승인된 Copilot 정리' });
  const defs = METRICS.slice(0, o.metrics ?? 2).map((m) => analyticsMetric(m)!);
  const series = n ? defs.flatMap((m, k) => Array.from({ length: o.groups ?? 1 }, (_, g) => ({ m, g, points: Array.from({ length: n }, (_, i): AnalyticsPoint => ({ measuredAt: at(i), value: o.missing ? null : 5 - i * 0.1 + k, unit: m.unit, quality: i % 5 === 4 ? 'LIMITED' : 'OK', review: 'REVIEWED', sourceId: id(i + 1), algorithmVersion: '1.0.0' })) }))) : [];
  const head = (s: (typeof series)[number]) => ({ source: 'POSTURE' as const, metricId: s.m.metricId, groupKey: `g${s.g}` });
  const sections = [...(REPORT_KIND_DEFINITIONS[kind].selectable ? REPORT_SECTIONS : REPORT_KIND_DEFINITIONS[kind].sections)];
  const has = (k: string) => (sections as string[]).includes(k);
  const reportingPeriod = { key: 'CUSTOM', from: '2026-12-01', to: '2026-12-30', timezone: 'Asia/Seoul' } as ReportSnapshot['analytics']['reportingPeriod'];
  return {
    schemaVersion: '1.0', reportNumber: 'RM-2027-ABCDEFGH', reportVersion: 1, kind, title: REPORT_KIND_DEFINITIONS[kind].label, createdAt: '2027-01-01T03:00:00.000Z', templateVersion: REPORT_TEMPLATE_VERSION, metricVersion: '1.0',
    organizationName: '[DEMO] 시험 기관', patient: { code: 'DEMO-001', name: o.name ?? '가상 환자' }, authorName: '가상 치료사', containsSyntheticRecords: true, aiOverviewRequested: Boolean(o.copilot), references,
    copilotDrafts: o.copilot ? [{ refNo: references.length, approvedAt: '2026-12-29T03:00:00.000Z', title: '기록 정리', claims: o.copilot }] : [],
    notes: has('CONSULTATION') ? Array.from({ length: noteCount }, (_, i) => ({ refNo: n + i + 1, revision: 1, consultedAt: '2026-12-28T03:00:00.000Z', approvedAt: '2026-12-28T04:00:00.000Z', sections: { subjective: [o.note ?? '어깨가 뻐근하다고 말함.'], objective: null, assessment: null, plan: ['다음 방문 때 다시 촬영함.'] } })) : [],
    analytics: {
      contractVersion: '1.0', patientReference: { patientId: id(9001), patientCode: 'DEMO-001' }, organizationReference: { organizationId: id(9002), name: '[DEMO] 시험 기관' }, reportingPeriod, selectedSections: sections, metricDefinitions: defs,
      timeSeries: series.map((s) => ({ ...head(s), groupLabel: s.g ? `정면 · 조건 ${s.g}` : '정면', points: s.points, totalSessions: n })),
      aggregateMetrics: series.map((s) => {
        const v = s.points.flatMap((p) => (p.value === null ? [] : [p.value])).toSorted((a, b) => a - b);
        return { ...head(s), aggregate: { sessions: v.length, missing: n - v.length, latest: s.points.at(-1)!.value, latestAt: at(n - 1), median: v[Math.floor(v.length / 2)] ?? null, min: v[0] ?? null, max: v.at(-1) ?? null, q1: null, q3: null, iqr: null, mad: null } };
      }),
      comparisonResults: series.map((s) => ({ ...head(s), change: n > 1 && !o.missing ? { status: 'COMPARABLE', reasons: [], previous: 5, current: 4.9, previousAt: at(n - 2), currentAt: at(n - 1), delta: -0.1, percent: null } : { status: 'NOT_COMPARABLE', reasons: ['NO_BASELINE'], previous: null, current: null, previousAt: null, currentAt: null, delta: null, percent: null } })),
      exercise: null, consultation: has('CONSULTATION') ? ({ period: reportingPeriod, generatedAt: '2027-01-01T03:00:00.000Z', consultations: { total: noteCount, cancelled: 0 } } as never) : null,
      dataQuality: has('DATA_QUALITY') ? ([{ source: 'POSTURE', counts: { sessions: n, confirmed: n, pendingReview: 0, rejected: 0, limitedQuality: 0, insufficientQuality: 0 }, missingMetrics: [] }] as never) : [],
      reviewedRecords: { measurementSessions: n, confirmedNotes: noteCount, approvedCopilotDrafts: o.copilot ? 1 : 0 }, evidenceReferences: [], limitations: ['VIDEO_ESTIMATE_2D', 'NOT_A_DIAGNOSIS'], sourceVersions: [],
    },
  };
}
