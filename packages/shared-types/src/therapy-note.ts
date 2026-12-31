/**
 * STEP 15 LLM 치료 일지 초안(근거 기반 SOAP) — 내부 계약 + REST 모델.
 *
 * 기준: apps/ai-server/app/schemas/therapy_note.py (Pydantic) → contracts/ai-contract.schema.json
 * - 입력은 치료사가 확정(FINALIZED)한 전사본의 세그먼트(번호·화자 라벨·문장)만. 환자 식별 정보 없음.
 * - 2단계: LLM은 근거(segmentIndex + 원문 인용)가 있는 사실만 추출 → 서버가 검증·SOAP 조립(결정적).
 * - 원문에 없는 섹션은 NOT_DOCUMENTED(확인 필요). 통증 점수가 없으면 null(0 아님).
 * - 결과는 항상 초안(reviewRequired=true). 치료사 확정 전에는 의료 기록이 아니다.
 */
import type { Uuid } from './common.js';
import type { SpeakerLabel } from './transcription.js';

export const THERAPY_NOTE_SECTIONS = ['subjective', 'objective', 'assessment', 'plan'] as const;
export type TherapyNoteSectionKey = (typeof THERAPY_NOTE_SECTIONS)[number];
export const NOTE_FACT_CATEGORIES = [
  'CHIEF_COMPLAINT', 'SYMPTOM', 'PAIN', 'FUNCTIONAL_LIMITATION', 'DAILY_ACTIVITY', 'HOME_EXERCISE_ADHERENCE', 'PATIENT_GOAL', 'MEDICATION_MENTIONED',
  'EXERCISE_PERFORMED', 'THERAPIST_OBSERVATION', 'MEASUREMENT_STATED', 'THERAPIST_ASSESSMENT_STATED', 'THERAPIST_INSTRUCTION', 'FOLLOW_UP',
] as const;
export type NoteFactCategory = (typeof NOTE_FACT_CATEGORIES)[number];
/** 사실 범주 → SOAP 섹션(AI 서버 app/llm/soap.py와 같음). 평가(A)는 치료사가 말한 평가만 */
export const NOTE_SECTION_OF: Record<NoteFactCategory, TherapyNoteSectionKey> = {
  CHIEF_COMPLAINT: 'subjective', SYMPTOM: 'subjective', PAIN: 'subjective', FUNCTIONAL_LIMITATION: 'subjective', DAILY_ACTIVITY: 'subjective',
  HOME_EXERCISE_ADHERENCE: 'subjective', PATIENT_GOAL: 'subjective', MEDICATION_MENTIONED: 'subjective',
  EXERCISE_PERFORMED: 'objective', THERAPIST_OBSERVATION: 'objective', MEASUREMENT_STATED: 'objective',
  THERAPIST_ASSESSMENT_STATED: 'assessment', THERAPIST_INSTRUCTION: 'plan', FOLLOW_UP: 'plan',
};
export type NoteLaterality = 'LEFT' | 'RIGHT' | 'BILATERAL' | 'NOT_STATED';
export type NoteFactSpeaker = 'PATIENT' | 'THERAPIST' | 'UNKNOWN';
export type NoteSectionStatus = 'DOCUMENTED' | 'NOT_DOCUMENTED';
/** 기본 Prompt 버전(AI 서버 app/llm/prompts.py와 같아야 한다) */
export const DEFAULT_NOTE_PROMPT_VERSION = 'tn-extract-v1';

// ── 내부 계약(Worker ↔ AI 서버) ──

export interface NoteSegmentIn {
  segmentIndex: number;
  speakerLabel: SpeakerLabel;
  text: string;
  startMs?: number | null;
  endMs?: number | null;
}

export interface NoteGenerationInput {
  consultationId: Uuid;
  transcriptId: Uuid;
  transcriptRevision: number;
  reviewStatus: 'FINALIZED';
  transcriptLanguage: 'ko';
  modelId: string;
  promptVersion: string;
  /** sha256(noteInputCanonical(segments)) — AI 서버가 다시 계산해 일치해야 실행 */
  inputHash: string;
  segments: NoteSegmentIn[];
}

export interface EvidenceSpan {
  segmentIndex: number;
  quote: string;
}

