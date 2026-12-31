/**
 * 프론트엔드 화면용 ViewModel.
 * 가능한 한 @remove/shared-types의 API DTO를 그대로 확장하고, 화면 조합에 필요한 필드만 추가한다.
 * STEP 06 이후 실제 API 응답 형태가 확정되면 Api*Repository에서 이 타입으로 매핑한다.
 */
import type {
  AIJobView,
  AIReportView,
  AssessmentView,
  CaptureDirection,
  ConsultationStatus,
  ExerciseTemplateView,
  GaitResultView,
  IsoDate,
  IsoDateTime,
  Landmark,
  ModelOrigin,
  ModelStatus,
  ModelType,
  MotionSessionView,
  NotificationType,
  PatientListItem,
  ProcessingStatus,
  RehabPlanStatus,
  RehabPlanView,
  ScheduleStatus,
  TherapistSummary,
  TherapyNoteView,
  TranscriptOrigin,
  UserRole,
  UserStatus,
  Uuid,
  AuditAction,
  AIJobType,
} from "@remove/shared-types";

/** 모든 데모 레코드는 synthetic=true — 화면에서 시연 데이터 표식을 결정하는 근거 */
export interface DataOrigin {
  synthetic: true;
  /** 데이터 출처 표기 (예: "시연용 가상 데이터 · mocks/assessments.ts") */
  source: string;
}

export interface TherapistRecord extends TherapistSummary {
  patientCount: number;
}

export interface PatientRecord extends PatientListItem {
  registeredAt: IsoDate;
  therapistId: Uuid;
  therapistName: string;
  planStatus: RehabPlanStatus | null;
  lastAssessmentAt: IsoDateTime | null;
  /** 최근 7일 완료 세션 수 / 계획 세션 수 */
  recentSessions: { completed: number; planned: number };
  /** 재활 프로그램 영역(진단명 아님) */
  programArea: string;
}

export interface PostureAssessmentDetail extends AssessmentView {
  origin: DataOrigin;
  /** 데모 스켈레톤 표시용 랜드마크 (IMAGE_NORMALIZED) */
  landmarks: Landmark[];
  validFrameRatio: number;
}

export interface AngleSample {
  tMs: number;
  /** 관절 각도(°). 인식 실패 프레임은 null */
  angle: number | null;
  confidence: number;
}

export interface MotionSessionDetail extends MotionSessionView {
  origin: DataOrigin;
  exerciseName: string;
  exerciseCode: string;
  trackedJointLabel: string;
  angleSeries: AngleSample[];
  failureReason?: string;
}

export interface GaitAnalysisDetail {
  assessmentId: Uuid;
  patientId: Uuid;
  capturedAt: IsoDateTime;
  captureDirection: CaptureDirection;
  result: GaitResultView;
  /** 좌·우 무릎 각도 시계열 (° / ms) */
  kneeSeries: Array<{ tMs: number; left: number | null; right: number | null }>;
  /** 걸음 이벤트(발 접지 추정) 프레임 시간 */
  stepEvents: Array<{ tMs: number; side: "LEFT" | "RIGHT" }>;
  durationMs: number;
  frameRate: number;
  validFrameRatio: number;
  conditions: string[];
  origin: DataOrigin;
}

export interface ExerciseTemplateRecord extends ExerciseTemplateView {
  cue: string;
  illustration: "arm-curl" | "knee-extension" | "shoulder-abduction" | "single-leg-stand" | "walk";
  jointLabel: string;
}

export interface RehabPlanRecord extends RehabPlanView {
  patientCode: string;
  patientName: string;
  therapistName: string;
  /** 주간 수행 요일 0(일)~6(토) */
  weekdays: number[];
  therapistNote: string | null;
}

export interface ScheduleItem {
  id: Uuid;
  patientId: Uuid;
  patientName: string;
  kind: "EXERCISE" | "CONSULTATION" | "ASSESSMENT";
  title: string;
  scheduledAt: IsoDateTime;
  status: ScheduleStatus;
  durationMin: number;
}

export interface FeedbackItem {
  id: Uuid;
  patientId: Uuid;
  therapistName: string;
  createdAt: IsoDateTime;
  body: string;
  relatedSessionId: Uuid | null;
}

export interface TranscriptSegmentView {
  id: Uuid;
  segmentIndex: number;
  startOffsetMs: number;
  endOffsetMs: number;
  text: string;
  /** 화자 분리가 확인된 경우에만 값이 있다 */
  speakerLabel: string | null;
  confidence: number | null;
  origin: TranscriptOrigin;
}

