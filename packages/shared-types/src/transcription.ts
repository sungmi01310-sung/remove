/**
 * STEP 14 상담 음성 전사(Speech-to-Text) 계약 — Python Pydantic(app/schemas/transcription.py)과 JSON Schema로 동기화.
 * - 엔진: consultation-transcription(사전 학습 Whisper, faster-whisper/CTranslate2 로컬 추론 — 직접 학습한 모델 아님)
 * - 전사 결과는 초안(draft)이며 치료사 검토 전에는 확정 상담 기록이 아니다. 확률 값은 모델 점수(정확도·의료 신뢰도 아님).
 * - Raw AI Transcript(불변)와 Reviewed Transcript(치료사 수정 Revision)를 분리한다.
 */
import type { Uuid } from './common.js';

export const STT_ENGINE_NAME = 'consultation-transcription';
export const STT_MODEL_IDS = ['whisper-tiny', 'whisper-base', 'whisper-small'] as const;
export type SttModelId = (typeof STT_MODEL_IDS)[number];
export const STT_DEFAULT_MODEL_ID: SttModelId = 'whisper-small';
/** 모델 ID → 고정 Revision(scripts/stt-models.manifest.json과 같아야 함 — tests/transcription.test.ts) */
export const STT_MODEL_REVISIONS: Record<SttModelId, string> = {
  'whisper-tiny': 'd90ca5fe260221311c53c58e660288d3deb8d356',
  'whisper-base': 'ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66',
  'whisper-small': '536b0662742c02347bc0e980a01041f333bce120',
};
export const STT_QUALITY_STATUSES = ['VALID', 'REVIEW_REQUIRED', 'LOW_QUALITY', 'NO_SPEECH', 'INSUFFICIENT_AUDIO', 'TRANSCRIPTION_FAILED'] as const;
export type SttQualityStatus = (typeof STT_QUALITY_STATUSES)[number];
export const STT_QUALITY_FLAGS = [
  'NO_SPEECH_DETECTED', 'LOW_AUDIO_LEVEL', 'EXCESSIVE_CLIPPING', 'LOW_SPEECH_COVERAGE', 'LOW_MODEL_SCORE', 'REPETITION_SUSPECTED',
  'TIMESTAMP_UNCERTAIN', 'LANGUAGE_UNCERTAIN', 'CRITICAL_TERM_REVIEW_REQUIRED', 'INSUFFICIENT_AUDIO', 'NO_SPEECH_PROBABILITY_HIGH',
] as const;
export const CRITICAL_CATEGORIES = ['LATERALITY', 'NEGATION', 'NUMBER_OR_COUNT', 'PAIN', 'BODY_PART', 'TIME_OR_DATE', 'MEDICATION', 'POSSIBILITY'] as const;
export type CriticalCategory = (typeof CRITICAL_CATEGORIES)[number];
export const SPEAKER_LABELS = ['THERAPIST', 'PATIENT', 'OTHER', 'UNKNOWN'] as const;
export type SpeakerLabel = (typeof SPEAKER_LABELS)[number];

// ── 엔진 입출력(AnalysisExecuteRequest.transcriptionInput / Response.transcription) ──

export interface TranscriptionInput {
  consultationId: Uuid;
  recordingId: Uuid;
  modelId: SttModelId;
  /** 작업 생성 시 고정한 모델 Revision(40자 commit SHA) — 서버 모델과 다르면 실행하지 않음 */
  modelRevision: string;
  language?: 'ko' | 'en' | 'auto';
  domainPrompt?: boolean;
  vadFilter?: boolean;
}

export interface TranscriptWord {
  word: string;
  startMs: number | null;
  endMs: number | null;
  probability: number | null;
}
export interface CriticalSpan {
  category: CriticalCategory;
  start: number;
  end: number;
  text: string;
}
export interface TranscriptSegmentOut {
  segmentIndex: number;
  startMs: number | null;
  endMs: number | null;
  text: string;
  avgLogprob: number | null;
  noSpeechProb: number | null;
  compressionRatio: number | null;
  temperature: number | null;
  qualityFlags: string[];
  criticalSpans: CriticalSpan[];
  words: TranscriptWord[];
}

