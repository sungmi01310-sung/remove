import {
  IDEMPOTENCY_KEY_HEADER,
  type AnalysisJobAccepted,
  type AnalysisJobView,
  type ApiSuccess,
  type GaitComparisonView,
  type GaitResultDetail,
  type GaitResultSummary,
  type GaitTimeSeriesView,
} from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { newRequestId } from "@/features/rehab/use-org";
import { api } from "@/lib/backend-api";

const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}, headers?: Record<string, string>) => data(api.post<ApiSuccess<T>>(path, body, headers ? { headers } : undefined));

export interface GaitPage {
  items: GaitResultSummary[];
  page: number;
  limit: number;
  total: number;
}

/**
 * STEP 12 보행 분석 API. 분석은 서버의 기하·Signal 알고리즘이 저장된 좌표로 계산한다(화면은 요청·조회·검토만).
 * 촬영 프로토콜은 기록 세션에 저장된 사용자 선택값을 서버가 그대로 쓴다.
 */
export const gaitApi = {
  request: (patientId: string, motionSessionId: string, reanalyze = false) =>
    post<AnalysisJobAccepted>("/analysis/jobs", { analysisType: "GAIT_ANALYSIS", patientId, motionSessionId, ...(reanalyze ? { reanalyze: true } : {}) }, { [IDEMPOTENCY_KEY_HEADER]: newRequestId() }),
  job: (id: string) => get<AnalysisJobView>(`/analysis/jobs/${id}`),
  forPatient: (patientId: string, page = 1) => get<GaitPage>(`/patients/${patientId}/gait-results?page=${page}&limit=20`),
  mine: (page = 1) => get<GaitPage>(`/patients/me/gait-results?page=${page}&limit=20`),
  detail: (id: string) => get<GaitResultDetail>(`/gait-results/${id}`),
  timeSeries: (id: string) => get<GaitTimeSeriesView>(`/gait-results/${id}/time-series`),
  compare: (currentId: string) => get<GaitComparisonView>(`/gait-results/compare?currentId=${currentId}`),
  review: (id: string, decision: "REVIEWED" | "REJECTED", note: string) => post<GaitResultDetail>(`/gait-results/${id}/reviews`, { decision, ...(note.trim() ? { note: note.trim() } : {}) }),
  publish: (id: string) => post<GaitResultDetail>(`/gait-results/${id}/publications`),
};

export const gaitKeys = {
  results: (org: string, patient: string) => ["gait-results", org, patient] as const,
  detail: (org: string, id: string) => ["gait-result", org, id] as const,
  timeSeries: (org: string, id: string) => ["gait-time-series", org, id] as const,
  compare: (org: string, id: string) => ["gait-compare", org, id] as const,
  job: (org: string, id: string) => ["gait-job", org, id] as const,
};
