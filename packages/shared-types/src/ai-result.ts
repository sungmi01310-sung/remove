import type { ReportStatus, ReportType, TherapyNoteStatus } from './enums.js';
import type { IsoDateTime, Uuid } from './common.js';

/** SOAP 항목: 근거 세그먼트 ID 필수. source=MEASUREMENT는 코드가 삽입한 측정값(LLM 생성 아님) */
export interface SoapItem {
  text: string;
  evidenceSegmentIds: Uuid[];
  source?: 'TRANSCRIPT' | 'MEASUREMENT';
}

/** null = 원문에 없음(미기재) */
export interface SoapSection {
  items: SoapItem[];
}

export interface TherapyNoteView {
  id: Uuid;
  consultationId: Uuid | null;
  patientId: Uuid;
  therapistId: Uuid;
  parentNoteId: Uuid | null;
  version: number;
  status: TherapyNoteStatus;
  subjective: SoapSection | null;
  objective: SoapSection | null;
  assessment: SoapSection | null;
  plan: SoapSection | null;
  validationWarnings: Array<{ section: string; removedText: string; reason: string }> | null;
  promptVersion: string | null;
  modelVersion: string | null;
  approvedByUserId: Uuid | null;
  approvedAt: IsoDateTime | null;
  /** AI 초안 여부(화면 표식) */
  aiGenerated: boolean;
}

export interface UpdateTherapyNoteRequest {
  subjective?: SoapSection | null;
  objective?: SoapSection | null;
  assessment?: SoapSection | null;
  plan?: SoapSection | null;
}

export interface AIReportView {
  id: Uuid;
  patientId: Uuid;
  reportType: ReportType;
  title: string;
  summary: string | null;
  status: ReportStatus;
  approvedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
}
