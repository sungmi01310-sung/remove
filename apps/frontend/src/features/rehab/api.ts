import type {
  AdherenceMetrics,
  AnalysisListResponse,
  ApiSuccess,
  CareAssignmentView,
  ClinicalAssessmentView,
  ConsentView,
  CreateCheckInRequest,
  CreateClinicalAssessmentRequest,
  ExerciseDetailView,
  ExerciseScheduleView,
  ExerciseSessionView,
  ExerciseSummaryView,
  ExerciseVersionView,
  OrganizationOperationalSummary,
  Paginated,
  PatientCheckInView,
  PatientClinicalDetail,
  PatientListEntry,
  PatientOperationalDetail,
  PatientOperationalEntry,
  PatientSelfDetail,
  PendingPatientInvitation,
  RecordPerformanceRequest,
  RegisterPatientRequest,
  RegisterPatientResponse,
  RehabGoalView,
  RehabilitationProgressView,
  RehabPlanAction,
  RehabPlanCreateRequest,
  RehabPlanDetailView,
  RehabPlanExerciseInput,
  RehabPlanSummaryView,
  RehabPlanTemplateView,
  RehabPlanUpdateRequest,
  RehabPlanVersionView,
  TherapistDashboardView,
  TherapistFeedbackView,
  TherapistOption,
  TimelineEvent,
  TodayScheduleResponse,
  UpdateClinicalAssessmentRequest,
} from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { api } from "@/lib/backend-api";

type Q = Record<string, string | number | undefined | null>;
const qs = (q: Q) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}) => data(api.post<ApiSuccess<T>>(path, body));
const patch = <T,>(path: string, body: unknown) => data(api.patch<ApiSuccess<T>>(path, body));
const del = <T,>(path: string) => data(api.delete<ApiSuccess<T>>(path));

export interface PatientListQuery {
  search?: string;
  status?: string;
  planStatus?: "ACTIVE" | "NONE";
  sortBy?: "registeredAt" | "patientCode" | "displayName";
  sortOrder?: "asc" | "desc";
  page?: number;
  limit?: number;
}

