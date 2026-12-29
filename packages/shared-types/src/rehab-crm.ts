/**
 * STEP 06 환자 CRM · 재활 관리 API 계약 (Backend 응답 DTO ↔ Frontend 타입).
 * - 역할별로 응답 타입을 분리한다: ADMIN은 *Operational* 타입만 받으며 임상 필드가 없다.
 * - 날짜 단위 값(IsoDate)은 기관 시간대 기준 'YYYY-MM-DD', 시점(IsoDateTime)은 UTC ISO 8601.
 * - 운동 목표·횟수·시간은 치료사 입력값이며 시스템이 의학적으로 결정하지 않는다.
 * - STEP 03의 PatientListItem·RehabPlanView 등은 시연 모드 화면용으로 유지한다(rehabilitation.ts, patient.ts).
 */
import type {
  AnalysisReviewStatus,
  BodyRegion,
  ClinicalAssessmentStatus,
  ClinicalAssessmentType,
  ConsentStatus,
  ConsentType,
  ExerciseAnalysisType,
  ExerciseCategory,
  ExerciseScheduleStatus,
  ExerciseSessionStatus,
  ExerciseStatus,
  ExerciseTargetType,
  ExerciseVersionStatus,
  FeedbackStatus,
  MembershipStatus,
  PatientStatus,
  PerformanceStatus,
  RecordSource,
  RecordVisibility,
  RehabGoalStatus,
  RehabPlanStatus,
  TemplateStatus,
} from './enums.js';
import type { IsoDate, IsoDateTime, Uuid } from './common.js';
import type { TherapistRef } from './therapist.js';

// ── 공통 ─────────────────────────────────────────────────────────────────────

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface Paginated<T> {
  items: T[];
  meta: PageMeta;
}

export const PATIENT_SORT_FIELDS = ['registeredAt', 'patientCode', 'displayName'] as const;
export type PatientSortField = (typeof PATIENT_SORT_FIELDS)[number];
export const MAX_PAGE_LIMIT = 100;

/** ISO 요일 1=월 … 7=일 */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

// ── 환자 ─────────────────────────────────────────────────────────────────────


/** 치료사용 환자 목록 항목(담당 환자만) */
export interface PatientListEntry {
  patientId: Uuid;
  patientCode: string;
  displayName: string;
  status: PatientStatus;
  registeredAt: IsoDateTime;
  assignedTherapists: TherapistRef[];
  activePlanCount: number;
  lastActivityAt: IsoDateTime | null;
}

/** ADMIN용 운영 목록 항목 — 임상 정보(프로그램·활동·평가) 없음 */
export interface PatientOperationalEntry {
  patientId: Uuid;
  patientCode: string;
  displayName: string;
  status: PatientStatus;
  accountStatus: MembershipStatus;
  registeredAt: IsoDateTime;
  assignedTherapists: TherapistRef[];
}

/** ADMIN 목록에 함께 보이는 대기 중 환자 초대 */
export interface PendingPatientInvitation {
  invitationId: Uuid;
  patientCode: string;
  displayName: string;
  email: string;
  expiresAt: IsoDateTime;
  status: 'PENDING' | 'EXPIRED';
}

export interface PatientDetailBase {
  /** STEP 05 호환 별칭(= patientId) */
  id: Uuid;
  patientId: Uuid;
  organizationId: Uuid;
  patientCode: string;
  displayName: string;
  birthYear: number | null;
  status: PatientStatus;
  registeredAt: IsoDateTime;
  assignedTherapists: TherapistRef[];
  /** STEP 05 호환 별칭(= assignedTherapists) */
  therapists: TherapistRef[];
}

/** 담당 치료사용 상세 */
export interface PatientClinicalDetail extends PatientDetailBase {
  view: 'CLINICAL';
  assessmentSummary: { total: number; latestFinalizedAt: IsoDateTime | null; draftCount: number };
  goals: { total: number; inProgress: number; achieved: number };
  activePlan: { id: Uuid; title: string; status: RehabPlanStatus; version: number; startDate: IsoDate | null; endDate: IsoDate | null } | null;
  activity: { lastActivityAt: IsoDateTime | null; completedSessions7d: number; openReviewRequests: number };
}

