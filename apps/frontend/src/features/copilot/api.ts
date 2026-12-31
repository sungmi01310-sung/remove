import type {
  AgentAccessView,
  AgentAdminHealth,
  AgentAdminJob,
  AgentAdminMetrics,
  AgentDraftView,
  AgentReviewRequestView,
  AgentRunAccepted,
  AgentRunDetail,
  AgentRunSummary,
  AgentThreadDetail,
  AgentThreadView,
  AgentTraceView,
  ApiSuccess,
  CreateAgentRunRequest,
  Paged,
  ReviewAgentDraftRequest,
} from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { api } from "@/lib/backend-api";

const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}, key?: string) =>
  data(api.post<ApiSuccess<T>>(path, body, { timeoutMs: 30_000, ...(key ? { headers: { "Idempotency-Key": key } } : {}) }));

/** STEP 17 AI Copilot API. 기관·역할·권한은 서버가 정하고, 환자는 대화를 만들 때 한 번만 보낸다. */
export const copilotApi = {
  access: () => get<AgentAccessView>("/agent/access"),
  createThread: (patientId: string | null) => post<AgentThreadView>("/agent/threads", { patientId }),
  threads: (page: number, patientId?: string) => get<Paged<AgentThreadDetail>>(`/agent/threads?page=${page}&pageSize=10${patientId ? `&patientId=${patientId}` : ""}`),
  deleteThread: (id: string) => data(api.delete<ApiSuccess<{ id: string }>>(`/agent/threads/${id}`)),
  createRun: (body: CreateAgentRunRequest, key: string) => post<AgentRunAccepted>("/agent/runs", body, key),
  run: (id: string) => get<AgentRunDetail>(`/agent/runs/${id}`),
  result: (id: string) => get<AgentDraftView>(`/agent/runs/${id}/result`),
  trace: (id: string) => get<AgentTraceView>(`/agent/runs/${id}/trace`),
  cancel: (id: string) => post<AgentRunSummary>(`/agent/runs/${id}/cancel`),
  reviewRequest: (id: string) => get<AgentReviewRequestView>(`/agent/runs/${id}/review`),
  approve: (id: string, body: ReviewAgentDraftRequest, key: string) => post<AgentRunSummary>(`/agent/runs/${id}/review/approve`, body, key),
  requestChanges: (id: string, body: ReviewAgentDraftRequest, key: string) => post<AgentRunSummary>(`/agent/runs/${id}/review/request-changes`, body, key),
  reject: (id: string, body: ReviewAgentDraftRequest) => post<AgentRunSummary>(`/agent/runs/${id}/review/reject`, body),
};

/** 관리자 운영 정보. 요청·초안·근거·환자 정보는 응답에 없다. */
export const copilotAdminApi = {
  metrics: () => get<AgentAdminMetrics>("/admin/agent/metrics"),
  jobs: (page: number) => get<Paged<AgentAdminJob>>(`/admin/agent/jobs?page=${page}&pageSize=10`),
  health: () => get<AgentAdminHealth>("/admin/agent/health"),
};

export const copilotKeys = {
  access: (org: string) => ["copilot-access", org] as const,
  threads: (org: string, patientId: string, page: number) => ["copilot-threads", org, patientId, page] as const,
  allThreads: (org: string) => ["copilot-threads", org] as const,
  run: (org: string, id: string) => ["copilot-run", org, id] as const,
  trace: (org: string, id: string) => ["copilot-trace", org, id] as const,
  content: (org: string, id: string, state: string) => ["copilot-content", org, id, state] as const,
  admin: (org: string, part: string, page = 1) => ["copilot-admin", org, part, page] as const,
};