/** STEP 06 환자 관리·재활 API(실제 NestJS). 응답 봉투에서 data만 반환한다. */
export const rehabApi = {
  // 환자
  therapistPatients: (q: PatientListQuery) => get<Paginated<PatientListEntry>>(`/patients${qs({ ...q })}`),
  adminPatients: (q: PatientListQuery) => get<Paginated<PatientOperationalEntry>>(`/patients${qs({ ...q, planStatus: undefined })}`),
  patientClinical: (id: string) => get<PatientClinicalDetail>(`/patients/${id}`),
  patientOperational: (id: string) => get<PatientOperationalDetail>(`/patients/${id}/operational`),
  me: () => get<PatientSelfDetail>("/patients/me"),
  registerPatient: (body: RegisterPatientRequest) => post<RegisterPatientResponse>("/patients", body),
  pendingInvitations: () => get<PendingPatientInvitation[]>("/patients/invitations"),
  revokeInvitation: (id: string) => post<{ invitationId: string }>(`/patients/invitations/${id}/revoke`),
  setPatientStatus: (id: string, status: string, reasonCode?: string) => patch<PatientOperationalDetail>(`/patients/${id}/status`, { status, ...(reasonCode ? { reasonCode } : {}) }),
  timeline: (id: string, before?: string) => get<{ items: TimelineEvent[]; nextBefore: string | null }>(`/patients/${id}/timeline${qs({ before, limit: 30 })}`),
  // 담당
  therapistOptions: () => get<TherapistOption[]>("/therapists"),
  assignments: (patientId: string) => get<CareAssignmentView[]>(`/patients/${patientId}/assignments`),
  assign: (patientId: string, therapistId: string, replaceAssignmentId?: string) => post<CareAssignmentView>(`/patients/${patientId}/assignments`, { therapistId, ...(replaceAssignmentId ? { replaceAssignmentId } : {}) }),
  endAssignment: (patientId: string, assignmentId: string) => patch<CareAssignmentView>(`/patients/${patientId}/assignments/${assignmentId}/end`, {}),
  // 평가·목표
  assessments: (patientId: string) => get<ClinicalAssessmentView[]>(`/patients/${patientId}/clinical-assessments`),
  createAssessment: (patientId: string, body: CreateClinicalAssessmentRequest) => post<ClinicalAssessmentView>(`/patients/${patientId}/clinical-assessments`, body),
  updateAssessment: (id: string, body: UpdateClinicalAssessmentRequest) => patch<ClinicalAssessmentView>(`/clinical-assessments/${id}`, body),
  finalizeAssessment: (id: string, revision: number) => post<ClinicalAssessmentView>(`/clinical-assessments/${id}/finalize`, { revision }),
  reviseAssessment: (id: string) => post<ClinicalAssessmentView>(`/clinical-assessments/${id}/revise`),
  goals: (patientId: string) => get<RehabGoalView[]>(`/patients/${patientId}/goals`),
  createGoal: (patientId: string, body: { title: string; description?: string | null; targetDate?: string | null; visibility?: string }) => post<RehabGoalView>(`/patients/${patientId}/goals`, body),
  setGoalStatus: (id: string, revision: number, status: string) => patch<RehabGoalView>(`/rehab-goals/${id}/status`, { revision, status }),
  // 운동 라이브러리
  exercises: (q: Q) => get<Paginated<ExerciseSummaryView>>(`/exercises${qs(q)}`),
  exercise: (id: string) => get<ExerciseDetailView>(`/exercises/${id}`),
  exerciseVersions: (id: string) => get<ExerciseVersionView[]>(`/exercises/${id}/versions`),
  createExercise: (body: Record<string, unknown>) => post<ExerciseDetailView>("/exercises", body),
  updateExercise: (id: string, body: Record<string, unknown>) => patch<ExerciseDetailView>(`/exercises/${id}`, body),
  publishExercise: (id: string) => post<ExerciseDetailView>(`/exercises/${id}/publish`),
  archiveExercise: (id: string) => post<ExerciseDetailView>(`/exercises/${id}/archive`),
  // 프로그램
  plansOf: (patientId: string) => get<RehabPlanSummaryView[]>(`/patients/${patientId}/rehab-plans`),
  myPlans: () => get<RehabPlanDetailView[]>("/patients/me/rehab-plans"),
  plan: (id: string) => get<RehabPlanDetailView>(`/rehab-plans/${id}`),
  planVersions: (id: string) => get<RehabPlanVersionView[]>(`/rehab-plans/${id}/versions`),
  createPlan: (patientId: string, body: RehabPlanCreateRequest) => post<RehabPlanDetailView>(`/patients/${patientId}/rehab-plans`, body),
  createPlanFromTemplate: (patientId: string, body: { templateId: string; title?: string; startDate?: string; endDate?: string }) => post<RehabPlanDetailView>(`/patients/${patientId}/rehab-plans/from-template`, body),
  updatePlan: (id: string, body: RehabPlanUpdateRequest) => patch<RehabPlanDetailView>(`/rehab-plans/${id}`, body),
  transitionPlan: (id: string, action: RehabPlanAction, revision: number, reason?: string) => post<RehabPlanDetailView>(`/rehab-plans/${id}/${action}`, { revision, ...(reason ? { reason } : {}) }),
  removePlanItem: (id: string, itemId: string, revision: number, changeReason?: string) => del<RehabPlanDetailView>(`/rehab-plans/${id}/exercises/${itemId}${qs({ revision, changeReason })}`),
  templates: () => get<RehabPlanTemplateView[]>("/rehab-plan-templates"),
  createTemplate: (body: { title: string; description?: string | null; defaultDurationDays?: number | null; items: RehabPlanExerciseInput[] }) => post<RehabPlanTemplateView>("/rehab-plan-templates", body),
  duplicateTemplate: (id: string) => post<RehabPlanTemplateView>(`/rehab-plan-templates/${id}/duplicate`),
  archiveTemplate: (id: string) => post<RehabPlanTemplateView>(`/rehab-plan-templates/${id}/archive`),
  // 일정·수행
  today: () => get<TodayScheduleResponse>("/patients/me/schedules/today"),
  mySchedules: (from?: string, to?: string) => get<ExerciseScheduleView[]>(`/patients/me/schedules${qs({ from, to })}`),
  patientSchedules: (patientId: string, from?: string, to?: string) => get<ExerciseScheduleView[]>(`/patients/${patientId}/schedules${qs({ from, to })}`),
  startSession: (exerciseScheduleId: string, clientRequestId: string) => post<ExerciseSessionView>("/exercise-sessions/start", { exerciseScheduleId, clientRequestId }),
  session: (id: string) => get<ExerciseSessionView>(`/exercise-sessions/${id}`),
  recordPerformance: (id: string, body: RecordPerformanceRequest) => post<ExerciseSessionView>(`/exercise-sessions/${id}/performances`, body),
  completeSession: (id: string) => post<ExerciseSessionView>(`/exercise-sessions/${id}/complete`),
  abortSession: (id: string, body: { reason?: string | null; discomfortScore?: number | null; requestsTherapistReview?: boolean; clientRequestId: string }) => post<ExerciseSessionView>(`/exercise-sessions/${id}/abort`, body),
  skipSchedule: (id: string, reason?: string | null) => post<ExerciseScheduleView>(`/exercise-schedules/${id}/skip`, { reason: reason ?? null }),
  mySessions: (q: Q = {}) => get<ExerciseSessionView[]>(`/patients/me/exercise-sessions${qs(q)}`),
  patientSessions: (patientId: string, q: Q = {}) => get<ExerciseSessionView[]>(`/patients/${patientId}/exercise-sessions${qs(q)}`),
  // 자기보고·피드백
  createCheckIn: (body: CreateCheckInRequest) => post<PatientCheckInView>("/patients/me/check-ins", body),
  myCheckIns: () => get<PatientCheckInView[]>("/patients/me/check-ins"),
  patientCheckIns: (patientId: string) => get<PatientCheckInView[]>(`/patients/${patientId}/check-ins`),
  acknowledgeCheckIn: (id: string) => post<PatientCheckInView>(`/check-ins/${id}/acknowledge`),
  myFeedback: () => get<TherapistFeedbackView[]>("/patients/me/feedback"),
  patientFeedback: (patientId: string) => get<TherapistFeedbackView[]>(`/patients/${patientId}/feedback`),
  createFeedback: (patientId: string, body: { content: string; visibility: "INTERNAL" | "PATIENT_VISIBLE"; exerciseSessionId?: string | null; checkInId?: string | null }) => post<TherapistFeedbackView>(`/patients/${patientId}/feedback`, body),
  publishFeedback: (id: string, revision: number) => post<TherapistFeedbackView>(`/feedback/${id}/publish`, { revision }),
  // 진행률·대시보드
  myProgress: (from?: string, to?: string) => get<RehabilitationProgressView>(`/patients/me/progress${qs({ from, to })}`),
  patientProgress: (patientId: string, from?: string, to?: string) => get<RehabilitationProgressView>(`/patients/${patientId}/progress${qs({ from, to })}`),
  therapistDashboard: () => get<TherapistDashboardView>("/therapists/me/dashboard"),
  operationalSummary: (orgId: string) => get<OrganizationOperationalSummary>(`/organizations/${orgId}/operational-summary`),
  // 동의·AI
  myConsents: () => get<ConsentView[]>("/patients/me/consents"),
  analyses: (patientId: string) => get<AnalysisListResponse>(`/patients/${patientId}/analyses`),
};

