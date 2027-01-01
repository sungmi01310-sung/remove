import {
  AI_JOB_TERMINAL_STATUSES,
  type AiCapabilitiesView,
  type AIJobStatus,
  type AnalysisJobAccepted,
  type AnalysisJobView,
  type AnalysisResultView,
  type CreatePipelineCheckRequest,
  type FileUploadIntentResponse,
  type FileView,
} from "@remove/shared-types";
import { newRequestId } from "@/features/rehab/use-org";
import { get, post } from "@/lib/backend-data";

/** STEP 07 비동기 AI 작업·파일 API (실제 NestJS). */
export const aiPipelineApi = {
  capabilities: () => get<AiCapabilitiesView>("/ai/capabilities"),
  myJobs: () => get<AnalysisJobView[]>("/analysis/jobs?limit=10"),
  job: (id: string) => get<AnalysisJobView>(`/analysis/jobs/${id}`),
  result: (id: string) => get<AnalysisResultView>(`/analysis/jobs/${id}/result`),
  cancel: (id: string) => post<AnalysisJobView>(`/analysis/jobs/${id}/cancel`),
  /** idempotencyKey는 같은 제출의 재시도 동안 유지한다(네트워크 재전송 시 중복 작업 방지) */
  pipelineCheck: (body: CreatePipelineCheckRequest, idempotencyKey: string) =>
    post<AnalysisJobAccepted>("/dev/ai/pipeline-check", body, { key: idempotencyKey }),
  uploadIntent: (body: { purpose: "DIAGNOSTIC_TEST"; fileName: string; mimeType: string; sizeBytes: number; sha256: string }) =>
    post<FileUploadIntentResponse>("/files/upload-intent", body),
  completeUpload: (fileId: string) => post<FileView>(`/files/${fileId}/complete`),
};

/** 저장된 좌표 기록의 분석 요청. 모델·알고리즘은 서버가 정한다 */
export const requestAnalysis = (analysisType: string, patientId: string, motionSessionId: string, extra: { reanalyze?: boolean; classificationConfirmationId?: string } = {}) =>
  post<AnalysisJobAccepted>("/analysis/jobs", { analysisType, patientId, motionSessionId, ...extra }, { key: newRequestId() });

export const isTerminal = (s: AIJobStatus) => AI_JOB_TERMINAL_STATUSES.includes(s);

/**
 * 폴링 간격: 처음 10초는 1초, 1분까지 2초, 그 뒤 5초. 종료 상태면 중단(false).
 * 탭이 백그라운드면 TanStack Query 기본값(refetchIntervalInBackground=false)으로 멈춘다.
 */
export function pollInterval(job: AnalysisJobView | undefined, failed = false): number | false {
  // 권한 상실(403/404)·네트워크 오류 등 조회 실패 시 자동 반복 요청을 멈춘다(사용자가 다시 시도)
  if (failed) return false;
  if (!job) return 1000;
  if (isTerminal(job.status)) return false;
  const elapsed = Date.now() - Date.parse(job.createdAt);
  return elapsed < 10_000 ? 1000 : elapsed < 60_000 ? 2000 : 5000;
}

export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * 서명 URL 업로드: 의도 생성 → Object Storage에 직접 PUT → 서버 검증(complete).
 * 서명 URL은 메모리에서만 사용하고 저장·로그하지 않는다.
 */
export async function uploadDiagnosticFile(file: File): Promise<FileView> {
  const sha256 = await sha256Hex(file);
  const intent = await aiPipelineApi.uploadIntent({ purpose: "DIAGNOSTIC_TEST", fileName: file.name, mimeType: file.type || "application/octet-stream", sizeBytes: file.size, sha256 });
  const put = await fetch(intent.uploadUrl, { method: intent.uploadMethod, headers: intent.requiredHeaders, body: file });
  if (!put.ok) throw new Error("UPLOAD_FAILED");
  return aiPipelineApi.completeUpload(intent.fileId);
}