/** 환자 본인용 상세(본인에게 공개 가능한 값만) */
export interface PatientSelfDetail extends PatientDetailBase {
  view: 'SELF';
}

/** ADMIN 운영 상세(최소 정보) */
export interface PatientOperationalDetail extends PatientDetailBase {
  view: 'OPERATIONAL';
  accountStatus: MembershipStatus;
  assignmentHistoryCount: number;
}

export type PatientDetail = PatientClinicalDetail | PatientSelfDetail | PatientOperationalDetail;

export interface RegisterPatientRequest {
  email: string;
  displayName: string;
  patientCode: string;
  birthYear?: number | null;
}

export interface RegisterPatientResponse {
  invitationId: Uuid;
  email: string;
  patientCode: string;
  expiresAt: IsoDateTime;
  /** 개발 환경(EXPOSE_DEV_INVITATION_TOKEN=true)에서만 포함 */
  devInvitationToken?: string;
}

export interface PatientProfileUpdateRequest {
  displayName?: string;
  patientCode?: string;
  birthYear?: number | null;
}

export interface UpdatePatientStatusRequest {
  status: PatientStatus;
  /** 사유 코드(자유 서술 임상 내용 금지) */
  reasonCode?: string;
}

// ── 담당 관계 ────────────────────────────────────────────────────────────────



export interface TherapistOption {
  therapistId: Uuid;
  displayName: string;
  therapistCode: string;
  accountStatus: MembershipStatus;
  activePatientCount: number;
}

// ── 평가 · 목표 ──────────────────────────────────────────────────────────────

export interface ClinicalAssessmentView {
  id: Uuid;
  patientId: Uuid;
  therapist: TherapistRef;
  assessmentType: ClinicalAssessmentType;
  status: ClinicalAssessmentStatus;
  assessedAt: IsoDate;
  /** 환자 자기보고 내용(치료사가 옮겨 적은 환자 진술) */
  patientReportedComplaint: string | null;
  /** 치료사 관찰 내용 — AI 추론 결과가 아님 */
  observedMovement: string | null;
  functionalGoal: string | null;
  /** 담당 치료사 응답에만 포함(환자 응답에는 필드 자체가 없음) */
  therapistNote?: string | null;
  visibility: RecordVisibility;
  version: number;
  supersedesId: Uuid | null;
  finalizedAt: IsoDateTime | null;
  revision: number;
  updatedAt: IsoDateTime;
}

export interface CreateClinicalAssessmentRequest {
  assessmentType: ClinicalAssessmentType;
  assessedAt: IsoDate;
  patientReportedComplaint?: string | null;
  observedMovement?: string | null;
  functionalGoal?: string | null;
  therapistNote?: string | null;
  visibility?: RecordVisibility;
}

export interface UpdateClinicalAssessmentRequest extends Partial<CreateClinicalAssessmentRequest> {
  revision: number;
}

export interface RehabGoalView {
  id: Uuid;
  patientId: Uuid;
  rehabPlanId: Uuid | null;
  title: string;
  description: string | null;
  targetDate: IsoDate | null;
  status: RehabGoalStatus;
  achievedAt: IsoDateTime | null;
  visibility: RecordVisibility;
  createdBy: TherapistRef;
  revision: number;
  updatedAt: IsoDateTime;
}

// ── 운동 라이브러리 ──────────────────────────────────────────────────────────

export interface ExerciseSummaryView {
  id: Uuid;
  code: string;
  title: string;
  category: ExerciseCategory;
  bodyRegion: BodyRegion;
  equipment: string | null;
  status: ExerciseStatus;
  latestPublishedVersion: number | null;
  /** 최신 발행 버전 ID(계획에 배정할 때 사용). 발행 버전이 없으면 null */
  latestPublishedVersionId: Uuid | null;
  hasDraft: boolean;
  updatedAt: IsoDateTime;
}

