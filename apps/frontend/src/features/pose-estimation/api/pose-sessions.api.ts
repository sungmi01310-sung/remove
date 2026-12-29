import type {
  ApiSuccess,
  CompletePoseSessionRequest,
  ConsentType,
  ConsentView,
  CreatePoseSessionRequest,
  LandmarkBatchAccepted,
  LandmarkBatchRequest,
  PoseSessionView,
} from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { api } from "@/lib/backend-api";

/** 프로토타입 동의 문구 버전(실제 의료기관의 법적 개인정보 처리 요건 충족을 의미하지 않음) */
export const POSE_CONSENT_POLICY_VERSION = "step08-pose-2026-12";

const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}) => data(api.post<ApiSuccess<T>>(path, body));

/** STEP 08 좌표 기록 API(NestJS). 원본 영상·프레임 이미지는 보내지 않고 좌표 배치만 보낸다. */
export const poseApi = {
  myConsents: () => get<ConsentView[]>("/patients/me/consents"),
  patientConsents: (patientId: string) => get<ConsentView[]>(`/patients/${patientId}/consents`),
  grant: (consentType: ConsentType) => post<ConsentView[]>("/patients/me/consents", { consentType, policyVersion: POSE_CONSENT_POLICY_VERSION }),
  revoke: (consentType: ConsentType) => post<ConsentView[]>(`/patients/me/consents/${consentType}/revoke`),
  create: (body: CreatePoseSessionRequest) => post<PoseSessionView>("/pose-sessions", body),
  get: (id: string) => get<PoseSessionView>(`/pose-sessions/${id}`),
  sendBatch: (id: string, batch: LandmarkBatchRequest) => post<LandmarkBatchAccepted>(`/pose-sessions/${id}/landmark-batches`, batch),
  complete: (id: string, body: CompletePoseSessionRequest) => post<PoseSessionView>(`/pose-sessions/${id}/complete`, body),
  cancel: (id: string, reason: string) => post<PoseSessionView>(`/pose-sessions/${id}/cancel`, { reason }),
  mine: () => get<PoseSessionView[]>("/patients/me/pose-sessions"),
  forPatient: (patientId: string) => get<PoseSessionView[]>(`/patients/${patientId}/pose-sessions`),
};

export const poseKeys = {
  consents: (org: string, patient: string) => ["pose-consents", org, patient] as const,
  sessions: (org: string, patient: string) => ["pose-sessions", org, patient] as const,
};