export interface ExtractedFact {
  factId: string;
  category: NoteFactCategory;
  statement: string;
  bodyPart: string | null;
  laterality: NoteLaterality;
  negated: boolean;
  painScore: number | null;
  speaker: NoteFactSpeaker;
  evidence: EvidenceSpan[];
  validationStatus: 'ACCEPTED' | 'NEEDS_REVIEW';
  validationFlags: string[];
}

export interface RejectedFact {
  category: NoteFactCategory | null;
  statement: string;
  evidence: EvidenceSpan[];
  reasons: string[];
}

export interface SoapItemOut {
  text: string;
  factIds: string[];
  evidence: EvidenceSpan[];
  needsReview: boolean;
}

export interface SoapSectionOut {
  status: NoteSectionStatus;
  items: SoapItemOut[];
}

export interface SoapDraft {
  subjective: SoapSectionOut;
  objective: SoapSectionOut;
  assessment: SoapSectionOut;
  plan: SoapSectionOut;
}

export interface LlmProviderInfo {
  providerType: 'OLLAMA' | 'MOCK';
  modelId: string;
  upstreamModel: string | null;
  /** Mock은 항상 null(실제 모델 버전을 붙이지 않음) */
  modelDigest: string | null;
  runtimeVersion: string | null;
  isMock: boolean;
}

export interface TokenUsage {
  /** Provider 보고값만. 없으면 null(가상의 Token 수를 만들지 않음) */
  promptTokens: number | null;
  completionTokens: number | null;
  /** 생성 전 예산용 추정치(실제 Token 수 아님) */
  estimatedInputTokens: number;
  estimationMethod: 'UTF8_BYTES_DIV_2';
}

export interface InputFlag {
  segmentIndex: number;
  flag: string;
}

export interface ValidationSummary {
  candidateFactCount: number;
  acceptedFactCount: number;
  needsReviewFactCount: number;
  rejectedFactCount: number;
  unsupportedClaimCount: number;
  criticalMismatchCount: number;
  contradictionCount: number;
  schemaRetryCount: number;
  citedSegmentCount: number;
}

export interface TherapyNoteGenerationOutput {
  schemaVersion: '1.0';
  engineName: 'therapy-note-generation';
  engineVersion: string;
  consultationId: Uuid;
  transcriptId: Uuid;
  transcriptRevision: number;
  inputHash: string;
  provider: LlmProviderInfo;
  promptTemplateId: 'therapy-note-extraction';
  promptVersion: string;
  promptHash: string;
  generationConfig: Record<string, unknown>;
  generationConfigHash: string;
  chunkCount: number;
  llmCallCount: number;
  tokenUsage: TokenUsage;
  facts: ExtractedFact[];
  rejectedFacts: RejectedFact[];
  soap: SoapDraft;
  inputFlags: InputFlag[];
  warnings: string[];
  validationSummary: ValidationSummary;
  timings: Record<string, number>;
  reviewRequired: true;
  draft: true;
}

/** Worker(TS)와 AI 서버(Python)가 같은 문자열을 만들어야 한다: [[segmentIndex, speakerLabel, text], ...] 공백 없는 JSON */
export function noteInputCanonical(segments: ReadonlyArray<Pick<NoteSegmentIn, 'segmentIndex' | 'speakerLabel' | 'text'>>): string {
  return JSON.stringify(segments.map((s) => [s.segmentIndex, s.speakerLabel, s.text]));
}

