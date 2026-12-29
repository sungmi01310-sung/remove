import { IDEMPOTENCY_KEY_HEADER, type AnalysisJobAccepted, type AnalysisJobView, type ApiSuccess, type PostureComparisonView, type PostureResultDetail, type PostureResultSummary } from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { newRequestId } from "@/features/rehab/use-org";
import { api } from "@/lib/backend-api";

const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}, headers?: Record<string, string>) => data(api.post<ApiSuccess<T>>(path, body, headers ? { headers } : undefined));

/** STEP 09 자세 측정 API. 분석 값은 서버(Python)가 계산하며 화면은 결과만 조회한다(임의 수치 전송 경로 없음). */
export const postureApi = {
  requestAnalysis: (patientId: string, motionSessionId: string, reanalyze = false) =>
    post<AnalysisJobAccepted>("/analysis/jobs", { analysisType: "POSTURE_ANALYSIS", patientId, motionSessionId, ...(reanalyze ? { reanalyze: true } : {}) }, { [IDEMPOTENCY_KEY_HEADER]: newRequestId() }),
  job: (id: string) => get<AnalysisJobView>(`/analysis/jobs/${id}`),
  forPatient: (patientId: string) => get<PostureResultSummary[]>(`/patients/${patientId}/posture-results`),
  mine: () => get<PostureResultSummary[]>("/patients/me/posture-results"),
  detail: (id: string) => get<PostureResultDetail>(`/posture-results/${id}`),
  review: (id: string, decision: "REVIEWED" | "REJECTED", note: string) => post<PostureResultDetail>(`/posture-results/${id}/review`, { decision, ...(note.trim() ? { note: note.trim() } : {}) }),
  publish: (id: string) => post<PostureResultDetail>(`/posture-results/${id}/publish`),
  compare: (currentId: string) => get<PostureComparisonView>(`/posture-results/compare?currentId=${currentId}`),
};

export const postureKeys = {
  results: (org: string, patient: string) => ["posture-results", org, patient] as const,
  detail: (org: string, id: string) => ["posture-result", org, id] as const,
  compare: (org: string, id: string) => ["posture-compare", org, id] as const,
  job: (org: string, id: string) => ["posture-job", org, id] as const,
};