export interface ExerciseVersionView {
  id: Uuid;
  exerciseId: Uuid;
  version: number;
  status: ExerciseVersionStatus;
  title: string;
  description: string | null;
  instructions: string | null;
  precautions: string | null;
  /** 내부 미디어 식별자 또는 null(미디어 없음) */
  mediaReference: string | null;
  category: ExerciseCategory;
  analysisType: ExerciseAnalysisType;
  isDemo: boolean;
  publishedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
}

export interface ExerciseDetailView extends ExerciseSummaryView {
  current: ExerciseVersionView | null;
  draft: ExerciseVersionView | null;
}

// ── 재활 프로그램 ────────────────────────────────────────────────────────────

export interface RehabPlanExerciseView {
  id: Uuid;
  orderIndex: number;
  exerciseId: Uuid;
  exerciseVersionId: Uuid;
  exerciseVersion: number;
  title: string;
  category: ExerciseCategory;
  instructions: string | null;
  precautions: string | null;
  targetType: ExerciseTargetType;
  targetSets: number | null;
  targetRepetitions: number | null;
  targetDurationSeconds: number | null;
  restDurationSeconds: number | null;
  scheduleDays: IsoWeekday[];
  therapistInstruction: string | null;
}

export interface RehabPlanSummaryView {
  id: Uuid;
  patientId: Uuid;
  title: string;
  status: RehabPlanStatus;
  version: number;
  revision: number;
  startDate: IsoDate | null;
  endDate: IsoDate | null;
  exerciseCount: number;
  therapist: TherapistRef;
  activatedAt: IsoDateTime | null;
  updatedAt: IsoDateTime;
}

export interface RehabPlanDetailView extends RehabPlanSummaryView {
  description: string | null;
  pausedAt: IsoDateTime | null;
  completedAt: IsoDateTime | null;
  cancelledAt: IsoDateTime | null;
  parentPlanId: Uuid | null;
  sourceTemplateId: Uuid | null;
  exercises: RehabPlanExerciseView[];
  /** 현재 상태에서 서버가 허용하는 상태 전환(버튼 표시용 — 서버가 다시 검증) */
  allowedTransitions: RehabPlanAction[];
  scheduleSummary: { total: number; completed: number; partial: number; skipped: number; cancelled: number; upcoming: number };
}

export const REHAB_PLAN_ACTIONS = ['activate', 'pause', 'resume', 'complete', 'cancel'] as const;
export type RehabPlanAction = (typeof REHAB_PLAN_ACTIONS)[number];

export interface RehabPlanExerciseInput {
  /** 수정 시 기존 항목 유지(같은 운동 버전일 때만) */
  itemId?: Uuid;
  exerciseVersionId: Uuid;
  orderIndex?: number;
  targetType?: ExerciseTargetType;
  targetSets?: number | null;
  targetRepetitions?: number | null;
  targetDurationSeconds?: number | null;
  restDurationSeconds?: number | null;
  scheduleDays?: IsoWeekday[];
  therapistInstruction?: string | null;
}

export interface RehabPlanCreateRequest {
  title: string;
  description?: string | null;
  startDate?: IsoDate | null;
  endDate?: IsoDate | null;
  exercises?: RehabPlanExerciseInput[];
  goalIds?: Uuid[];
}

export interface RehabPlanUpdateRequest {
  revision: number;
  title?: string;
  description?: string | null;
  startDate?: IsoDate | null;
  endDate?: IsoDate | null;
  /** 전달하면 항목 전체를 이 구성으로 교체 */
  exercises?: RehabPlanExerciseInput[];
  /** ACTIVE/PAUSED 계획 변경 시 필수(새 버전 사유) */
  changeReason?: string;
}

export interface RehabPlanVersionView {
  id: Uuid;
  version: number;
  changeReason: string | null;
  createdAt: IsoDateTime;
  exerciseCount: number;
  snapshot: RehabPlanSnapshot;
}

