import {
  type AnalyticsAggregate, type AnalyticsComparison, type AnalyticsMetricDefinition, canonicalJson, COMPARISON_REASON_LABELS, deltaText, localDate, type MeasurementSource, refText, REPORT_KIND_DEFINITIONS, REPORT_SCHEMA_VERSION, type ReportContent, type ReportElement,
  type ReportSection, type ReportSnapshot, SOAP_KEYS, type SoapKey, valueText,
} from '@remove/shared-types';
import { createHash } from 'node:crypto';

export const hashOf = (v: unknown): string => createHash('sha256').update(canonicalJson(v), 'utf8').digest('hex');

/** 제어 문자와 글 방향을 바꾸는 문자를 뺀다. HTML은 렌더러가 글자로만 넣는다. */
// oxlint-disable-next-line no-control-regex
export const plain = (s: string): string => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '').trim();

export const SOURCE_NAMES: Record<MeasurementSource, string> = { POSTURE: '자세', MOTION: '운동 동작', GAIT: '보행' };
export const LIMITATION_TEXT: Record<string, string> = {
  VIDEO_ESTIMATE_2D: '측정값은 카메라 한 대의 영상에서 추정한 2차원 값입니다. 임상 관절가동범위(ROM)나 검사 장비로 잰 값이 아닙니다.',
  CAMERA_ROLL_UNVERIFIED: '카메라가 수평이었는지는 확인하지 않았습니다. 기울기는 영상의 수평선을 기준으로 계산했습니다.',
  NOT_A_DIAGNOSIS: '값의 차이는 산술 차이입니다. 정상 여부, 좋아짐·나빠짐, 치료 효과를 뜻하지 않습니다.',
  GAIT_EVENTS_ESTIMATED: '보행 시점은 영상에서 추정한 것입니다. 발이 땅에 닿은 시각을 센서로 잰 것이 아닙니다.',
  NO_DISTANCE_OR_SPEED: '거리 기준이 없어 보폭과 보행 속도는 계산하지 않았습니다.',
  EXERCISE_SELF_REPORTED: '운동 수행 기록에는 환자가 직접 입력한 값이 들어 있습니다.',
  LIMITED_QUALITY_INCLUDED: '촬영 품질이 제한적인 측정이 들어 있습니다. 그래프에서 빈 동그라미로 표시했습니다.',
};
const SOAP_LABELS: Record<SoapKey, string> = { subjective: 'S 주관적 정보', objective: 'O 객관적 정보', assessment: 'A 평가', plan: 'P 계획' };
const QUALITY = { OK: '충분', LIMITED: '제한적', INSUFFICIENT: '부족' } as const;
const dot = (day: string) => day.replaceAll('-', '.');

function changeText(c: AnalyticsComparison, m: AnalyticsMetricDefinition): string {
  if (c.status === 'NOT_COMPARABLE' || c.delta === null) return c.reasons.includes('NO_BASELINE') ? '앞 기록 없음' : (c.reasons.map((r) => COMPARISON_REASON_LABELS[r])[0] ?? '비교하지 않음');
  return `${deltaText(c.delta, m.unit, m.displayPrecision)}${c.percent === null ? '' : ` (${c.percent > 0 ? '+' : ''}${c.percent.toFixed(1)}%)`}${c.status === 'LIMITED' ? ' *' : ''}`;
}
function spreadText(a: AnalyticsAggregate, m: AnalyticsMetricDefinition): string {
  const t = (v: number | null) => valueText(v, m.unit, m.displayPrecision);
  if (a.min === null) return '측정값 없음';
  // 단위는 한 번만 적는다
  const range = a.sessions < 2 ? '' : t(a.min) === t(a.max) ? t(a.max) : `${valueText(a.min, 'ratio', m.displayPrecision)} ~ ${m.supportedAggregation.includes('MEDIAN') ? valueText(a.max, 'ratio', m.displayPrecision) : t(a.max)}`;
  if (!m.supportedAggregation.includes('MEDIAN')) return range || '–';
  return a.sessions > 1 && range !== t(a.median) ? `${t(a.median)} (${range})` : t(a.median);
}

/**
 * 스냅샷 → 문서 내용. 같은 스냅샷이면 언제나 같은 결과다(시각·난수·DB·모델을 쓰지 않는다).
 * 숫자는 스냅샷의 값을 통계 화면과 같은 함수로 적는다.
 */
