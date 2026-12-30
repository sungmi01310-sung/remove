import {
  IDEMPOTENCY_KEY_HEADER,
  type AnalysisJobAccepted,
  type AnalysisJobView,
  type ApiSuccess,
  type ExerciseAnalysisCatalogItem,
  type ExerciseComparisonView,
  type ExerciseRepetitionResult,
  type ExerciseResultDetail,
  type ExerciseResultSummary,
  type ExerciseReviewDecision,
  type ExerciseTimeSeriesView,
} from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { newRequestId } from "@/features/rehab/use-org";
import { api } from "@/lib/backend-api";

const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}, headers?: Record<string, string>) => data(api.post<ApiSuccess<T>>(path, body, headers ? { headers } : undefined));

/**
 * STEP 10 운동 동작 분석 API. 각도·반복·DTW 값은 서버(Python exercise-motion-analysis)가 저장된 좌표로 계산한다.
 * 화면은 운동·측면·촬영 방향(세션 생성 시)과 분석 요청만 보낸다 — 환자·기관·출처·수치는 서버가 결정한다.
 */
export const exerciseApi = {
  catalog: () => get<ExerciseAnalysisCatalogItem[]>("/exercise-analysis/catalog"),
  requestAnalysis: (patientId: string, motionSessionId: string, reanalyze = false) =>
    post<AnalysisJobAccepted>("/analysis/jobs", { analysisType: "MOTION_ANALYSIS", patientId, motionSessionId, ...(reanalyze ? { reanalyze: true } : {}) }, { [IDEMPOTENCY_KEY_HEADER]: newRequestId() }),
  job: (id: string) => get<AnalysisJobView>(`/analysis/jobs/${id}`),
  forPatient: (patientId: string) => get<ExerciseResultSummary[]>(`/patients/${patientId}/exercise-analysis-results`),
  mine: () => get<ExerciseResultSummary[]>("/patients/me/exercise-analysis-results"),
  detail: (id: string) => get<ExerciseResultDetail>(`/exercise-analysis-results/${id}`),
  repetitions: (id: string) => get<ExerciseRepetitionResult[]>(`/exercise-analysis-results/${id}/repetitions`),
  timeSeries: (id: string) => get<ExerciseTimeSeriesView>(`/exercise-analysis-results/${id}/time-series`),
  review: (id: string, decision: ExerciseReviewDecision, note: string) => post<ExerciseResultDetail>(`/exercise-analysis-results/${id}/review`, { decision, ...(note.trim() ? { note: note.trim() } : {}) }),
  publish: (id: string) => post<ExerciseResultDetail>(`/exercise-analysis-results/${id}/publish`),
  compare: (currentId: string) => get<ExerciseComparisonView>(`/exercise-analysis-results/compare?currentId=${currentId}`),
};

export const exerciseKeys = {
  catalog: (org: string) => ["exercise-catalog", org] as const,
  results: (org: string, patient: string) => ["exercise-results", org, patient] as const,
  detail: (org: string, id: string) => ["exercise-result", org, id] as const,
  timeSeries: (org: string, id: string) => ["exercise-time-series", org, id] as const,
  compare: (org: string, id: string) => ["exercise-compare", org, id] as const,
  job: (org: string, id: string) => ["exercise-job", org, id] as const,
};
