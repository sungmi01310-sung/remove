/**
 * STEP 19 임상 리포트 계약.
 * - 숫자는 STEP 18 통계 서비스가 만든 스냅샷에서만 온다. 언어 모델은 숫자나 HTML을 만들지 않는다.
 * - 진단·정상 여부·위험도·치료 효과 필드는 없다. 병원 공식 문서나 법적 증명이 아니다.
 */
import type { AnalyticsPeriodKey } from './analytics-period.js';
import type { AnalyticsReportInput, AnalyticsReportSection, AnalyticsUnit } from './analytics.js';
import type { IsoDateTime, Uuid } from './common.js';
import type { ReportLinePoint } from './report-chart.js';

export const REPORT_SCHEMA_VERSION = '1.0';
/** 문서 구성이나 모양을 바꾸면 올린다 */
export const REPORT_TEMPLATE_VERSION = '1.0.0';

export const REPORT_KINDS = ['COMPREHENSIVE_REPORT', 'POSTURE_REPORT', 'MOTION_REPORT', 'GAIT_REPORT', 'EXERCISE_ACTIVITY_REPORT', 'CONSULTATION_REPORT', 'CONSULTATION_BRIEF', 'PERIODIC_SUMMARY'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
/** Copilot 정리는 includeAiOverview로만 넣는다 */
export const REPORT_SECTIONS = ['POSTURE', 'MOTION', 'GAIT', 'EXERCISE', 'CONSULTATION', 'DATA_QUALITY'] as const satisfies readonly AnalyticsReportSection[];
export type ReportSectionKey = (typeof REPORT_SECTIONS)[number];
const MEASURED = ['POSTURE', 'MOTION', 'GAIT'] as const;
export interface ReportKindDefinition {
  label: string;
  description: string;
  sections: readonly ReportSectionKey[];
  /** 고를 수 있는가. 아니면 sections를 그대로 쓴다 */
  selectable: boolean;
  /** BRIEF: 그래프와 기록 목록을 빼고 표만 */
  detail: 'FULL' | 'BRIEF';
}
export const REPORT_KIND_DEFINITIONS: Record<ReportKind, ReportKindDefinition> = {
  COMPREHENSIVE_REPORT: { label: '종합 리포트', description: '측정·운동·상담 기록을 함께 정리합니다.', sections: REPORT_SECTIONS, selectable: true, detail: 'FULL' },
  POSTURE_REPORT: { label: '자세 분석 리포트', description: '확정된 자세 측정값의 변화와 촬영 기록입니다.', sections: ['POSTURE', 'DATA_QUALITY'], selectable: false, detail: 'FULL' },
  MOTION_REPORT: { label: '운동 동작 리포트', description: '확정된 운동 동작 분석값과 촬영 기록입니다.', sections: ['MOTION', 'DATA_QUALITY'], selectable: false, detail: 'FULL' },
  GAIT_REPORT: { label: '보행 분석 리포트', description: '확정된 보행 분석값과 촬영 기록입니다.', sections: ['GAIT', 'DATA_QUALITY'], selectable: false, detail: 'FULL' },
  EXERCISE_ACTIVITY_REPORT: { label: '운동 수행 리포트', description: '재활 운동 일정과 수행 기록입니다.', sections: ['EXERCISE'], selectable: false, detail: 'FULL' },
  CONSULTATION_REPORT: { label: '상담 기록 리포트', description: '승인된 치료 일지를 고치지 않고 옮깁니다.', sections: ['CONSULTATION'], selectable: false, detail: 'FULL' },
  CONSULTATION_BRIEF: { label: '상담 준비 요약', description: '다음 상담 전에 볼 최근 기록을 짧게 정리합니다.', sections: [...MEASURED, 'EXERCISE', 'CONSULTATION'], selectable: true, detail: 'BRIEF' },
  PERIODIC_SUMMARY: { label: '기간 요약', description: '기간 안의 기록 건수와 최근 값만 정리합니다.', sections: [...MEASURED, 'EXERCISE', 'CONSULTATION', 'DATA_QUALITY'], selectable: true, detail: 'BRIEF' },
};

export const REPORT_VERSION_STATUSES = ['DRAFT', 'WAITING_FOR_REVIEW', 'APPROVED', 'QUEUED', 'GENERATING', 'VALIDATING', 'READY', 'FAILED', 'REVOKED', 'DELETING', 'DELETED'] as const;
export type ReportVersionStatus = (typeof REPORT_VERSION_STATUSES)[number];
export const REPORT_STATUS_LABELS: Record<ReportVersionStatus, string> = {
  DRAFT: '초안', WAITING_FOR_REVIEW: '검토 대기', APPROVED: '승인됨', QUEUED: 'PDF 대기 중', GENERATING: 'PDF 만드는 중', VALIDATING: 'PDF 확인 중', READY: '완료', FAILED: 'PDF 만들기 실패', REVOKED: '반려됨', DELETING: '삭제 중', DELETED: '삭제됨',
};
/** 서버가 처리하고 있어 잠시 뒤 바뀔 상태 */
export const REPORT_WORKING_STATUSES: readonly ReportVersionStatus[] = ['APPROVED', 'QUEUED', 'GENERATING', 'VALIDATING'];
export const REPORT_PUBLICATION_STATUSES = ['NOT_PUBLISHED', 'PUBLISHED', 'REVOKED'] as const;
export type ReportPublicationStatus = (typeof REPORT_PUBLICATION_STATUSES)[number];
export const REPORT_REVIEW_DECISIONS = ['APPROVE', 'REQUEST_CHANGES', 'REJECT'] as const;
export type ReportReviewDecision = (typeof REPORT_REVIEW_DECISIONS)[number];

// ── 스냅샷(만든 시점의 값과 출처) ───────────────────────────────────────────

export type ReportEvidenceKind = 'ANALYSIS' | 'SOAP' | 'COPILOT_DRAFT';
export interface ReportReference {
  /** 문서에 [1]처럼 찍는 번호 */
  no: number;
  kind: ReportEvidenceKind;
  sourceId: Uuid;
  version: string;
  occurredAt: IsoDateTime;
  /** 문서에 보이는 이름(내부 ID 없음) */
  label: string;
}
export const SOAP_KEYS = ['subjective', 'objective', 'assessment', 'plan'] as const;
export type SoapKey = (typeof SOAP_KEYS)[number];
export interface ReportSnapshot {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  reportNumber: string;
  reportVersion: number;
  kind: ReportKind;
  title: string;
  createdAt: IsoDateTime;
  templateVersion: string;
  metricVersion: string;
  organizationName: string;
  patient: { code: string; name: string };
  authorName: string;
  /** 합성(가상) 기록이 하나라도 들어 있다 */
  containsSyntheticRecords: boolean;
  analytics: AnalyticsReportInput;
  /** 승인된 치료 일지 원문. 고치거나 요약하지 않는다. null은 '기록 없음' */
  notes: { refNo: number; revision: number; consultedAt: IsoDateTime; approvedAt: IsoDateTime; sections: Record<SoapKey, string[] | null> }[];
  /** 치료사가 이미 승인한 Copilot 정리. 리포트를 위해 모델을 새로 부르지 않는다 */
  copilotDrafts: { refNo: number; approvedAt: IsoDateTime; title: string; claims: string[] }[];
  aiOverviewRequested: boolean;
  references: ReportReference[];
}

// ── 문서 내용(정해진 요소만) ─────────────────────────────────────────────────

export const REPORT_SECTION_TYPES = ['OVERVIEW', 'AI_OVERVIEW', 'POSTURE', 'MOTION', 'GAIT', 'EXERCISE', 'CONSULTATION', 'DATA_QUALITY', 'THERAPIST_COMMENT', 'LIMITATIONS', 'EVIDENCE_REFERENCES'] as const;
export type ReportSectionType = (typeof REPORT_SECTION_TYPES)[number];
export type ReportOrigin = 'TEMPLATE' | 'THERAPIST' | 'APPROVED_RECORD' | 'AI_ASSISTED';
export type ReportElement =
  | { type: 'HEADING'; text: string }
  | { type: 'PARAGRAPH'; label: string | null; text: string; origin: ReportOrigin; refs: number[] }
  | { type: 'STATS'; items: { label: string; value: string; raw: number | null; refs: number[] }[] }
  | { type: 'TABLE'; caption: string; columns: { label: string; align: 'left' | 'right'; width?: number }[]; rows: string[][] }
  | { type: 'LINE_CHART'; metricId: string; title: string; subtitle: string; unit: AnalyticsUnit; precision: number; points: ReportLinePoint[]; refs: number[] }
  | { type: 'BAR_CHART'; title: string; bars: { label: string; value: number }[] }
  | { type: 'WARNING'; text: string }
  | { type: 'NOTE'; text: string };
export interface ReportSection {
  type: ReportSectionType;
  title: string;
  elements: ReportElement[];
}
export interface ReportContent {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  title: string;
  sections: ReportSection[];
}

/** 1,2,3,5 → "1–3, 5" */
export function refText(refs: readonly number[]): string {
  const s = [...new Set(refs)].toSorted((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length; ) {
    let j = i;
    while (s[j + 1] === s[j]! + 1) j++;
    out.push(j - i >= 2 ? `${s[i]}–${s[j]}` : s.slice(i, j + 1).join(', '));
    i = j + 1;
  }
  return out.join(', ');
}

// ── API ──────────────────────────────────────────────────────────────────────

export interface CreateReportRequest {
  clientRequestId: Uuid;
  patientId: Uuid;
  kind: ReportKind;
  period: AnalyticsPeriodKey;
  from?: string;
  to?: string;
  sections?: ReportSectionKey[];
  includeAiOverview?: boolean;
  comment?: string;
}
export interface ReportArtifactView {
  sizeBytes: number;
  pageCount: number;
  sha256: string;
  createdAt: IsoDateTime;
}
export interface ReportVersionSummary {
  version: number;
  status: ReportVersionStatus;
  periodFrom: string | null;
  periodTo: string;
  createdAt: IsoDateTime;
  approvedAt: IsoDateTime | null;
  errorCode: string | null;
  errorMessage: string | null;
  artifact: ReportArtifactView | null;
}
export interface ReportReviewView {
  decision: ReportReviewDecision;
  comment: string | null;
  reviewerName: string;
  createdAt: IsoDateTime;
}
export interface ReportSummary {
  id: Uuid;
  reportNumber: string;
  kind: ReportKind;
  title: string;
  patient: { id: Uuid; code: string; name: string };
  authorName: string;
  publication: ReportPublicationStatus;
  publishedVersion: number | null;
  createdAt: IsoDateTime;
  latest: ReportVersionSummary;
}
export interface ReportDetail extends ReportSummary {
  versions: ReportVersionSummary[];
  publications: { status: ReportPublicationStatus; version: number; actorName: string; createdAt: IsoDateTime }[];
}
export interface ReportVersionDetail extends ReportVersionSummary {
  reportId: Uuid;
  reportNumber: string;
  request: { period: AnalyticsPeriodKey; sections: ReportSectionKey[]; includeAiOverview: boolean };
  comment: string | null;
  content: ReportContent;
  snapshotHash: string;
  contentHash: string;
  templateVersion: string;
  containsSyntheticRecords: boolean;
  /** 만든 뒤 바뀌거나 제외된 출처 번호. 하나라도 있으면 승인할 수 없다 */
  changedReferences: number[];
  reviews: ReportReviewView[];
}
export interface MyReport {
  id: Uuid;
  reportNumber: string;
  title: string;
  kind: ReportKind;
  periodFrom: string | null;
  periodTo: string;
  publishedAt: IsoDateTime;
  sizeBytes: number;
  pageCount: number;
}
/** 관리자 운영 수치. 환자·치료사·리포트 번호와 내용은 없다 */
export interface AdminReportOperations {
  from: string | null;
  to: string;
  generatedAt: IsoDateTime;
  byStatus: { status: ReportVersionStatus; count: number }[];
  byKind: { kind: ReportKind; count: number }[];
  jobs: { succeeded: number; failed: number; open: number };
  failures: { code: string; count: number }[];
  render: { samples: number; p50Ms: number | null; p95Ms: number | null };
  endToEnd: { samples: number; p50Ms: number | null; p95Ms: number | null };
  files: { count: number; totalBytes: number; medianBytes: number | null; medianPages: number | null; maxPages: number | null };
  published: number;
}
