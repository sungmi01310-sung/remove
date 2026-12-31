import type {
  AdminAiJobAnalytics, AdminModelStatusAnalytics, AdminOperationsAnalytics, AgentResultAnalytics, AnalyticsPeriodKey, AnalyticsTimelinePage, ApiSuccess, ConsultationAnalytics, DataQualityAnalytics, ExerciseAnalytics, GaitAnalytics,
  MeasurementAnalytics, MetricDetailAnalytics, MotionAnalytics, MyAnalyticsOverview, PatientAnalyticsOverview, PeriodComparisonAnalytics, TherapistAnalyticsOverview,
} from "@remove/shared-types";
import { unwrap } from "@/features/auth/api/auth.api";
import { api } from "@/lib/backend-api";

export interface PeriodFilter {
  period: AnalyticsPeriodKey;
  from?: string;
  to?: string;
}
const qs = (o: object) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== false).map(([k, v]) => [k, String(v)])).toString();
const get = <T,>(path: string, params: object = {}) => unwrap(api.get<ApiSuccess<T>>(`${path}?${qs(params)}`));
const of = (id: string) => `/patients/${id}/analytics`;

export interface MeasurementViews {
  posture: MeasurementAnalytics;
  motion: MotionAnalytics;
  gait: GaitAnalytics;
}

/** STEP 18 기록 통계 API. 기간·필터를 바꾸면 서버가 다시 집계한다(화면에서 원본을 모아 계산하지 않는다). */
export const analyticsApi = {
  therapist: (f: PeriodFilter) => get<TherapistAnalyticsOverview>("/analytics/therapist/overview", f),
  overview: (id: string, f: PeriodFilter) => get<PatientAnalyticsOverview>(`${of(id)}/overview`, f),
  measurements: <K extends keyof MeasurementViews>(id: string, kind: K, f: PeriodFilter & { includeUnreviewed?: boolean }) => get<MeasurementViews[K]>(`${of(id)}/${kind}`, f),
  exercise: (id: string, f: PeriodFilter) => get<ExerciseAnalytics>(`${of(id)}/exercise`, f),
  consultations: (id: string, f: PeriodFilter) => get<ConsultationAnalytics>(`${of(id)}/consultations`, f),
  agent: (id: string, f: PeriodFilter) => get<AgentResultAnalytics>(`${of(id)}/agent-results`, f),
  quality: (id: string, f: PeriodFilter) => get<DataQualityAnalytics>(`${of(id)}/data-quality`, f),
  timeline: (id: string, f: PeriodFilter, cursor?: string) => get<AnalyticsTimelinePage>(`${of(id)}/timeline`, { ...f, cursor }),
  metric: (id: string, metricId: string, f: PeriodFilter & { includeUnreviewed?: boolean }) => get<MetricDetailAnalytics>(`${of(id)}/metrics/${metricId}`, f),
  compare: (id: string, metricId: string, f: PeriodFilter) => get<PeriodComparisonAnalytics>(`${of(id)}/compare`, { ...f, metricId }),
  mine: (f: PeriodFilter) => get<MyAnalyticsOverview>("/patients/me/analytics/overview", f),
  myMeasurements: (source: string, f: PeriodFilter) => get<MeasurementAnalytics>("/patients/me/analytics/metrics", { ...f, source }),
  myExercise: (f: PeriodFilter) => get<ExerciseAnalytics>("/patients/me/analytics/exercise", f),
  operations: (f: PeriodFilter) => get<AdminOperationsAnalytics>("/admin/analytics/operations", f),
  aiJobs: (f: PeriodFilter) => get<AdminAiJobAnalytics>("/admin/analytics/ai-jobs", f),
  models: (f: PeriodFilter) => get<AdminModelStatusAnalytics>("/admin/analytics/model-status", f),
};

/** 사용자·기관·대상·기간·조건이 다르면 다른 캐시다. 로그아웃·기관 전환 때 전체를 지운다(auth/hooks). */
export const analyticsKey = (who: { org: string; member: string }, subject: string, part: string, f: PeriodFilter, extra: object = {}) => ["analytics", who.org, who.member, subject, part, f, extra] as const;
