import type { ApiSuccess, LiveSessionSummary, LiveSessionView, LiveSocketTicket } from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { api } from "@/lib/backend-api";

const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}) => data(api.post<ApiSuccess<T>>(path, body));

/** STEP 13 실시간 분석 REST(세션·Ticket·종료). Ticket은 메모리에서만 쓰고 저장·로그하지 않는다 */
export const liveApi = {
  ticket: () => post<LiveSocketTicket>("/live-analysis/socket-ticket"),
  create: (motionSessionId: string) => post<LiveSessionView>("/live-analysis/sessions", { motionSessionId }),
  get: (id: string) => get<LiveSessionView>(`/live-analysis/sessions/${id}`),
  summary: (id: string) => get<LiveSessionSummary>(`/live-analysis/sessions/${id}/summary`),
  stop: (id: string, requestFinalAnalysis = false) => post<LiveSessionSummary>(`/live-analysis/sessions/${id}/stop`, { requestFinalAnalysis }),
  finalAnalysis: (id: string) => post<{ aiJobId: string; replayed: boolean }>(`/live-analysis/sessions/${id}/final-analysis`),
  activeForPatient: (patientId: string) => get<{ session: LiveSessionView | null }>(`/live-analysis/patients/${patientId}/active-session`),
  ops: () => get<{ instanceId: string; store: string; connections: number; writerSessions: number; monitorSubscriptions: number; queuePressureSessions: number }>("/live-analysis/ops/metrics"),
};

export const liveKeys = {
  summary: (org: string, id: string) => ["live-summary", org, id] as const,
  active: (org: string, patientId: string) => ["live-active", org, patientId] as const,
  ops: (org: string) => ["live-ops", org] as const,
};
