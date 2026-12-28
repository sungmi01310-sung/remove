/**
 * 데이터 접근 인터페이스.
 * 화면은 이 인터페이스만 의존한다. 현재 구현은 Demo*Repository(가상 데이터)뿐이며,
 * Api*Repository는 해당 백엔드 API가 실제로 구현되는 단계(STEP 05~06 이후)에 추가한다.
 * (아직 없는 API에 대해 동작하지 않는 가짜 요청 구현을 만들지 않는다.)
 */
import type { Uuid } from "@remove/shared-types";
import type {
  AdminUserRecord,
  AIJobRecord,
  AuditLogRecord,
  ConsultationRecord,
  ExerciseTemplateRecord,
  FeedbackItem,
  GaitAnalysisDetail,
  KnowledgeAnswer,
  KnowledgeDocumentView,
  KnowledgeThread,
  ModelVersionRecord,
  MotionSessionDetail,
  NotificationItem,
  OrganizationRecord,
  PatientRecord,
  PostureAssessmentDetail,
  RehabPlanRecord,
  ReportDetail,
  ScheduleItem,
  TherapistRecord,
  TherapyNoteRecord,
} from "@/types/domain";

export interface PatientRepository {
  list(): Promise<PatientRecord[]>;
  get(id: Uuid): Promise<PatientRecord | null>;
  listTherapists(): Promise<TherapistRecord[]>;
}

export interface AssessmentRepository {
  listPosture(patientId: Uuid): Promise<PostureAssessmentDetail[]>;
  listAllPosture(): Promise<PostureAssessmentDetail[]>;
  getPosture(id: Uuid): Promise<PostureAssessmentDetail | null>;
}

export interface MotionRepository {
  listSessions(patientId: Uuid): Promise<MotionSessionDetail[]>;
  getSession(id: Uuid): Promise<MotionSessionDetail | null>;
}

export interface GaitRepository {
  list(patientId?: Uuid): Promise<GaitAnalysisDetail[]>;
}

export interface RehabPlanRepository {
  list(filter?: { patientId?: Uuid }): Promise<RehabPlanRecord[]>;
  get(id: Uuid): Promise<RehabPlanRecord | null>;
  listTemplates(): Promise<ExerciseTemplateRecord[]>;
}

export interface ConsultationRepository {
  list(): Promise<ConsultationRecord[]>;
  get(id: Uuid): Promise<ConsultationRecord | null>;
  listNotes(): Promise<TherapyNoteRecord[]>;
  getNote(id: Uuid): Promise<TherapyNoteRecord | null>;
  getNoteByConsultation(consultationId: Uuid): Promise<TherapyNoteRecord | null>;
}

export interface ReportRepository {
  list(patientId?: Uuid): Promise<ReportDetail[]>;
  get(id: Uuid): Promise<ReportDetail | null>;
}

export interface ScheduleRepository {
  list(filter?: { patientId?: Uuid }): Promise<ScheduleItem[]>;
  feedback(patientId: Uuid): Promise<FeedbackItem[]>;
  notifications(): Promise<NotificationItem[]>;
}

export interface KnowledgeRepository {
  documents(): Promise<KnowledgeDocumentView[]>;
  threads(): Promise<KnowledgeThread[]>;
  /** 질문 → 응답. 데모 구현은 미리 작성된 응답을 키워드로 고른다 */
  ask(question: string): Promise<KnowledgeAnswer>;
}

export interface AdminRepository {
  organizations(): Promise<OrganizationRecord[]>;
  users(): Promise<AdminUserRecord[]>;
  aiJobs(): Promise<AIJobRecord[]>;
  models(): Promise<ModelVersionRecord[]>;
  auditLogs(): Promise<AuditLogRecord[]>;
}

export interface Repositories {
  /** 데이터 출처. 'demo'이면 화면에 시연 모드 표식을 반드시 보여 준다 */
  source: "demo";
  patients: PatientRepository;
  assessments: AssessmentRepository;
  motion: MotionRepository;
  gait: GaitRepository;
  plans: RehabPlanRepository;
  consultations: ConsultationRepository;
  reports: ReportRepository;
  schedules: ScheduleRepository;
  knowledge: KnowledgeRepository;
  admin: AdminRepository;
}