type Keys<T> = readonly (keyof T)[];
export const THERAPY_NOTE_CONTRACT_KEYS = {
  NoteSegmentIn: ['segmentIndex', 'speakerLabel', 'text', 'startMs', 'endMs'] satisfies Keys<NoteSegmentIn>,
  NoteGenerationInput: [
    'consultationId', 'transcriptId', 'transcriptRevision', 'reviewStatus', 'transcriptLanguage', 'modelId', 'promptVersion', 'inputHash', 'segments',
  ] satisfies Keys<NoteGenerationInput>,
  EvidenceSpan: ['segmentIndex', 'quote'] satisfies Keys<EvidenceSpan>,
  ExtractedFact: [
    'factId', 'category', 'statement', 'bodyPart', 'laterality', 'negated', 'painScore', 'speaker', 'evidence', 'validationStatus', 'validationFlags',
  ] satisfies Keys<ExtractedFact>,
  RejectedFact: ['category', 'statement', 'evidence', 'reasons'] satisfies Keys<RejectedFact>,
  SoapItemOut: ['text', 'factIds', 'evidence', 'needsReview'] satisfies Keys<SoapItemOut>,
  SoapSectionOut: ['status', 'items'] satisfies Keys<SoapSectionOut>,
  SoapDraft: ['subjective', 'objective', 'assessment', 'plan'] satisfies Keys<SoapDraft>,
  LlmProviderInfo: ['providerType', 'modelId', 'upstreamModel', 'modelDigest', 'runtimeVersion', 'isMock'] satisfies Keys<LlmProviderInfo>,
  TokenUsage: ['promptTokens', 'completionTokens', 'estimatedInputTokens', 'estimationMethod'] satisfies Keys<TokenUsage>,
  InputFlag: ['segmentIndex', 'flag'] satisfies Keys<InputFlag>,
  ValidationSummary: [
    'candidateFactCount', 'acceptedFactCount', 'needsReviewFactCount', 'rejectedFactCount', 'unsupportedClaimCount', 'criticalMismatchCount', 'contradictionCount',
    'schemaRetryCount', 'citedSegmentCount',
  ] satisfies Keys<ValidationSummary>,
  TherapyNoteGenerationOutput: [
    'schemaVersion', 'engineName', 'engineVersion', 'consultationId', 'transcriptId', 'transcriptRevision', 'inputHash', 'provider', 'promptTemplateId', 'promptVersion',
    'promptHash', 'generationConfig', 'generationConfigHash', 'chunkCount', 'llmCallCount', 'tokenUsage', 'facts', 'rejectedFacts', 'soap', 'inputFlags', 'warnings',
    'validationSummary', 'timings', 'reviewRequired', 'draft',
  ] satisfies Keys<TherapyNoteGenerationOutput>,
} as const;

// ── REST 모델 ──

/** 치료사 편집 후 저장되는 항목. origin=THERAPIST는 치료사가 직접 쓴 문장(근거 없음 표시) */
export interface TherapyNoteItem {
  text: string;
  factIds: string[];
  origin: 'AI' | 'THERAPIST';
  needsReview: boolean;
}

export interface TherapyNoteSection {
  status: NoteSectionStatus;
  items: TherapyNoteItem[];
}

export type TherapyNoteSections = Record<TherapyNoteSectionKey, TherapyNoteSection>;
export type TherapyNoteStatusView = 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';

export interface TherapyNoteGenerationInfo {
  providerType: 'OLLAMA' | 'MOCK';
  modelId: string;
  upstreamModel: string | null;
  modelDigest: string | null;
  runtimeVersion: string | null;
  promptVersion: string;
  promptHash: string;
  generationConfigHash: string;
  chunkCount: number;
  llmCallCount: number;
  tokenUsage: TokenUsage;
  validationSummary: ValidationSummary;
  timings: Record<string, number>;
  warnings: string[];
}

export interface TherapyNoteSummary {
  id: Uuid;
  consultationId: Uuid | null;
  transcriptId: Uuid | null;
  transcriptRevision: number | null;
  version: number;
  status: TherapyNoteStatusView;
  isMock: boolean;
  needsReviewCount: number;
  createdAt: string;
  approvedAt: string | null;
}

export interface TherapyNoteDetail extends TherapyNoteSummary {
  patientId: Uuid;
  currentRevision: number;
  sections: TherapyNoteSections;
  facts: ExtractedFact[];
  rejectedFacts: RejectedFact[];
  inputFlags: InputFlag[];
  generation: TherapyNoteGenerationInfo | null;
  approvedByName: string | null;
  rejectedAt: string | null;
  updatedAt: string;
}