export interface SpeechTranscriptionOutput {
  schemaVersion: '1.0';
  engineName: typeof STT_ENGINE_NAME;
  engineVersion: string;
  preprocessingVersion: string;
  consultationId: Uuid;
  recordingId: Uuid;
  audioArtifactHash: string;
  model: Record<string, unknown>;
  inferenceRuntime: string;
  runtimeVersions: Record<string, string>;
  inferenceDevice: 'cpu' | 'cuda';
  computeType: string;
  cpuThreads: number;
  decodingConfig: Record<string, unknown>;
  decodingConfigHash: string;
  language: string | null;
  languageProbability: number | null;
  audio: Record<string, unknown>;
  audioDurationMs: number;
  speechDurationMs: number;
  speechCoverage: number | null;
  vadSegments: Array<Record<string, number>>;
  qualityStatus: SttQualityStatus;
  qualityFlags: string[];
  segments: TranscriptSegmentOut[];
  wordTimestampsAvailable: boolean;
  transcriptionText: string;
  timings: Record<string, number | boolean>;
  processingTimeMs: number;
  realTimeFactor: number | null;
  reviewRequired: true;
  draft: true;
}

type Keys<T> = readonly (keyof T)[];
export const TRANSCRIPTION_CONTRACT_KEYS = {
  TranscriptionInput: ['consultationId', 'recordingId', 'modelId', 'modelRevision', 'language', 'domainPrompt', 'vadFilter'] satisfies Keys<TranscriptionInput>,
  SpeechTranscriptionOutput: [
    'schemaVersion', 'engineName', 'engineVersion', 'preprocessingVersion', 'consultationId', 'recordingId', 'audioArtifactHash', 'model', 'inferenceRuntime', 'runtimeVersions',
    'inferenceDevice', 'computeType', 'cpuThreads', 'decodingConfig', 'decodingConfigHash', 'language', 'languageProbability', 'audio', 'audioDurationMs', 'speechDurationMs',
    'speechCoverage', 'vadSegments', 'qualityStatus', 'qualityFlags', 'segments', 'wordTimestampsAvailable', 'transcriptionText', 'timings', 'processingTimeMs', 'realTimeFactor',
    'reviewRequired', 'draft',
  ] satisfies Keys<SpeechTranscriptionOutput>,
} as const;

// ── 상담·녹음·전사 REST 모델 ──

export const RECORDING_STATUSES = [
  'CREATED', 'UPLOADING', 'UPLOADED', 'TRANSCRIBING', 'TRANSCRIBED', 'REVIEW_REQUIRED', 'COMPLETED', 'FAILED', 'CANCELLED', 'DELETION_REQUESTED', 'DELETED',
] as const;
export type RecordingStatus = (typeof RECORDING_STATUSES)[number];
export const TRANSCRIPT_REVIEW_STATUSES = ['AI_GENERATED', 'REVIEW_REQUIRED', 'EDITING', 'REVIEWED', 'FINALIZED', 'SUPERSEDED'] as const;
export type TranscriptReviewStatus = (typeof TRANSCRIPT_REVIEW_STATUSES)[number];
export const REVISION_TYPES = ['TEXT_CORRECTION', 'SPEAKER_LABEL_UPDATE', 'REVIEW_COMPLETED'] as const;
export type RevisionType = (typeof REVISION_TYPES)[number];
/** 진행 단계(가상의 %를 만들지 않음 — 단계 텍스트만) */
export type TranscriptionStage = 'QUEUED' | 'TRANSCRIBING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export const AUDIO_UPLOAD_MIME_TYPES = ['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/flac'] as const;
export type AudioUploadMimeType = (typeof AUDIO_UPLOAD_MIME_TYPES)[number];
/** 녹음 동의(목적별 분리). AUDIO_RECORDING은 STEP 03부터 있던 값을 재사용 */
export const CONSULTATION_AUDIO_CONSENTS = ['AUDIO_RECORDING', 'AUDIO_TRANSCRIPTION_PROCESSING', 'AUDIO_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE'] as const;

