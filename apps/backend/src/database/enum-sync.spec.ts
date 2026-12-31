import * as Shared from '@remove/shared-types';
import * as PrismaEnums from '../generated/prisma/enums.js';

/**
 * Prisma 스키마(기준) ↔ packages/shared-types/src/enums.ts 동기화 검증.
 * enum 값을 추가·삭제하면 이 테스트가 실패하므로 두 곳을 함께 수정해야 한다.
 */
const pairs: Array<[string, readonly string[]]> = [
  ['UserRole', Shared.USER_ROLES],
  ['UserStatus', Shared.USER_STATUSES],
  ['MembershipStatus', Shared.MEMBERSHIP_STATUSES],
  ['AssignmentStatus', Shared.ASSIGNMENT_STATUSES],
  ['ConsentType', Shared.CONSENT_TYPES],
  ['ConsentStatus', Shared.CONSENT_STATUSES],
  ['AssessmentType', Shared.ASSESSMENT_TYPES],
  ['AssessmentStatus', Shared.ASSESSMENT_STATUSES],
  ['CaptureDirection', Shared.CAPTURE_DIRECTIONS],
  ['RehabPlanStatus', Shared.REHAB_PLAN_STATUSES],
  ['MotionSessionStatus', Shared.MOTION_SESSION_STATUSES],
  ['ExerciseCategory', Shared.EXERCISE_CATEGORIES],
  ['ExerciseAnalysisType', Shared.EXERCISE_ANALYSIS_TYPES],
  ['TherapyNoteStatus', Shared.THERAPY_NOTE_STATUSES],
  ['AIJobType', Shared.AI_JOB_TYPES],
  ['AIJobStatus', Shared.AI_JOB_STATUSES],
  ['ModelType', Shared.MODEL_TYPES],
  ['ModelStatus', Shared.MODEL_STATUSES],
  ['ModelOrigin', Shared.MODEL_ORIGINS],
  ['KnowledgeVersionStatus', Shared.KNOWLEDGE_VERSION_STATUSES],
  ['KnowledgeVisibility', Shared.KNOWLEDGE_VISIBILITIES],
  ['KnowledgeCategory', Shared.KNOWLEDGE_CATEGORIES],
  ['KnowledgeSourceFormat', Shared.KNOWLEDGE_SOURCE_FORMATS],
  ['KnowledgePublicationAction', Shared.KNOWLEDGE_PUBLICATION_ACTIONS],
  ['KnowledgeIndexStatus', Shared.KNOWLEDGE_INDEX_STATUSES],
  ['KnowledgeAnswerStatus', Shared.KNOWLEDGE_ANSWER_STATUSES],
  ['KnowledgeCitationIntegrity', Shared.KNOWLEDGE_CITATION_INTEGRITIES],
  ['KnowledgeRetrievalKind', Shared.KNOWLEDGE_RETRIEVAL_KINDS],
  ['KnowledgeSourceType', Shared.KNOWLEDGE_SOURCE_TYPES],
  ['ReportStatus', Shared.REPORT_STATUSES],
  ['ReportType', Shared.REPORT_TYPES],
  ['NotificationType', Shared.NOTIFICATION_TYPES],
  ['MediaType', Shared.MEDIA_TYPES],
  ['BodySide', Shared.BODY_SIDES],
  ['MetricStatus', Shared.METRIC_STATUSES],
  ['RepetitionQuality', Shared.REPETITION_QUALITIES],
  ['CoordinateSystem', Shared.COORDINATE_SYSTEMS],
  ['SeriesFormat', Shared.SERIES_FORMATS],
  ['ConsultationStatus', Shared.CONSULTATION_STATUSES],
  ['ProcessingStatus', Shared.PROCESSING_STATUSES],
  ['TranscriptOrigin', Shared.TRANSCRIPT_ORIGINS],
  ['ScheduleStatus', Shared.SCHEDULE_STATUSES],
  ['AuditAction', Shared.AUDIT_ACTIONS],
  ['AuditResult', Shared.AUDIT_RESULTS],
  ['PatientStatus', Shared.PATIENT_STATUSES],
  ['BodyRegion', Shared.BODY_REGIONS],
  ['ExerciseStatus', Shared.EXERCISE_STATUSES],
  ['ExerciseVersionStatus', Shared.EXERCISE_VERSION_STATUSES],
  ['ExerciseTargetType', Shared.EXERCISE_TARGET_TYPES],
  ['ClinicalAssessmentType', Shared.CLINICAL_ASSESSMENT_TYPES],
  ['ClinicalAssessmentStatus', Shared.CLINICAL_ASSESSMENT_STATUSES],
  ['RecordVisibility', Shared.RECORD_VISIBILITIES],
  ['RehabGoalStatus', Shared.REHAB_GOAL_STATUSES],
  ['ExerciseScheduleStatus', Shared.EXERCISE_SCHEDULE_STATUSES],
  ['ExerciseSessionStatus', Shared.EXERCISE_SESSION_STATUSES],
  ['RecordSource', Shared.RECORD_SOURCES],
  ['PerformanceStatus', Shared.PERFORMANCE_STATUSES],
  ['FeedbackStatus', Shared.FEEDBACK_STATUSES],
  ['TemplateStatus', Shared.TEMPLATE_STATUSES],
  ['AnalysisReviewStatus', Shared.ANALYSIS_REVIEW_STATUSES],
  ['MediaPurpose', Shared.MEDIA_PURPOSES],
  ['MediaAssetStatus', Shared.MEDIA_ASSET_STATUSES],
  ['OutboxStatus', Shared.OUTBOX_STATUSES],
  ['LiveAnalysisSessionStatus', Shared.LIVE_SESSION_STATUSES],
  ['ConsultationRecordingStatus', Shared.RECORDING_STATUSES],
  ['TranscriptReviewStatus', Shared.TRANSCRIPT_REVIEW_STATUSES],
  ['AgentRunStatus', Shared.AGENT_RUN_STATUSES],
  ['AgentThreadStatus', Shared.AGENT_THREAD_STATUSES],
  ['AgentReviewDecision', Shared.AGENT_REVIEW_DECISIONS],
  ['ReportKind', Shared.REPORT_KINDS],
  ['ReportVersionStatus', Shared.REPORT_VERSION_STATUSES],
  ['ReportPublicationStatus', Shared.REPORT_PUBLICATION_STATUSES],
  ['ReportReviewDecision', Shared.REPORT_REVIEW_DECISIONS],
];

describe('enum 동기화 (Prisma ↔ shared-types)', () => {
  it('Prisma의 모든 enum이 검사 대상에 포함된다', () => {
    const prismaNames = Object.keys(PrismaEnums).filter((k) => /^[A-Z]/.test(k)).sort();
    expect(prismaNames).toEqual([...pairs.map(([n]) => n), 'MeasurementUnit'].sort());
  });

  it.each(pairs)('%s 값이 일치한다', (name, shared) => {
    const prismaValues = Object.values((PrismaEnums as unknown as Record<string, Record<string, string>>)[name]);
    expect([...prismaValues].sort()).toEqual([...shared].sort());
  });

  it('MeasurementUnit: Prisma 이름(DEG…)과 API 단위 표기(deg…) 매핑이 완전하다', () => {
    const prismaValues = Object.values(PrismaEnums.MeasurementUnit as Record<string, string>).sort();
    expect(Object.keys(Shared.MEASUREMENT_UNIT_FROM_PRISMA).sort()).toEqual(prismaValues);
    expect(Object.values(Shared.MEASUREMENT_UNIT_FROM_PRISMA).sort()).toEqual([...Shared.MEASUREMENT_UNITS].sort());
  });
});