export interface ConsultationRecord {
  id: Uuid;
  sessionCode: string;
  patientId: Uuid;
  patientCode: string;
  patientName: string;
  therapistName: string;
  scheduledAt: IsoDateTime;
  startedAt: IsoDateTime | null;
  durationMs: number | null;
  status: ConsultationStatus;
  sttStatus: ProcessingStatus;
  noteStatus: TherapyNoteView["status"] | null;
  audioConsent: boolean;
  segments: TranscriptSegmentView[];
  origin: DataOrigin;
}

export interface NoteRevision {
  version: number;
  status: TherapyNoteView["status"];
  actor: string;
  at: IsoDateTime;
  summary: string;
}

export interface TherapyNoteRecord extends TherapyNoteView {
  patientCode: string;
  patientName: string;
  createdAt: IsoDateTime;
  revisions: NoteRevision[];
  origin: DataOrigin;
}

export interface ReportDetail extends AIReportView {
  patientCode: string;
  patientName: string;
  periodStart: IsoDate;
  periodEnd: IsoDate;
  conditions: string[];
  therapistFeedback: string | null;
  consultationSummary: string | null;
  modelVersions: Array<{ component: string; name: string; version: string; kind: "MODEL" | "ALGORITHM" }>;
  postureComparison: Array<{ metricCode: string; label: string; unit: string; before: number | null; after: number | null }>;
  weeklySessions: Array<{ week: string; completed: number; planned: number; repetitions: number }>;
  qualityByWeek: Array<{ week: string; validFrameRatio: number }>;
  sessionIds: Uuid[];
  gaitAssessmentIds: Uuid[];
  origin: DataOrigin;
}

export interface AIJobRecord extends AIJobView {
  requestedBy: string;
  durationMs: number | null;
  modelVersion: string | null;
}

export interface NotificationItem {
  id: Uuid;
  type: NotificationType;
  title: string;
  body: string;
  createdAt: IsoDateTime;
  read: boolean;
  href?: string;
}

/** 시연 화면 전용 분류(실제 STEP 16 API는 shared-types의 Knowledge* 타입을 쓴다) */
export type DemoKnowledgeAudience = "THERAPIST" | "PATIENT" | "ALL";
export type DemoDocumentStatus = "DRAFT" | "APPROVED" | "ARCHIVED" | "FAILED";

export interface KnowledgeDocumentView {
  id: Uuid;
  title: string;
  version: string;
  audience: DemoKnowledgeAudience;
  status: DemoDocumentStatus;
  pageCount: number;
  approvedBy: string | null;
  updatedAt: IsoDateTime;
}

export interface KnowledgeCitation {
  documentId: Uuid;
  documentTitle: string;
  documentVersion: string;
  page: number;
  excerpt: string;
  /** 검색 점수(데모 고정값). 실제 RAG에서는 reranker 점수 */
  score: number;
}

export type KnowledgeAnswerType = "GROUNDED" | "DATA" | "NO_ANSWER" | "BLOCKED";

export interface KnowledgeAnswer {
  id: string;
  question: string;
  type: KnowledgeAnswerType;
  answer: string;
  citations: KnowledgeCitation[];
  createdAt: IsoDateTime;
}

export interface KnowledgeThread {
  id: string;
  title: string;
  updatedAt: IsoDateTime;
  messages: KnowledgeAnswer[];
}

export interface OrganizationRecord {
  id: Uuid;
  name: string;
  isDemo: boolean;
  memberCount: number;
  patientCount: number;
  createdAt: IsoDate;
}

export interface AdminUserRecord {
  id: Uuid;
  displayName: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  organizationName: string;
  lastLoginAt: IsoDateTime | null;
}

export interface ModelVersionRecord {
  id: Uuid;
  name: string;
  modelType: ModelType;
  version: string;
  provider: string;
  origin: ModelOrigin;
  status: ModelStatus;
  /** 평가 기록 수. 0이면 '미평가' — 정확도 수치를 임의로 만들지 않는다 */
  evaluationCount: number;
  runtime: string;
  registeredAt: IsoDate;
  plannedStep: string;
}

export interface AuditLogRecord {
  id: Uuid;
  at: IsoDateTime;
  actor: string;
  actorRole: UserRole | "SYSTEM";
  action: AuditAction;
  resourceType: string;
  resourceId: string;
  result: "SUCCESS" | "DENIED";
}

export type { AIJobType };