export interface RehabPlanSnapshot {
  title: string;
  startDate: IsoDate | null;
  endDate: IsoDate | null;
  exercises: Array<{
    itemId: Uuid;
    orderIndex: number;
    exerciseVersionId: Uuid;
    title: string;
    targetType: ExerciseTargetType;
    targetSets: number | null;
    targetRepetitions: number | null;
    targetDurationSeconds: number | null;
    restDurationSeconds: number | null;
    scheduleDays: IsoWeekday[];
    therapistInstruction: string | null;
  }>;
}

export interface RehabPlanTemplateView {
  id: Uuid;
  title: string;
  description: string | null;
  defaultDurationDays: number | null;
  status: TemplateStatus;
  revision: number;
  createdBy: TherapistRef;
  /** 내가 만든 템플릿이면 수정·보관 가능 */
  editable: boolean;
  items: Array<RehabPlanExerciseInput & { orderIndex: number; title: string; exerciseStatus: ExerciseStatus }>;
  updatedAt: IsoDateTime;
}

// ── 일정 · 수행 ──────────────────────────────────────────────────────────────

export interface ExerciseScheduleView {
  id: Uuid;
  rehabPlanId: Uuid;
  rehabPlanVersionId: Uuid;
  planTitle: string;
  planVersion: number;
  scheduledDate: IsoDate;
  timezone: string;
  status: ExerciseScheduleStatus;
  /** 기한이 지난 SCHEDULED(저장하지 않고 조회 시 계산) */
  overdue: boolean;
  /** 이 날짜에 수행할 항목(일정이 가리키는 계획 버전 기준) */
  exercises: RehabPlanSnapshot['exercises'];
  activeSessionId: Uuid | null;
  startedAt: IsoDateTime | null;
  completedAt: IsoDateTime | null;
  skippedAt: IsoDateTime | null;
}

export interface TodayScheduleResponse {
  date: IsoDate;
  timezone: string;
  schedules: ExerciseScheduleView[];
  /** 활성 프로그램이 없으면 'WAITING_FOR_PLAN', 프로그램은 있으나 오늘 일정이 없으면 'NO_SCHEDULE_TODAY' */
  state: 'HAS_SCHEDULE' | 'NO_SCHEDULE_TODAY' | 'WAITING_FOR_PLAN';
}

export interface ExercisePerformanceView {
  id: Uuid;
  rehabPlanItemId: Uuid;
  exerciseVersionId: Uuid;
  title: string;
  targetType: ExerciseTargetType;
  /** 수행 당시 목표(계획이 이후에 바뀌어도 그대로) */
  targetSets: number | null;
  targetRepetitions: number | null;
  targetDurationSeconds: number | null;
  completedSets: number | null;
  completedRepetitions: number | null;
  durationSeconds: number | null;
  completionStatus: PerformanceStatus;
  source: RecordSource;
  recordedAt: IsoDateTime;
}

export interface ExerciseSessionView {
  id: Uuid;
  patientId: Uuid;
  rehabPlanId: Uuid;
  rehabPlanVersionId: Uuid;
  planVersion: number;
  exerciseScheduleId: Uuid;
  scheduledDate: IsoDate;
  status: ExerciseSessionStatus;
  source: RecordSource;
  startedAt: IsoDateTime;
  endedAt: IsoDateTime | null;
  abortReason: string | null;
  /** 일정의 계획 버전 기준 수행 대상 항목 */
  exercises: RehabPlanSnapshot['exercises'];
  performances: ExercisePerformanceView[];
}

export interface StartExerciseSessionRequest {
  exerciseScheduleId: Uuid;
  clientRequestId: string;
}

export interface RecordPerformanceRequest {
  rehabPlanItemId: Uuid;
  completedSets?: number | null;
  completedRepetitions?: number | null;
  durationSeconds?: number | null;
  completionStatus: PerformanceStatus;
  clientRequestId: string;
}