export interface ConsultationView {
  id: Uuid;
  patientId: Uuid;
  therapistId: Uuid;
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  title: string | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  recordings: ConsultationRecordingView[];
}

export interface ConsultationRecordingView {
  id: Uuid;
  consultationId: Uuid;
  status: RecordingStatus;
  durationMs: number | null;
  mimeType: string | null;
  sizeBytes: number | null;
  participantsConfirmed: boolean;
  fileId: Uuid | null;
  transcriptionJobId: Uuid | null;
  transcriptionStage: TranscriptionStage | null;
  transcriptionErrorCode: string | null;
  transcriptId: Uuid | null;
  audioAvailable: boolean;
  audioRetentionUntil: string | null;
  createdAt: string;
  failureReason: string | null;
}

export interface TranscriptSegmentView {
  segmentIndex: number;
  startMs: number;
  endMs: number;
  /** AI 원본 문장(불변) */
  aiText: string;
  /** 검토 Revision 반영 문장(수정 없으면 aiText) */
  text: string;
  speakerLabel: SpeakerLabel;
  edited: boolean;
  qualityFlags: string[];
  criticalSpans: CriticalSpan[];
  avgLogprob: number | null;
  noSpeechProb: number | null;
  words: TranscriptWord[];
}

export interface TranscriptView {
  id: Uuid;
  consultationId: Uuid;
  recordingId: Uuid | null;
  origin: 'STT';
  reviewStatus: TranscriptReviewStatus;
  qualityStatus: SttQualityStatus | null;
  qualityFlags: string[];
  language: string;
  modelId: string | null;
  modelRevision: string | null;
  decodingConfigHash: string | null;
  audioDurationMs: number | null;
  speechDurationMs: number | null;
  processingTimeMs: number | null;
  realTimeFactor: number | null;
  currentRevision: number;
  segments: TranscriptSegmentView[];
  finalizedAt: string | null;
  createdAt: string;
  draft: boolean;
}

export interface SegmentChange {
  segmentIndex: number;
  text?: string;
  speakerLabel?: SpeakerLabel;
}
export interface CreateRevisionRequest {
  /** 낙관적 동시성: 클라이언트가 본 현재 Revision 번호 */
  baseRevision: number;
  revisionType: RevisionType;
  reason?: string;
  changes: SegmentChange[];
}
export interface TranscriptRevisionView {
  id: Uuid;
  version: number;
  parentRevisionId: Uuid | null;
  revisionType: RevisionType;
  reason: string | null;
  changes: SegmentChange[];
  editedByName: string | null;
  createdAt: string;
}

/**
 * STEP 15 입력 Contract(이번 STEP에서는 LLM을 호출하지 않는다).
 * FINALIZED(치료사 검토 확정)된 Reviewed Transcript만 만들 수 있다 — 미검토 AI 전사는 생성 단계에서 거부된다.
 */
export interface ReviewedConsultationTranscriptInput {
  schemaVersion: '1.0';
  transcriptId: Uuid;
  transcriptRevisionId: Uuid | null;
  transcriptRevision: number;
  consultationId: Uuid;
  patientContextReference: { organizationId: Uuid; patientId: Uuid };
  transcriptSegments: Array<{ segmentIndex: number; startMs: number; endMs: number; speakerLabel: SpeakerLabel; text: string; edited: boolean }>;
  speakerLabels: SpeakerLabel[];
  transcriptLanguage: string;
  reviewStatus: 'FINALIZED';
  reviewedAt: string;
  reviewedByMembershipId: Uuid;
  sourceArtifactHash: string;
  sourceModel: { modelId: string | null; modelRevision: string | null; decodingConfigHash: string | null };
  qualitySummary: { qualityStatus: SttQualityStatus | null; qualityFlags: string[]; criticalSpanCount: number; editedSegmentCount: number };
}
