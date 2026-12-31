import { Injectable } from '@nestjs/common';
import { type AgentDraftContent, type AnalyticsPeriod, type AnalyticsReportSection, analyticsMetric, ANALYTICS_CONTRACT_VERSION, type ConsentType, REPORT_KIND_DEFINITIONS, REPORT_SCHEMA_VERSION, REPORT_TEMPLATE_VERSION, type ReportKind, type ReportReference, type ReportSectionKey, type ReportSnapshot, SOAP_KEYS, type SoapKey, type TherapyNoteSections } from '@remove/shared-types';
import { AnalyticsService } from '../analytics/analytics.service.js';
import { ClockService } from '../common/time/clock.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { plain, SOURCE_NAMES } from './report-content.js';

type Tx = Prisma.TransactionClient;
export interface ReportOwner {
  organizationId: string;
  patientId: string;
  therapistId: string;
  membershipId: string;
}
export interface StoredReference {
  refNo: number;
  kind: string;
  sourceId: string;
  sourceVersion: string;
}

/** 리포트의 근거: 스냅샷 만들기와 '지금도 유효한가' 확인. 숫자는 STEP 18 통계 서비스만 만든다. */
@Injectable()
export class ReportSourcesService {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly clock: ClockService,
  ) {}

  /** REPEATABLE READ 트랜잭션 안에서 불러야 모든 값이 같은 시점이다. 권한은 부르는 쪽이 먼저 확인한다. */
  async snapshot(tx: Tx, who: ReportOwner, r: { reportNumber: string; version: number; kind: ReportKind; period: AnalyticsPeriod; sections: ReportSectionKey[]; includeAiOverview: boolean }): Promise<{ snapshot: ReportSnapshot; requiredConsents: ConsentType[] }> {
    const sections: AnalyticsReportSection[] = [...r.sections, ...(r.includeAiOverview ? (['COPILOT'] as const) : [])];
    const analytics = await this.analytics.reportInput(tx, who, r.period, sections);
    const sourceOf = new Map(analytics.timeSeries.flatMap((s) => s.points.map((p) => [p.sourceId, s.source] as const)));
    const rank = (e: { kind: string; sourceId: string }) => (e.kind === 'ANALYSIS' ? ['POSTURE', 'MOTION', 'GAIT'].indexOf(sourceOf.get(e.sourceId) ?? '') : e.kind === 'SOAP' ? 3 : 4);
    const references: ReportReference[] = analytics.evidenceReferences
      // 종류별로 묶어 번호가 이어지게 한다(자세 1–7, 보행 8–12 …)
      .toSorted((a, b) => rank(a) - rank(b) || (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : a.sourceId < b.sourceId ? -1 : 1))
      .map((e, i) => ({ no: i + 1, kind: e.kind, sourceId: e.sourceId, version: e.version, occurredAt: e.occurredAt, label: e.kind === 'SOAP' ? '승인된 치료 일지' : e.kind === 'COPILOT_DRAFT' ? '승인된 Copilot 정리' : `${SOURCE_NAMES[sourceOf.get(e.sourceId)!]} 분석 결과` }));
    const refNo = new Map(references.map((x) => [x.sourceId, x.no]));
    const ids = (kind: string) => references.filter((x) => x.kind === kind).map((x) => x.sourceId);

    const noteRows = await tx.therapyNote.findMany({
      where: { organizationId: who.organizationId, patientId: who.patientId, id: { in: ids('SOAP') } },
      select: { id: true, currentRevision: true, approvedAt: true, createdAt: true, transcript: { select: { origin: true } }, transcriptId: true, consultation: { select: { startedAt: true, createdAt: true } }, revisions: { orderBy: { version: 'desc' }, take: 1, select: { version: true, sections: true } } },
    });
    const notes = noteRows.map((n) => {
      const [rev] = n.revisions;
      if (!rev || rev.version !== n.currentRevision) throw new Error('REPORT_NOTE_REVISION_MISMATCH');
      const s = rev.sections as unknown as TherapyNoteSections;
      return {
        refNo: refNo.get(n.id)!, revision: n.currentRevision, consultedAt: (n.consultation?.startedAt ?? n.consultation?.createdAt ?? n.createdAt).toISOString(), approvedAt: n.approvedAt!.toISOString(),
        sections: Object.fromEntries(SOAP_KEYS.map((k) => [k, s[k]?.status === 'DOCUMENTED' && s[k].items.length ? s[k].items.map((i) => i.text) : null])) as Record<SoapKey, string[] | null>,
      };
    });
    const runs = await tx.agentRun.findMany({ where: { organizationId: who.organizationId, id: { in: ids('COPILOT_DRAFT') } }, select: { id: true, isMock: true, resultDraft: { select: { content: true } } } });
    const copilotDrafts = references.filter((x) => x.kind === 'COPILOT_DRAFT').map((x) => {
      const c = runs.find((q) => q.id === x.sourceId)!.resultDraft!.content as unknown as AgentDraftContent;
      return { refNo: x.no, approvedAt: x.occurredAt, title: plain(c.title), claims: c.sections.flatMap((s) => s.claims.map((q) => plain(q.text))) };
    });
    const [organization, patient, author, synthetic] = await Promise.all([
      tx.organization.findUniqueOrThrow({ where: { id: who.organizationId }, select: { name: true } }),
      tx.patient.findFirstOrThrow({ where: { id: who.patientId, organizationId: who.organizationId }, select: { displayName: true, patientCode: true } }),
      tx.therapist.findFirstOrThrow({ where: { id: who.therapistId, organizationId: who.organizationId }, select: { displayName: true } }),
      tx.analysisResult.count({ where: { organizationId: who.organizationId, id: { in: ids('ANALYSIS') }, motionSession: { inferenceSource: 'SYNTHETIC_TEST' } } }),
    ]);
    const kinds = new Set(references.map((x) => x.kind));
    const snapshot: ReportSnapshot = {
      schemaVersion: REPORT_SCHEMA_VERSION, reportNumber: r.reportNumber, reportVersion: r.version, kind: r.kind, title: REPORT_KIND_DEFINITIONS[r.kind].label, createdAt: this.clock.now().toISOString(), templateVersion: REPORT_TEMPLATE_VERSION, metricVersion: ANALYTICS_CONTRACT_VERSION,
      organizationName: organization.name, patient: { code: patient.patientCode, name: patient.displayName }, authorName: author.displayName,
      containsSyntheticRecords: synthetic > 0 || noteRows.some((n) => n.transcript?.origin === 'SYNTHETIC') || runs.some((q) => q.isMock) || organization.name.startsWith('[DEMO]'),
      analytics, notes: notes.toSorted((a, b) => a.refNo - b.refNo), copilotDrafts, aiOverviewRequested: r.includeAiOverview, references,
    };
    return {
      // DB를 다녀와도 해시가 같도록 JSON으로 표현되는 값만 남긴다
      snapshot: JSON.parse(JSON.stringify(snapshot)) as ReportSnapshot,
      requiredConsents: [
        ...(kinds.has('ANALYSIS') ? (['AI_PROCESSING', 'LANDMARK_DATA_STORAGE'] as const) : []),
        ...(noteRows.some((n) => n.transcriptId) ? (['CONSULTATION_TRANSCRIPT_STORAGE'] as const) : []),
        ...(kinds.has('COPILOT_DRAFT') ? (['AI_COPILOT_RECORD_SYNTHESIS'] as const) : []),
      ],
    };
  }

  /**
   * 근거의 지금 상태.
   * - changed: 다시 검토·재분석·수정되어 스냅샷과 달라진 것(승인을 막는다. 이미 승인한 문서는 그때의 기록으로 남는다)
   * - withdrawn: 검토에서 제외되었거나 없어진 것(내려받기도 막는다)
   */
  async state(db: Tx, organizationId: string, refs: StoredReference[]): Promise<{ changed: number[]; withdrawn: number[] }> {
    const changed = new Set<number>();
    const withdrawn = new Set<number>();
    const of = (kind: string) => refs.filter((r) => r.kind === kind);
    const analyses = of('ANALYSIS');
    if (analyses.length) {
      const rows = await db.$queryRaw<{ id: string; decision: string | null; newer: boolean }[]>`
        SELECT r.id, (SELECT v.decision::text FROM analysis_result_reviews v WHERE v.analysis_result_id = r.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS decision,
          EXISTS (SELECT 1 FROM analysis_results n WHERE n.organization_id = r.organization_id AND n.motion_session_id = r.motion_session_id AND n.analysis_type = r.analysis_type AND (n.created_at, n.id) > (r.created_at, r.id)
            AND (SELECT v.decision FROM analysis_result_reviews v WHERE v.analysis_result_id = n.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) = 'REVIEWED') AS newer
        FROM analysis_results r WHERE r.organization_id = ${organizationId}::uuid AND r.id = ANY(${analyses.map((a) => a.sourceId)}::uuid[])`;
      for (const a of analyses) {
        const row = rows.find((x) => x.id === a.sourceId);
        if (row?.decision !== 'REVIEWED') withdrawn.add(a.refNo);
        if (row?.decision !== 'REVIEWED' || row.newer) changed.add(a.refNo);
      }
    }
    const soap = of('SOAP');
    if (soap.length) {
      const rows = await db.therapyNote.findMany({ where: { organizationId, id: { in: soap.map((s) => s.sourceId) }, status: 'APPROVED' }, select: { id: true, currentRevision: true } });
      for (const s of soap) {
        const row = rows.find((x) => x.id === s.sourceId);
        if (!row) withdrawn.add(s.refNo);
        if (!row || String(row.currentRevision) !== s.sourceVersion) changed.add(s.refNo);
      }
    }
    const drafts = of('COPILOT_DRAFT');
    if (drafts.length) {
      const rows = await db.agentRun.findMany({ where: { organizationId, id: { in: drafts.map((d) => d.sourceId) }, status: { in: ['COMPLETED', 'PARTIAL'] }, thread: { status: { not: 'DELETED' } } }, select: { id: true } });
      for (const d of drafts) if (!rows.some((x) => x.id === d.sourceId)) changed.add(d.refNo);
    }
    const sort = (s: Set<number>) => [...s].toSorted((a, b) => a - b);
    return { changed: sort(changed), withdrawn: sort(withdrawn) };
  }

  /** 등록되지 않은 지표가 들어오면 문서를 만들지 않는다 */
  unknownMetrics = (s: ReportSnapshot): string[] => s.analytics.metricDefinitions.filter((m) => !analyticsMetric(m.metricId)).map((m) => m.metricId);
}