// ── 자기보고 · 피드백 ───────────────────────────────────────────────────────

export interface PatientCheckInView {
  id: Uuid;
  /** 항상 PATIENT_SELF_REPORT — 진단·회복 지표가 아님 */
  kind: 'PATIENT_SELF_REPORT';
  exerciseSessionId: Uuid | null;
  discomfortScore: number | null;
  perceivedDifficulty: number | null;
  conditionNote: string | null;
  requestsTherapistReview: boolean;
  acknowledgedAt: IsoDateTime | null;
  recordedAt: IsoDateTime;
}

export interface CreateCheckInRequest {
  exerciseSessionId?: Uuid | null;
  discomfortScore?: number | null;
  perceivedDifficulty?: number | null;
  conditionNote?: string | null;
  requestsTherapistReview?: boolean;
  clientRequestId: string;
}

export interface TherapistFeedbackView {
  id: Uuid;
  patientId: Uuid;
  therapist: TherapistRef;
  rehabPlanId: Uuid | null;
  exerciseSessionId: Uuid | null;
  checkInId: Uuid | null;
  content: string;
  visibility: RecordVisibility;
  status: FeedbackStatus;
  publishedAt: IsoDateTime | null;
  revision: number;
  createdAt: IsoDateTime;
}

// ── 진행률 ───────────────────────────────────────────────────────────────────

/**
 * 운동 이행률(adherence) — 의학적 회복률·치료 효과가 아니다.
 * completionRate = completedCount / eligibleCount × 100 (소수 1자리)
 * eligibleCount = 기간 내 일정 중 (기한이 지난 비취소 일정) + (오늘 일정 중 이미 완료·부분완료·건너뜀으로 결론난 일정)
 * 미래 일정, 취소 일정, 오늘 아직 수행 전인 일정은 분모에서 제외한다. eligibleCount=0이면 completionRate=null(INSUFFICIENT_DATA).
 */
export interface AdherenceMetrics {
  from: IsoDate;
  to: IsoDate;
  timezone: string;
  scheduledCount: number;
  eligibleCount: number;
  completedCount: number;
  partialCount: number;
  skippedCount: number;
  missedCount: number;
  cancelledCount: number;
  pendingTodayCount: number;
  upcomingCount: number;
  completionRate: number | null;
  partialRate: number | null;
  dataStatus: 'OK' | 'INSUFFICIENT_DATA';
}

export interface DailyActivityPoint {
  date: IsoDate;
  scheduled: number;
  completed: number;
  partial: number;
  skipped: number;
  missed: number;
}

export interface RehabilitationProgressView {
  patientId: Uuid;
  adherence: AdherenceMetrics;
  daily: DailyActivityPoint[];
  activePlanCount: number;
  today: TodayScheduleResponse;
  recentSessions: Array<Pick<ExerciseSessionView, 'id' | 'status' | 'startedAt' | 'endedAt' | 'scheduledDate'>>;
  recentFeedback: TherapistFeedbackView[];
}

export interface TherapistDashboardView {
  date: IsoDate;
  timezone: string;
  assignedPatientCount: number;
  activePlanCount: number;
  openReviewRequestCount: number;
  todayScheduleCount: number;
  todayCompletedCount: number;
  weekly: DailyActivityPoint[];
  recentSessions: Array<{ id: Uuid; patientId: Uuid; patientName: string; status: ExerciseSessionStatus; endedAt: IsoDateTime | null; startedAt: IsoDateTime }>;
  recentCheckIns: Array<{ id: Uuid; patientId: Uuid; patientName: string; discomfortScore: number | null; requestsTherapistReview: boolean; acknowledgedAt: IsoDateTime | null; recordedAt: IsoDateTime }>;
  recentPlanChanges: Array<{ planId: Uuid; patientId: Uuid; patientName: string; title: string; version: number; changeReason: string | null; createdAt: IsoDateTime }>;
  recentFeedback: Array<{ id: Uuid; patientId: Uuid; patientName: string; status: FeedbackStatus; createdAt: IsoDateTime }>;
}

