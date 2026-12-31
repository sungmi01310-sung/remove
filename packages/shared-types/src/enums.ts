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
export const CONSENT_TYPES = e(['CAMERA', 'AUDIO_RECORDING', 'OPTIONAL_MEDIA_STORAGE', 'AI_PROCESSING', 'EXTERNAL_LLM_PROCESSING', 'LANDMARK_DATA_STORAGE', 'LIVE_REMOTE_ANALYSIS', 'LIVE_THERAPIST_MONITORING', 'AUDIO_TRANSCRIPTION_PROCESSING', 'AUDIO_STORAGE', 'CONSULTATION_TRANSCRIPT_STORAGE', 'AI_THERAPY_NOTE_GENERATION', 'AI_COPILOT_RECORD_SYNTHESIS']);
export const CONSENT_STATUSES = e(['GRANTED', 'REVOKED']);
export const ASSESSMENT_TYPES = e(['POSTURE', 'GAIT', 'MOTION']);
export const ASSESSMENT_STATUSES = e(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED']);
export const CAPTURE_DIRECTIONS = e(['FRONT', 'SIDE', 'BACK']);
export const REHAB_PLAN_STATUSES = e(['DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'SUPERSEDED', 'PAUSED']);
export const MOTION_SESSION_STATUSES = e(['CREATED', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELLED']);
export const EXERCISE_CATEGORIES = e(['UPPER_BODY', 'LOWER_BODY', 'BALANCE', 'MOBILITY', 'OTHER', 'STRETCHING', 'STRENGTHENING', 'GAIT', 'POSTURE']);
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
  /** STEP 07: 비동기 파이프라인 연결 검증(개발·테스트 전용, 환자 데이터 없음) */
  'PIPELINE_CHECK',
  /** STEP 08: 서버 모델 정지 이미지 Pose 추론(허가된 테스트 이미지, 개발·테스트 전용) */
  'POSE_ESTIMATION',
  /** STEP 11: 학습된 PyTorch 모델로 운동 종류 분류(좌표 세션 단위) */
  'EXERCISE_CLASSIFICATION',
  /** STEP 16: 새 임베딩 모델로 다시 색인 / 근거 기반 답변 생성(문서 등록 처리는 KNOWLEDGE_INDEXING) */
  'KNOWLEDGE_EMBEDDING_REBUILD',
  'KNOWLEDGE_ANSWER_GENERATION',
  /** STEP 17: LangGraph Agent 실행 · 치료사 검토 뒤 재개 */
  'AGENT_WORKFLOW_RUN',
  'AGENT_WORKFLOW_RESUME',
]);
/** STEP 07: RUNNING = 문서상 PROCESSING, SUCCEEDED = 문서상 COMPLETED */
export const AI_JOB_STATUSES = e(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'PENDING', 'RETRYING', 'CANCEL_REQUESTED']);
export const MEDIA_PURPOSES = e(['EXERCISE_MEDIA', 'ANALYSIS_INPUT', 'ANALYSIS_ARTIFACT', 'AUDIO_RECORDING', 'RAG_DOCUMENT', 'REPORT', 'DIAGNOSTIC_TEST']);
export const MEDIA_ASSET_STATUSES = e(['PENDING_UPLOAD', 'READY', 'REJECTED', 'DELETE_PENDING', 'DELETED', 'VERIFYING']);
/** API 응답용 결과 출처(DB enum 아님): SYNTHETIC_TEST = pipeline_check_results, PATIENT_DATA = analysis_results */
export const ANALYSIS_RESULT_SOURCES = e(['SYNTHETIC_TEST', 'PATIENT_DATA']);
export const OUTBOX_STATUSES = e(['PENDING', 'PUBLISHED', 'FAILED']);
export const MODEL_TYPES = e(['POSE_ESTIMATION', 'MOTION_CLASSIFICATION', 'SPEECH_RECOGNITION', 'EMBEDDING', 'LLM', 'RERANKER']);
/** VALIDATED = 내부 테스트 통과만 의미(임상 검증·인증 아님) */
export const MODEL_STATUSES = e(['EXPERIMENTAL', 'VALIDATED', 'RETIRED']);
export const MODEL_ORIGINS = e(['THIRD_PARTY_PRETRAINED', 'EXTERNAL_API', 'SELF_TRAINED']);
// ── STEP 16 Knowledge AI ──
export const KNOWLEDGE_VERSION_STATUSES = e([
  'DRAFT',
  'UPLOADED',
  'VALIDATING',
  'PARSING',
  'CHUNKING',
  'EMBEDDING',
  'INDEXING',
  'READY_FOR_REVIEW',
  'PUBLISHED',
  'SUPERSEDED',
  'FAILED',
  'REVOKED',
  'DELETING',
  'DELETED',
]);
export const KNOWLEDGE_VISIBILITIES = e(['ORGANIZATION', 'GLOBAL']);
export const KNOWLEDGE_CATEGORIES = e(['CAPTURE', 'RECORD', 'ANALYSIS', 'QUALITY', 'PRIVACY', 'OPERATION', 'TRAINING', 'GLOSSARY', 'OTHER']);
export const KNOWLEDGE_SOURCE_FORMATS = e(['PDF', 'MARKDOWN', 'TXT']);
export const KNOWLEDGE_PUBLICATION_ACTIONS = e(['PUBLISH', 'SUPERSEDE', 'REVOKE', 'DELETE']);
export const KNOWLEDGE_INDEX_STATUSES = e(['BUILDING', 'READY', 'ACTIVE', 'FAILED', 'RETIRED']);
export const KNOWLEDGE_ANSWER_STATUSES = e([
  'ANSWERED',
  'PARTIAL_ANSWER',
  'INSUFFICIENT_EVIDENCE',
  'CONFLICTING_EVIDENCE',
  'UNSUPPORTED_QUESTION',
  'GENERATION_FAILED',
]);
export const KNOWLEDGE_CITATION_INTEGRITIES = e(['VERIFIED', 'AMBIGUOUS']);
export const KNOWLEDGE_RETRIEVAL_KINDS = e(['SEARCH', 'ANSWER']);
export const KNOWLEDGE_SOURCE_TYPES = e(['UPLOAD', 'URL', 'INTERNAL']);
export const REPORT_STATUSES = e(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'FAILED']);
export const REPORT_TYPES = e(['ASSESSMENT', 'MOTION_PROGRESS', 'GAIT', 'CONSULTATION', 'COMPREHENSIVE']);
export const NOTIFICATION_TYPES = e(['EXERCISE_REMINDER', 'THERAPIST_FEEDBACK', 'REPORT_READY', 'NOTE_REVIEW', 'SYSTEM']);
export const MEDIA_TYPES = e(['VIDEO', 'AUDIO', 'DOCUMENT', 'IMAGE', 'REPORT_PDF']);
export const BODY_SIDES = e(['LEFT', 'RIGHT', 'BILATERAL', 'NONE']);
export const METRIC_STATUSES = e(['VALID', 'LOW_CONFIDENCE', 'UNAVAILABLE']);
/** API·DB 표기는 소문자 단위(deg, ratio …). Prisma enum 이름은 대문자(DEG …) */
export const MEASUREMENT_UNITS = e(['deg', 'ratio', 'normalized_coordinate', 'count', 'ms', 'steps_per_min', 'score']);
export const REPETITION_QUALITIES = e(['VALID', 'PARTIAL', 'LOW_CONFIDENCE']);
export const COORDINATE_SYSTEMS = e(['IMAGE_NORMALIZED', 'WORLD_ESTIMATED', 'JOINT_ANGLE', 'NORMALIZED_AND_WORLD']);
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
  // STEP 05 인증 이벤트 (LOGIN = 로그인 성공)
  'USER_REGISTERED',
  'LOGOUT',
  'LOGOUT_ALL',
  'TOKEN_REFRESHED',
  'REFRESH_TOKEN_REUSE_DETECTED',
  'SESSION_REVOKED',
  'PASSWORD_CHANGED',
  'PROFILE_UPDATED',
  'MEMBERSHIP_CHANGED',
  'ORGANIZATION_SWITCHED',
  'INVITATION_CREATED',
  'INVITATION_ACCEPTED',
  // STEP 06 환자 관리·재활 이벤트
  'PATIENT_REGISTERED',
  'PATIENT_UPDATED',
  'PATIENT_STATUS_CHANGED',
  'CARE_ASSIGNMENT_CREATED',
  'CARE_ASSIGNMENT_ENDED',
  'ASSESSMENT_CREATED',
  'ASSESSMENT_UPDATED',
  'ASSESSMENT_FINALIZED',
  'REHAB_GOAL_CREATED',
  'REHAB_GOAL_UPDATED',
  'REHAB_PLAN_CREATED',
  'REHAB_PLAN_UPDATED',
  'REHAB_PLAN_ACTIVATED',
  'REHAB_PLAN_PAUSED',
  'REHAB_PLAN_RESUMED',
  'REHAB_PLAN_COMPLETED',
  'REHAB_PLAN_CANCELLED',
  'REHAB_TEMPLATE_CHANGED',
  'EXERCISE_CREATED',
  'EXERCISE_UPDATED',
  'EXERCISE_PUBLISHED',
  'EXERCISE_ARCHIVED',
  'EXERCISE_SESSION_STARTED',
  'EXERCISE_SESSION_COMPLETED',
  'EXERCISE_SESSION_ABORTED',
  'EXERCISE_SCHEDULE_SKIPPED',
  'CHECK_IN_RECORDED',
  'FEEDBACK_CREATED',
  'FEEDBACK_PUBLISHED',
  'CONSENT_CHANGED',
  // STEP 07 AI 작업·파일
  'AI_JOB_REQUESTED',
  'AI_JOB_CANCEL_REQUESTED',
  'AI_RESULT_VIEWED',
  'FILE_UPLOAD_REQUESTED',
  'FILE_UPLOAD_COMPLETED',
  'FILE_UPLOAD_REJECTED',
  'FILE_DOWNLOADED',
  'FILE_DELETE_REQUESTED',
  // STEP 08 Pose 기록
  'POSE_SESSION_STARTED',
  'POSE_SESSION_COMPLETED',
  'POSE_SESSION_CANCELLED',
  'POSE_SESSION_FAILED',
  'POSE_DATA_VIEWED',
  'POSTURE_RESULT_REVIEWED',
  'POSTURE_RESULT_PUBLISHED',
  // STEP 10 운동 동작 분석
  'EXERCISE_ANALYSIS_DEFINITION_CREATED',
  'EXERCISE_REFERENCE_MOTION_CREATED',
  'EXERCISE_REFERENCE_MOTION_RETIRED',
  'EXERCISE_ANALYSIS_REVIEWED',
  'EXERCISE_ANALYSIS_PUBLISHED',
  'EXERCISE_ANALYSIS_VIEWED',
  // STEP 11 운동 종류 분류 확인·검토·공개·조회
  'EXERCISE_CLASSIFICATION_CONFIRMED',
  'EXERCISE_CLASSIFICATION_REVIEWED',
  'EXERCISE_CLASSIFICATION_PUBLISHED',
  'EXERCISE_CLASSIFICATION_VIEWED',
  // STEP 12 보행 분석 검토·공개·조회
  'GAIT_ANALYSIS_REVIEWED',
  'GAIT_ANALYSIS_PUBLISHED',
  'GAIT_ANALYSIS_VIEWED',
  // STEP 13 실시간 분석 세션
  'LIVE_SESSION_STARTED',
  'LIVE_SESSION_STOPPED',
  'LIVE_MONITORING_JOINED',
  'LIVE_ACCESS_REVOKED',
  'LIVE_FINAL_ANALYSIS_REQUESTED',
  // STEP 14 상담 녹음·전사
  'CONSULTATION_CREATED',
  'CONSULTATION_RECORDING_CREATED',
  'CONSULTATION_AUDIO_UPLOADED',
  'CONSULTATION_AUDIO_PLAYED',
  'TRANSCRIPTION_REQUESTED',
  'TRANSCRIPT_VIEWED',
  'TRANSCRIPT_REVISED',
  'TRANSCRIPT_FINALIZED',
  'CONSULTATION_RECORDING_DELETED',
  // STEP 15 LLM 치료 일지 초안
  'THERAPY_NOTE_GENERATION_REQUESTED',
  'THERAPY_NOTE_VIEWED',
  'THERAPY_NOTE_EDITED',
  'THERAPY_NOTE_APPROVED',
  'THERAPY_NOTE_REJECTED',
  // STEP 16 지식 문서
  'KNOWLEDGE_DOCUMENT_CREATED',
  'KNOWLEDGE_DOCUMENT_UPDATED',
  'KNOWLEDGE_VERSION_CREATED',
  'KNOWLEDGE_VERSION_PUBLISHED',
  'KNOWLEDGE_VERSION_REVOKED',
  'KNOWLEDGE_VERSION_DELETED',
  'KNOWLEDGE_PERMISSION_CHANGED',
  'KNOWLEDGE_INDEX_REBUILD_REQUESTED',
  'KNOWLEDGE_INDEX_ACTIVATED',
  'KNOWLEDGE_QUESTION_ASKED',
  'AGENT_RUN_REQUESTED',
  'AGENT_RUN_STATUS_CHANGED',
  'AGENT_RUN_CANCELLED',
  'AGENT_RESULT_VIEWED',
  'AGENT_DRAFT_REVIEWED',
  'AGENT_THREAD_DELETED',
  'REPORT_CREATED',
  'REPORT_UPDATED',
  'REPORT_SUBMITTED',
  'REPORT_REVIEWED',
  'REPORT_GENERATED',
  'REPORT_DOWNLOADED',
  'REPORT_PUBLISHED',
  'REPORT_UNPUBLISHED',
  'REPORT_DELETED',
]);
export const AUDIT_RESULTS = e(['SUCCESS', 'FAILURE']);