export interface NoteGenerationJobView {
  aiJobId: Uuid;
  status: string;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface ConsultationTherapyNotesView {
  notes: TherapyNoteSummary[];
  activeJob: NoteGenerationJobView | null;
  lastFailedJob: NoteGenerationJobView | null;
  /** 서버 설정상 LLM 생성 가능 여부(불가 사유 코드) */
  generationAvailable: boolean;
  generationUnavailableReason: string | null;
}

export interface GenerateTherapyNoteRequest {
  transcriptId: Uuid;
  /** 같은 확정 전사본으로 다시 생성(새 버전) */
  regenerate?: boolean;
}

export interface EditTherapyNoteRequest {
  baseRevision: number;
  sections: TherapyNoteSections;
  reason?: string;
}

export interface ApproveTherapyNoteRequest {
  baseRevision: number;
  /** 근거·확인 필요 항목을 검토했다는 치료사 확인(필수 true) */
  evidenceReviewed: true;
  comment?: string;
}

export interface RejectTherapyNoteRequest {
  baseRevision: number;
  reason: string;
}

export interface TherapyNoteRevisionView {
  version: number;
  revisionType: 'AI_GENERATED' | 'THERAPIST_EDIT' | 'APPROVED' | 'REJECTED';
  reason: string | null;
  editedByName: string | null;
  createdAt: string;
  sections: TherapyNoteSections;
}

export const NOTE_ITEM_MAX_TEXT = 600;
export const NOTE_SECTION_MAX_ITEMS = 60;

/**
 * 편집 본문 검증(Backend·Frontend 공용). 오류 코드 목록을 돌려준다(빈 배열 = 통과).
 * - factIds는 이 노트의 검증된 사실만 참조. THERAPIST 항목은 factIds가 비어 있어야 한다(근거 없는 사실을 근거 있는 것처럼 표시 금지).
 * - NOT_DOCUMENTED 섹션은 항목이 없어야 하고, DOCUMENTED는 1개 이상.
 */
export function validateNoteSections(sections: unknown, knownFactIds: ReadonlySet<string>): string[] {
  const errors: string[] = [];
  if (!sections || typeof sections !== 'object') return ['SECTIONS_REQUIRED'];
  const obj = sections as Record<string, unknown>;
  const extra = Object.keys(obj).filter((k) => !(THERAPY_NOTE_SECTIONS as readonly string[]).includes(k));
  if (extra.length) errors.push('UNKNOWN_SECTION');
  for (const key of THERAPY_NOTE_SECTIONS) {
    const sec = obj[key] as Partial<TherapyNoteSection> | undefined;
    if (!sec || typeof sec !== 'object' || !Array.isArray(sec.items) || (sec.status !== 'DOCUMENTED' && sec.status !== 'NOT_DOCUMENTED')) {
      errors.push(`SECTION_INVALID:${key}`);
      continue;
    }
    if ((sec.status === 'DOCUMENTED') !== sec.items.length > 0) errors.push(`SECTION_STATUS_MISMATCH:${key}`);
    if (sec.items.length > NOTE_SECTION_MAX_ITEMS) errors.push(`SECTION_TOO_MANY_ITEMS:${key}`);
    for (const item of sec.items as Partial<TherapyNoteItem>[]) {
      const keys = Object.keys(item ?? {});
      if (keys.some((k) => !['text', 'factIds', 'origin', 'needsReview'].includes(k))) errors.push(`ITEM_UNKNOWN_FIELD:${key}`);
      if (typeof item?.text !== 'string' || !item.text.trim() || item.text.length > NOTE_ITEM_MAX_TEXT) errors.push(`ITEM_TEXT_INVALID:${key}`);
      if (item?.origin !== 'AI' && item?.origin !== 'THERAPIST') errors.push(`ITEM_ORIGIN_INVALID:${key}`);
      if (typeof item?.needsReview !== 'boolean') errors.push(`ITEM_REVIEW_FLAG_INVALID:${key}`);
      if (!Array.isArray(item?.factIds) || item.factIds.some((f) => typeof f !== 'string' || !knownFactIds.has(f))) errors.push(`ITEM_UNKNOWN_FACT:${key}`);
      else if (item.origin === 'THERAPIST' && item.factIds.length > 0) errors.push(`THERAPIST_ITEM_WITH_FACTS:${key}`);
      else if (item.origin === 'AI' && item.factIds.length === 0) errors.push(`AI_ITEM_WITHOUT_FACTS:${key}`);
    }
  }
  return [...new Set(errors)];
}