/** 기관 운영 요약 — 임상 기록 내용·이행률 없음 */
export interface OrganizationOperationalSummary {
  patientCounts: Array<{ status: PatientStatus; count: number }>;
  activeTherapistCount: number;
  assignedPatientCount: number;
  unassignedActivePatientCount: number;
  pendingPatientInvitationCount: number;
  assignmentsCreated30d: number;
  assignmentsEnded30d: number;
}

// ── 타임라인 ────────────────────────────────────────────────────────────────

export const TIMELINE_EVENT_TYPES = [
  'PATIENT_REGISTERED',
  'PATIENT_STATUS_CHANGED',
  'CARE_ASSIGNED',
  'CARE_ENDED',
  'ASSESSMENT_FINALIZED',
  'GOAL_CREATED',
  'PLAN_ACTIVATED',
  'PLAN_CHANGED',
  'SESSION_COMPLETED',
  'SESSION_ABORTED',
  'SCHEDULE_SKIPPED',
  'CHECK_IN_RECORDED',
  'FEEDBACK_PUBLISHED',
  'ANALYSIS_COMPLETED',
] as const;
export type TimelineEventType = (typeof TIMELINE_EVENT_TYPES)[number];

export interface TimelineEvent {
  id: string;
  type: TimelineEventType;
  occurredAt: IsoDateTime;
  /** 사람이 읽는 짧은 요약(임상 원문·내부 메모 미포함) */
  summary: string;
  resourceId: Uuid | null;
}

// ── 동의 ────────────────────────────────────────────────────────────────────

export interface ConsentView {
  consentType: ConsentType;
  status: ConsentStatus | 'NONE';
  policyVersion: string | null;
  grantedAt: IsoDateTime | null;
  revokedAt: IsoDateTime | null;
}

// ── AI 분석 연동 계약 (STEP 08+ 준비 — 현재 분석 실행·결과 생성 없음) ───────────

export const ANALYSIS_TYPES = ['POSTURE', 'RANGE_OF_MOTION', 'EXERCISE_MOTION', 'GAIT'] as const;
export type AnalysisType = (typeof ANALYSIS_TYPES)[number];

export const ANALYSIS_PROCESSING_STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;
export type AnalysisProcessingStatus = (typeof ANALYSIS_PROCESSING_STATUSES)[number];

/**
 * 서버가 인증·권한 검증 이후에만 생성하는 분석 컨텍스트. Frontend 입력을 그대로 신뢰하지 않으며
 * 비밀번호·토큰·이메일 등 계정 정보는 포함하지 않는다(Python AI Server로 전달될 범위).
 */
export interface AnalysisContext {
  organizationId: Uuid;
  patientId: Uuid;
  rehabPlanId: Uuid | null;
  rehabPlanVersionId: Uuid | null;
  exerciseSessionId: Uuid | null;
  exerciseVersionId: Uuid | null;
  analysisType: AnalysisType;
  requestedByMembershipId: Uuid;
  requestId: string;
}

export interface AnalysisMetricContract {
  code: string;
  value: number | null;
  unit: string;
  status: 'VALID' | 'LOW_CONFIDENCE' | 'UNAVAILABLE';
  confidence: number | null;
}

/** 향후 AI 분석 결과 계약. 측정값(metrics)과 임상 해석은 분리하며 검토 전 결과는 환자에게 공개하지 않는다. */
export interface AnalysisResultContract {
  analysisId: Uuid;
  analysisType: AnalysisType;
  modelName: string;
  modelVersion: string;
  algorithmVersion: string;
  metrics: AnalysisMetricContract[];
  qualityFlags: string[];
  reviewStatus: AnalysisReviewStatus;
  processedAt: IsoDateTime;
}

/** 환자 상세의 AI 분석 탭 응답(현재 실제 분석 연동 없음) */
export interface AnalysisListResponse {
  integrationStatus: 'NOT_CONNECTED';
  items: AnalysisResultContract[];
}