// ── STEP 06 ──
export const PATIENT_STATUSES = e(['ACTIVE', 'ON_HOLD', 'DISCHARGED', 'ARCHIVED']);
export const BODY_REGIONS = e(['NECK', 'SHOULDER', 'ELBOW', 'WRIST', 'BACK', 'HIP', 'KNEE', 'ANKLE', 'FULL_BODY']);
export const EXERCISE_STATUSES = e(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
export const EXERCISE_VERSION_STATUSES = e(['DRAFT', 'PUBLISHED']);
export const EXERCISE_TARGET_TYPES = e(['REPETITION', 'DURATION', 'MANUAL']);
export const CLINICAL_ASSESSMENT_TYPES = e(['INITIAL', 'FOLLOW_UP', 'FINAL']);
export const CLINICAL_ASSESSMENT_STATUSES = e(['DRAFT', 'FINALIZED', 'SUPERSEDED']);
export const RECORD_VISIBILITIES = e(['INTERNAL', 'PATIENT_VISIBLE']);
export const REHAB_GOAL_STATUSES = e(['NOT_STARTED', 'IN_PROGRESS', 'ACHIEVED', 'ON_HOLD', 'CANCELLED']);
export const EXERCISE_SCHEDULE_STATUSES = e(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'PARTIALLY_COMPLETED', 'SKIPPED', 'CANCELLED']);
export const EXERCISE_SESSION_STATUSES = e(['IN_PROGRESS', 'COMPLETED', 'ABORTED']);
export const RECORD_SOURCES = e(['MANUAL', 'AI']);
export const PERFORMANCE_STATUSES = e(['COMPLETED', 'PARTIAL', 'SKIPPED', 'ABORTED']);
export const FEEDBACK_STATUSES = e(['DRAFT', 'PUBLISHED']);
export const TEMPLATE_STATUSES = e(['ACTIVE', 'ARCHIVED']);
export const ANALYSIS_REVIEW_STATUSES = e(['NOT_REVIEWED', 'REVIEWED', 'REJECTED']);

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
export type MediaPurpose = (typeof MEDIA_PURPOSES)[number];
export type MediaAssetStatus = (typeof MEDIA_ASSET_STATUSES)[number];
export type AnalysisResultSource = (typeof ANALYSIS_RESULT_SOURCES)[number];
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];
export type ModelType = (typeof MODEL_TYPES)[number];
export type ModelStatus = (typeof MODEL_STATUSES)[number];
export type ModelOrigin = (typeof MODEL_ORIGINS)[number];
export type KnowledgeVersionStatus = (typeof KNOWLEDGE_VERSION_STATUSES)[number];
export type KnowledgeVisibility = (typeof KNOWLEDGE_VISIBILITIES)[number];
export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];
export type KnowledgeSourceFormat = (typeof KNOWLEDGE_SOURCE_FORMATS)[number];
export type KnowledgePublicationAction = (typeof KNOWLEDGE_PUBLICATION_ACTIONS)[number];
export type KnowledgeIndexStatus = (typeof KNOWLEDGE_INDEX_STATUSES)[number];
export type KnowledgeAnswerStatus = (typeof KNOWLEDGE_ANSWER_STATUSES)[number];
export type KnowledgeCitationIntegrity = (typeof KNOWLEDGE_CITATION_INTEGRITIES)[number];
export type KnowledgeRetrievalKind = (typeof KNOWLEDGE_RETRIEVAL_KINDS)[number];
export type KnowledgeSourceType = (typeof KNOWLEDGE_SOURCE_TYPES)[number];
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
export type AuditResult = (typeof AUDIT_RESULTS)[number];
export type PatientStatus = (typeof PATIENT_STATUSES)[number];
export type BodyRegion = (typeof BODY_REGIONS)[number];
export type ExerciseStatus = (typeof EXERCISE_STATUSES)[number];
export type ExerciseVersionStatus = (typeof EXERCISE_VERSION_STATUSES)[number];
export type ExerciseTargetType = (typeof EXERCISE_TARGET_TYPES)[number];
export type ClinicalAssessmentType = (typeof CLINICAL_ASSESSMENT_TYPES)[number];
export type ClinicalAssessmentStatus = (typeof CLINICAL_ASSESSMENT_STATUSES)[number];
export type RecordVisibility = (typeof RECORD_VISIBILITIES)[number];
export type RehabGoalStatus = (typeof REHAB_GOAL_STATUSES)[number];
export type ExerciseScheduleStatus = (typeof EXERCISE_SCHEDULE_STATUSES)[number];
export type ExerciseSessionStatus = (typeof EXERCISE_SESSION_STATUSES)[number];
export type RecordSource = (typeof RECORD_SOURCES)[number];
export type PerformanceStatus = (typeof PERFORMANCE_STATUSES)[number];
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];
export type AnalysisReviewStatus = (typeof ANALYSIS_REVIEW_STATUSES)[number];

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
