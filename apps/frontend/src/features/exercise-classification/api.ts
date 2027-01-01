import {
  IDEMPOTENCY_KEY_HEADER,
  type AnalysisJobAccepted,
  type AnalysisJobView,
  type ApiSuccess,
  type ClassificationModelEntry,
  type AiEvaluationSummary,
  type ClassificationModelsResponse,
  type CreateClassificationConfirmationRequest,
  type ExerciseClassificationResultDetail,
  type ExerciseClassificationResultSummary,
} from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { newRequestId } from "@/features/rehab/use-org";
import { api } from "@/lib/backend-api";

const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}, headers?: Record<string, string>) => data(api.post<ApiSuccess<T>>(path, body, headers ? { headers } : undefined));

/**
 * STEP 11 운동 종류 분류 API. 예측은 서버의 학습된 PyTorch 모델이 저장된 좌표로 계산한다(화면은 요청·조회·확인만).
 * 모델은 서버가 결정·고정한다 — 클라이언트는 모델을 지정할 수 없다.
 */
export const classificationApi = {
  request: (patientId: string, motionSessionId: string, reanalyze = false) =>
    post<AnalysisJobAccepted>("/analysis/jobs", { analysisType: "EXERCISE_CLASSIFICATION", patientId, motionSessionId, ...(reanalyze ? { reanalyze: true } : {}) }, { [IDEMPOTENCY_KEY_HEADER]: newRequestId() }),
  /** STEP 10 연동: 치료사가 확인한 운동·측면으로 동작 분석 */
  requestMotionAnalysis: (patientId: string, motionSessionId: string, classificationConfirmationId: string) =>
    post<AnalysisJobAccepted>("/analysis/jobs", { analysisType: "MOTION_ANALYSIS", patientId, motionSessionId, classificationConfirmationId }, { [IDEMPOTENCY_KEY_HEADER]: newRequestId() }),
  job: (id: string) => get<AnalysisJobView>(`/analysis/jobs/${id}`),
  forPatient: (patientId: string) => get<ExerciseClassificationResultSummary[]>(`/patients/${patientId}/exercise-classification-results`),
  mine: () => get<ExerciseClassificationResultSummary[]>("/patients/me/exercise-classification-results"),
  detail: (id: string) => get<ExerciseClassificationResultDetail>(`/exercise-classification-results/${id}`),
  confirm: (id: string, body: CreateClassificationConfirmationRequest) => post<ExerciseClassificationResultDetail>(`/exercise-classification-results/${id}/confirmations`, body),
  review: (id: string, decision: "REVIEWED" | "REJECTED", note: string) => post<ExerciseClassificationResultDetail>(`/exercise-classification-results/${id}/reviews`, { decision, ...(note.trim() ? { note: note.trim() } : {}) }),
  publish: (id: string) => post<ExerciseClassificationResultDetail>(`/exercise-classification-results/${id}/publications`),
  models: () => get<ClassificationModelsResponse>("/ai-models/exercise-classification"),
  evaluations: () => get<AiEvaluationSummary>("/ai-models/evaluations"),
  model: (version: string) => get<ClassificationModelEntry>(`/ai-models/exercise-classification/${encodeURIComponent(version)}`),
};

export const classificationKeys = {
  results: (org: string, patient: string) => ["classification-results", org, patient] as const,
  detail: (org: string, id: string) => ["classification-result", org, id] as const,
  job: (org: string, id: string) => ["classification-job", org, id] as const,
  evaluations: (org: string) => ["ai-evaluations", org] as const,
  models: (org: string) => ["classification-models", org] as const,
};
