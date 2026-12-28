/**
 * 서비스 Enum (frontend·backend 공용, 문자열 리터럴 유니온).
 *
 * 기준(source of truth): apps/backend/prisma/schema.prisma
 * 동기화 검증: apps/backend/src/database/enum-sync.spec.ts 가 Prisma 생성 enum과 이 배열이
 * 정확히 같은지 테스트한다(값 추가·삭제 시 테스트 실패 → 양쪽을 함께 수정).
 * Frontend는 Prisma Client를 import하지 않고 이 파일만 사용한다.
 */
const e = <const T extends readonly string[]>(values: T) => values;

export const USER_ROLES = e(['PATIENT', 'THERAPIST', 'ADMIN']);
export const USER_STATUSES = e(['ACTIVE', 'INACTIVE', 'SUSPENDED']);
export const MEMBERSHIP_STATUSES = e(['ACTIVE', 'INVITED', 'INACTIVE']);
export const ASSIGNMENT_STATUSES = e(['ACTIVE', 'ENDED']);
export const CONSENT_TYPES = e(['CAMERA', 'AUDIO_RECORDING', 'OPTIONAL_MEDIA_STORAGE', 'AI_PROCESSING', 'EXTERNAL_LLM_PROCESSING']);
export const CONSENT_STATUSES = e(['GRANTED', 'REVOKED']);
export const ASSESSMENT_TYPES = e(['POSTURE', 'GAIT', 'MOTION']);
export const ASSESSMENT_STATUSES = e(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED']);
export const CAPTURE_DIRECTIONS = e(['FRONT', 'SIDE', 'BACK']);
export const REHAB_PLAN_STATUSES = e(['DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'SUPERSEDED']);
export const MOTION_SESSION_STATUSES = e(['CREATED', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELLED']);
export const EXERCISE_CATEGORIES = e(['UPPER_BODY', 'LOWER_BODY', 'BALANCE', 'MOBILITY', 'OTHER']);
export const EXERCISE_ANALYSIS_TYPES = e(['REPETITION_COUNT', 'HOLD_DURATION', 'GAIT_SEQUENCE']);
export const THERAPY_NOTE_STATUSES = e(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SUPERSEDED']);
export const AI_JOB_TYPES = e([
  'POSTURE_ANALYSIS',
  'MOTION_ANALYSIS',
  'GAIT_ANALYSIS',
  'TRANSCRIPTION',
  'NOTE_GENERATION',
  'KNOWLEDGE_INDEXING',
  'REPORT_GENERATION',
]);
export const AI_JOB_STATUSES = e(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED']);
export const MODEL_TYPES = e(['POSE_ESTIMATION', 'MOTION_CLASSIFICATION', 'SPEECH_RECOGNITION', 'EMBEDDING', 'LLM', 'RERANKER']);
/** VALIDATED = 내부 테스트 통과만 의미(임상 검증·인증 아님) */
export const MODEL_STATUSES = e(['EXPERIMENTAL', 'VALIDATED', 'RETIRED']);
export const MODEL_ORIGINS = e(['THIRD_PARTY_PRETRAINED', 'EXTERNAL_API', 'SELF_TRAINED']);
export const DOCUMENT_STATUSES = e(['DRAFT', 'APPROVED', 'ARCHIVED', 'FAILED']);
export const KNOWLEDGE_AUDIENCES = e(['THERAPIST', 'PATIENT', 'ALL']);
export const KNOWLEDGE_SOURCE_TYPES = e(['UPLOAD', 'URL', 'INTERNAL']);
export const INDEX_STATUSES = e(['PENDING', 'INDEXED', 'FAILED', 'DELETED']);
export const REPORT_STATUSES = e(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'FAILED']);
export const REPORT_TYPES = e(['ASSESSMENT', 'MOTION_PROGRESS', 'GAIT', 'CONSULTATION', 'COMPREHENSIVE']);
export const NOTIFICATION_TYPES = e(['EXERCISE_REMINDER', 'THERAPIST_FEEDBACK', 'REPORT_READY', 'NOTE_REVIEW', 'SYSTEM']);
export const MEDIA_TYPES = e(['VIDEO', 'AUDIO', 'DOCUMENT', 'IMAGE', 'REPORT_PDF']);
export const BODY_SIDES = e(['LEFT', 'RIGHT', 'BILATERAL', 'NONE']);
export const METRIC_STATUSES = e(['VALID', 'LOW_CONFIDENCE', 'UNAVAILABLE']);
/** API·DB 표기는 소문자 단위(deg, ratio …). Prisma enum 이름은 대문자(DEG …) */
export const MEASUREMENT_UNITS = e(['deg', 'ratio', 'normalized_coordinate', 'count', 'ms', 'steps_per_min', 'score']);
export const REPETITION_QUALITIES = e(['VALID', 'PARTIAL', 'LOW_CONFIDENCE']);
export const COORDINATE_SYSTEMS = e(['IMAGE_NORMALIZED', 'WORLD_ESTIMATED', 'JOINT_ANGLE']);
export const SERIES_FORMATS = e(['JSON_GZ', 'PARQUET', 'NPZ']);
export const CONSULTATION_STATUSES = e(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
export const PROCESSING_STATUSES = e(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']);
export const TRANSCRIPT_ORIGINS = e(['STT', 'MANUAL_EDIT', 'SYNTHETIC']);
export const SCHEDULE_STATUSES = e(['SCHEDULED', 'COMPLETED', 'MISSED', 'CANCELLED']);
export const AUDIT_ACTIONS = e([
  'READ',
  'CREATE',
  'UPDATE',
  'DELETE',
  'APPROVE',
  'EXPORT',
  'ACCESS_DENIED',
  'LOGIN',
  'LOGIN_FAILED',
  'CONSENT_REVOKE',
  'DELETION_REQUEST',
  'ROLE_CHANGE',
]);

export type UserRole = (typeof USER_ROLES)[number];
export type UserStatus = (typeof USER_STATUSES)[number];
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];
export type ConsentType = (typeof CONSENT_TYPES)[number];
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];
export type AssessmentType = (typeof ASSESSMENT_TYPES)[number];
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];
export type CaptureDirection = (typeof CAPTURE_DIRECTIONS)[number];
export type RehabPlanStatus = (typeof REHAB_PLAN_STATUSES)[number];
export type MotionSessionStatus = (typeof MOTION_SESSION_STATUSES)[number];
export type ExerciseCategory = (typeof EXERCISE_CATEGORIES)[number];
export type ExerciseAnalysisType = (typeof EXERCISE_ANALYSIS_TYPES)[number];
export type TherapyNoteStatus = (typeof THERAPY_NOTE_STATUSES)[number];
export type AIJobType = (typeof AI_JOB_TYPES)[number];
export type AIJobStatus = (typeof AI_JOB_STATUSES)[number];
export type ModelType = (typeof MODEL_TYPES)[number];
export type ModelStatus = (typeof MODEL_STATUSES)[number];
export type ModelOrigin = (typeof MODEL_ORIGINS)[number];
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export type KnowledgeAudience = (typeof KNOWLEDGE_AUDIENCES)[number];
export type KnowledgeSourceType = (typeof KNOWLEDGE_SOURCE_TYPES)[number];
export type IndexStatus = (typeof INDEX_STATUSES)[number];
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type ReportType = (typeof REPORT_TYPES)[number];
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export type MediaType = (typeof MEDIA_TYPES)[number];
export type BodySide = (typeof BODY_SIDES)[number];
export type MetricStatus = (typeof METRIC_STATUSES)[number];
export type MeasurementUnit = (typeof MEASUREMENT_UNITS)[number];
export type RepetitionQuality = (typeof REPETITION_QUALITIES)[number];
export type CoordinateSystem = (typeof COORDINATE_SYSTEMS)[number];
export type SeriesFormat = (typeof SERIES_FORMATS)[number];
export type ConsultationStatus = (typeof CONSULTATION_STATUSES)[number];
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];
export type TranscriptOrigin = (typeof TRANSCRIPT_ORIGINS)[number];
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Prisma enum 이름 ↔ API 단위 표기 */
export const MEASUREMENT_UNIT_FROM_PRISMA = {
  DEG: 'deg',
  RATIO: 'ratio',
  NORMALIZED_COORDINATE: 'normalized_coordinate',
  COUNT: 'count',
  MS: 'ms',
  STEPS_PER_MIN: 'steps_per_min',
  SCORE: 'score',
} as const satisfies Record<string, MeasurementUnit>;
