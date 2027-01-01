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
  CreateAgentRunRequest,
  Paged,
  ReviewAgentDraftRequest,
} from "@remove/shared-types";
import { del, get, post as send } from "@/lib/backend-data";

/** 답변·문서 처리처럼 오래 걸리는 요청은 30초까지 기다린다 */
const post = <T,>(path: string, body?: unknown, key?: string) => send<T>(path, body, { key, timeoutMs: 30_000 });

/** STEP 17 AI Copilot API. 기관·역할·권한은 서버가 정하고, 환자는 대화를 만들 때 한 번만 보낸다. */
export const copilotApi = {
  access: () => get<AgentAccessView>("/agent/access"),
  createThread: (patientId: string | null) => post<AgentThreadView>("/agent/threads", { patientId }),
  threads: (page: number, patientId?: string) => get<Paged<AgentThreadDetail>>(`/agent/threads?page=${page}&pageSize=10${patientId ? `&patientId=${patientId}` : ""}`),
  deleteThread: (id: string) => del<{ id: string }>(`/agent/threads/${id}`),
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