export function buildReportContent(s: ReportSnapshot, comment: string | null): ReportContent {
  const a = s.analytics;
  const brief = REPORT_KIND_DEFINITIONS[s.kind].detail === 'BRIEF';
  const has = (k: string) => (a.selectedSections as string[]).includes(k);
  const day = (iso: string) => localDate(new Date(iso), a.reportingPeriod.timezone);
  const refOf = new Map(s.references.map((r) => [r.sourceId, r.no]));
  const sections: ReportSection[] = [];
  const p = (text: string, o: { origin?: 'TEMPLATE' | 'THERAPIST' | 'APPROVED_RECORD' | 'AI_ASSISTED'; label?: string; refs?: number[] } = {}): ReportElement => ({ type: 'PARAGRAPH', label: o.label ?? null, text, origin: o.origin ?? 'TEMPLATE', refs: o.refs ?? [] });

  // ── 개요: 정해진 문장에 건수만 채운다 ──
  const overview: ReportElement[] = [];
  const counts: string[] = [];
  const sessionsOf = (src: MeasurementSource) => new Set(a.timeSeries.filter((x) => x.source === src).flatMap((x) => x.points.map((q) => q.sourceId)));
  for (const src of ['POSTURE', 'MOTION', 'GAIT'] as const) if (has(src)) counts.push(`${SOURCE_NAMES[src]} 측정 ${sessionsOf(src).size}회`);
  if (a.exercise) counts.push(`운동 수행 기록 ${a.exercise.sessions}회`);
  if (a.consultation) counts.push(`상담 ${a.consultation.consultations.total - a.consultation.consultations.cancelled}회`, `승인된 치료 일지 ${a.reviewedRecords.confirmedNotes}건`);
  overview.push(p(`이 기간의 확정 기록은 ${counts.join(', ')}입니다.${['POSTURE', 'MOTION', 'GAIT'].some(has) ? ' 측정값은 치료사가 검토를 마친 결과만 담았습니다.' : ''}`));
  if (s.containsSyntheticRecords) overview.push({ type: 'WARNING', text: '가상 기록이 들어 있습니다. 실제 환자의 기록이 아닙니다.' });
  sections.push({ type: 'OVERVIEW', title: '개요', elements: overview });

  if (s.aiOverviewRequested) {
    const els: ReportElement[] = s.copilotDrafts.length
      ? [
          { type: 'NOTE', text: 'AI Copilot이 정리하고 치료사가 승인한 내용입니다. 이 리포트를 위해 새로 만든 문장이 아닙니다.' },
          ...s.copilotDrafts.flatMap((d): ReportElement[] => [{ type: 'HEADING', text: `${d.title} (${dot(day(d.approvedAt))} 승인)` }, ...d.claims.map((c) => p(c, { origin: 'AI_ASSISTED', refs: [d.refNo] }))]),
        ]
      : [{ type: 'NOTE', text: '이 기간에 승인된 Copilot 정리가 없어 넣지 않았습니다.' }];
    sections.push({ type: 'AI_OVERVIEW', title: 'AI 보조 요약', elements: els });
  }

  // ── 측정 ──
  for (const src of ['POSTURE', 'MOTION', 'GAIT'] as const) {
    if (!has(src)) continue;
    const series = a.timeSeries.filter((x) => x.source === src);
    const els: ReportElement[] = [];
    if (!series.length) els.push({ type: 'NOTE', text: '이 기간에 확정된 측정이 없습니다.' });
    else {
      const rows: string[][] = [];
      const charts: ReportElement[] = [];
      let limited = false;
      for (const x of series) {
        const m = a.metricDefinitions.find((d) => d.metricId === x.metricId)!;
        const agg = a.aggregateMetrics.find((g) => g.metricId === x.metricId && g.groupKey === x.groupKey)!.aggregate;
        const change = a.comparisonResults.find((g) => g.metricId === x.metricId && g.groupKey === x.groupKey)!.change;
        const valued = x.points.filter((q) => q.value !== null);
        const refs = valued.map((q) => refOf.get(q.sourceId)!);
        limited ||= change.status === 'LIMITED';
        rows.push([m.label, x.groupLabel, String(agg.sessions), valueText(agg.latest, m.unit, m.displayPrecision), spreadText(agg, m), changeText(change, m), refText(refs) || '–']);
        if (!brief && valued.length >= 2)
          charts.push({ type: 'LINE_CHART', metricId: m.metricId, title: m.label, subtitle: x.groupLabel, unit: m.unit, precision: m.displayPrecision, points: x.points.map((q) => ({ at: q.measuredAt, day: day(q.measuredAt), value: q.value, limited: q.quality !== 'OK' })), refs });
      }
      els.push({
        type: 'TABLE', caption: `${SOURCE_NAMES[src]} 측정값 요약`,
        columns: [{ label: '항목', align: 'left', width: 24 }, { label: '조건', align: 'left', width: 15 }, { label: '횟수', align: 'right', width: 6 }, { label: '최근 값', align: 'right', width: 12 }, { label: '중앙값(범위)', align: 'right', width: 21 }, { label: '직전과의 차이', align: 'right', width: 13 }, { label: '출처', align: 'left', width: 9 }],
        rows,
      });
      if (limited) els.push({ type: 'NOTE', text: '* 표시는 품질이나 분석 설정이 달라 참고로만 볼 차이입니다.' });
      const cut = series.find((x) => x.totalSessions > x.points.length);
      if (cut) els.push({ type: 'NOTE', text: `그래프에는 최근 ${cut.points.length}회만 그렸습니다. 요약 값은 기간 전체로 계산했습니다.` });
      els.push(...charts);
      if (!brief) {
        const sessions = new Map(series.flatMap((x) => x.points.map((q) => [q.sourceId, { q, group: x.groupLabel }] as const)));
        els.push({
          type: 'TABLE', caption: `${SOURCE_NAMES[src]} 촬영 기록`,
          columns: [{ label: '촬영일', align: 'left', width: 16 }, { label: '조건', align: 'left', width: 44 }, { label: '품질', align: 'left', width: 12 }, { label: '분석 버전', align: 'left', width: 18 }, { label: '출처', align: 'left', width: 10 }],
          rows: [...sessions.values()].toSorted((x, y) => refOf.get(x.q.sourceId)! - refOf.get(y.q.sourceId)!).map(({ q, group }) => [dot(day(q.measuredAt)), group, QUALITY[q.quality], q.algorithmVersion, `${refOf.get(q.sourceId)}`]),
        });
      }
    }
    sections.push({ type: src, title: src === 'POSTURE' ? '자세' : src === 'MOTION' ? '운동 동작' : '보행', elements: els });
  }

  // ── 운동 수행 ──
  if (a.exercise) {
    const e = a.exercise;
    const els: ReportElement[] = [
      {
        type: 'STATS',
        items: [
          { label: '이행률', value: e.completionRate === null ? '기록 없음' : `${e.completionRate}%`, raw: e.completionRate, refs: [] },
          { label: '완료한 일정', value: `${e.counts.completed} / ${e.counts.eligible}`, raw: e.counts.completed, refs: [] },
          { label: '수행 기록', value: `${e.sessions}회`, raw: e.sessions, refs: [] },
          { label: '운동한 날', value: `${e.activeDays}일`, raw: e.activeDays, refs: [] },
        ],
      },
      { type: 'NOTE', text: '이행률은 완료한 일정을 평가 대상 일정으로 나눈 값입니다. 앞으로의 일정과 취소한 일정은 뺐습니다.' },
    ];
    if (!brief && e.buckets.some((b) => b.completed > 0)) els.push({ type: 'BAR_CHART', title: `완료한 일정(${{ DAY: '일별', WEEK: '주별', MONTH: '월별' }[e.bucket]})`, bars: e.buckets.map((b) => ({ label: b.bucket.slice(2).replaceAll('-', '.'), value: b.completed })) });
    if (e.byExercise.length)
      els.push({ type: 'TABLE', caption: '운동별 수행', columns: [{ label: '운동', align: 'left', width: 52 }, { label: '수행', align: 'right', width: 12 }, { label: '완료', align: 'right', width: 12 }, { label: '일부 완료', align: 'right', width: 12 }, { label: '건너뜀', align: 'right', width: 12 }], rows: e.byExercise.map((x) => [plain(x.name), String(x.performances), String(x.completed), String(x.partial), String(x.skipped)]) });
    sections.push({ type: 'EXERCISE', title: '운동 수행', elements: els });
  }

  // ── 상담: 승인된 일지를 그대로 ──
  if (a.consultation) {
    const c = a.consultation;
    const els: ReportElement[] = [
      { type: 'STATS', items: [{ label: '상담', value: `${c.consultations.total - c.consultations.cancelled}회`, raw: c.consultations.total - c.consultations.cancelled, refs: [] }, { label: '승인된 치료 일지', value: `${s.notes.length}건`, raw: s.notes.length, refs: s.notes.map((n) => n.refNo) }] },
    ];
    const notes = brief ? s.notes.slice(-1) : s.notes;
    if (!notes.length) els.push({ type: 'NOTE', text: '이 기간에 승인된 치료 일지가 없습니다.' });
    else els.push({ type: 'NOTE', text: `승인된 치료 일지를 고치거나 요약하지 않고 옮겼습니다.${brief && s.notes.length > 1 ? ' 가장 최근 일지만 실었습니다.' : ''}` });
    for (const n of notes) {
      els.push({ type: 'HEADING', text: `${dot(day(n.consultedAt))} 상담 (승인 ${dot(day(n.approvedAt))}, 수정 ${n.revision}판)` });
      for (const k of SOAP_KEYS) els.push(p(n.sections[k]?.length ? n.sections[k].map(plain).join('\n') : '기록 없음', { origin: 'APPROVED_RECORD', label: SOAP_LABELS[k], refs: [n.refNo] }));
    }
    sections.push({ type: 'CONSULTATION', title: '상담 기록', elements: els });
  }

  if (has('DATA_QUALITY')) {
    const els: ReportElement[] = a.dataQuality.length
      ? [
          {
            type: 'TABLE', caption: '촬영 세션 현황', columns: [{ label: '구분', align: 'left', width: 22 }, ...['촬영', '확정', '검토 전', '검토 제외', '품질 제한적', '품질 부족'].map((label) => ({ label, align: 'right' as const, width: 13 }))],
            rows: a.dataQuality.map((q) => [SOURCE_NAMES[q.source], ...[q.counts.sessions, q.counts.confirmed, q.counts.pendingReview, q.counts.rejected, q.counts.limitedQuality, q.counts.insufficientQuality].map(String)]),
          },
          { type: 'NOTE', text: '검토 전이거나 제외한 측정, 품질이 부족한 측정의 값은 이 리포트에 넣지 않았습니다. 같은 촬영을 다시 분석해도 한 번만 셉니다.' },
        ]
      : [{ type: 'NOTE', text: '이 기간에 촬영한 측정이 없습니다.' }];
    const missing = a.dataQuality.flatMap((q) => q.missingMetrics.map((m) => `${m.label} ${m.sessions}회`));
    if (missing.length) els.push(p(`값을 만들지 못한 항목: ${missing.join(', ')}. 0이 아니라 '측정값 없음'으로 표시했습니다.`));
    sections.push({ type: 'DATA_QUALITY', title: '데이터 품질', elements: els });
  }
  if (comment) sections.push({ type: 'THERAPIST_COMMENT', title: '치료사 의견', elements: [p(plain(comment), { origin: 'THERAPIST' })] });
  const limits = a.limitations.map((l) => LIMITATION_TEXT[l]).filter((t) => t !== undefined);
  if (limits.length) sections.push({ type: 'LIMITATIONS', title: '읽을 때 주의할 점', elements: limits.map((text) => ({ type: 'NOTE' as const, text })) });
  if (s.references.length)
    sections.push({
      type: 'EVIDENCE_REFERENCES', title: '출처',
      elements: [{ type: 'TABLE', caption: '이 리포트가 쓴 기록', columns: [{ label: '번호', align: 'left', width: 10 }, { label: '기록', align: 'left', width: 45 }, { label: '날짜', align: 'left', width: 20 }, { label: '버전', align: 'left', width: 25 }], rows: s.references.map((r) => [String(r.no), r.label, dot(day(r.occurredAt)), r.version]) }],
    });
  return { schemaVersion: REPORT_SCHEMA_VERSION, title: s.title, sections };
}

/**
 * 저장된 내용이 스냅샷에서 나온 것과 완전히 같은지 확인한다(승인할 때와 PDF를 만들기 전).
 * 문제 코드를 돌려준다. 빈 배열이면 정상이다.
 */
export function verifyReport(v: { snapshot: ReportSnapshot; snapshotHash: string; content: ReportContent; contentHash: string; comment: string | null }): string[] {
  const errors: string[] = [];
  if (hashOf(v.snapshot) !== v.snapshotHash) errors.push('SNAPSHOT_HASH');
  if (hashOf(v.content) !== v.contentHash) errors.push('CONTENT_HASH');
  if (hashOf(buildReportContent(v.snapshot, v.comment)) !== v.contentHash) errors.push('CONTENT_NOT_FROM_SNAPSHOT');
  const known = new Set(v.snapshot.references.map((r) => r.no));
  const used = v.content.sections.flatMap((s) => s.elements.flatMap((e) => ('refs' in e ? e.refs : e.type === 'STATS' ? e.items.flatMap((i) => i.refs) : [])));
  if (used.some((n) => !known.has(n))) errors.push('UNKNOWN_REFERENCE');
  return errors;
}