export type { AdherenceMetrics };

/**
 * Query Key — 항상 [도메인, 기관 ID, ...] 형태로 기관 컨텍스트를 포함한다.
 * 기관 전환·로그아웃·비밀번호 변경 시 queryClient.clear()로 전부 제거되며(STEP 05), 키 수준에서도 이전 기관 데이터가 섞이지 않는다.
 * 민감한 환자 Query Cache는 브라우저 영구 저장소에 저장하지 않는다(persist 미사용).
 */
export const rk = {
  patients: (org: string, q: object) => ["patients", org, q] as const,
  patientsAll: (org: string) => ["patients", org] as const,
  patient: (org: string, id: string) => ["patient", org, id] as const,
  me: (org: string) => ["patient", org, "me"] as const,
  invitations: (org: string) => ["patient-invitations", org] as const,
  timeline: (org: string, id: string) => ["timeline", org, id] as const,
  therapists: (org: string) => ["therapists", org] as const,
  assignments: (org: string, id: string) => ["assignments", org, id] as const,
  assessments: (org: string, id: string) => ["assessments", org, id] as const,
  goals: (org: string, id: string) => ["goals", org, id] as const,
  exercises: (org: string, q: object) => ["exercises", org, q] as const,
  exercisesAll: (org: string) => ["exercises", org] as const,
  exercise: (org: string, id: string) => ["exercise", org, id] as const,
  plans: (org: string, patientId: string) => ["rehab-plans", org, patientId] as const,
  myPlans: (org: string) => ["rehab-plans", org, "me"] as const,
  plan: (org: string, id: string) => ["rehab-plan", org, id] as const,
  planVersions: (org: string, id: string) => ["rehab-plan-versions", org, id] as const,
  templates: (org: string) => ["rehab-templates", org] as const,
  schedules: (org: string, scope: string, range: string) => ["exercise-schedules", org, scope, range] as const,
  today: (org: string) => ["exercise-schedules", org, "me", "today"] as const,
  session: (org: string, id: string) => ["exercise-session", org, id] as const,
  sessions: (org: string, patientId: string) => ["exercise-sessions", org, patientId] as const,
  checkIns: (org: string, patientId: string) => ["check-ins", org, patientId] as const,
  feedback: (org: string, patientId: string) => ["feedback", org, patientId] as const,
  progress: (org: string, patientId: string, range: string) => ["progress", org, patientId, range] as const,
  progressAll: (org: string) => ["progress", org] as const,
  dashboard: (org: string) => ["therapist-dashboard", org] as const,
  operational: (org: string) => ["operational-summary", org] as const,
  consents: (org: string) => ["consents", org] as const,
  analyses: (org: string, id: string) => ["analyses", org, id] as const,
};
