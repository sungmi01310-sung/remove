import type {
  ApiSuccess,
  AskKnowledgeQuestionRequest,
  CreateKnowledgeDocumentRequest,
  CreateKnowledgeVersionRequest,
  FileUploadIntentResponse,
  KnowledgeAccessView,
  KnowledgeAdminJob,
  KnowledgeAdminMetrics,
  KnowledgeAnswerView,
  KnowledgeCategory,
  KnowledgeChunkPreview,
  KnowledgeCitationView,
  KnowledgeDocumentDetail,
  KnowledgeDocumentSummary,
  KnowledgeIndexView,
  KnowledgeMemberPermissionView,
  KnowledgeModelsResponse,
  KnowledgeQuestionAccepted,
  KnowledgeQuestionStatusView,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  Paged,
} from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { putWithProgress, sha256Hex } from "@/features/consultations/api";
import { api } from "@/lib/backend-api";

const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}, key?: string) =>
  data(api.post<ApiSuccess<T>>(path, body, { timeoutMs: 30_000, ...(key ? { headers: { "Idempotency-Key": key } } : {}) }));

/** STEP 16 지식 검색·문서 API. 기관과 권한은 서버가 로그인 정보로 정한다(화면에서 보내지 않는다). */
export const knowledgeApi = {
  access: () => get<KnowledgeAccessView>("/knowledge/access"),
  search: (body: KnowledgeSearchRequest) => post<KnowledgeSearchResponse>("/knowledge/search", body),
  ask: (body: AskKnowledgeQuestionRequest, key: string) => post<KnowledgeQuestionAccepted>("/knowledge/questions", body, key),
  questionStatus: (id: string) => get<KnowledgeQuestionStatusView>(`/knowledge/questions/${id}/status`),
  questionResult: (id: string) => get<KnowledgeAnswerView>(`/knowledge/questions/${id}/result`),
  citation: (id: string) => get<KnowledgeCitationView>(`/knowledge/citations/${id}`),
  documents: (page: number, category?: KnowledgeCategory) =>
    get<Paged<KnowledgeDocumentSummary>>(`/knowledge/documents?page=${page}&pageSize=20${category ? `&category=${category}` : ""}`),
  document: (id: string) => get<KnowledgeDocumentDetail>(`/knowledge/documents/${id}`),
  createDocument: (body: CreateKnowledgeDocumentRequest) => post<KnowledgeDocumentDetail>("/knowledge/documents", body),
  createVersion: (id: string, body: CreateKnowledgeVersionRequest) => post<KnowledgeDocumentDetail>(`/knowledge/documents/${id}/versions`, body),
  ingest: (versionId: string, key: string) => post<unknown>(`/knowledge/versions/${versionId}/ingest`, {}, key),
  retry: (versionId: string, key: string) => post<unknown>(`/knowledge/versions/${versionId}/retry`, {}, key),
  chunks: (versionId: string, page: number) => get<Paged<KnowledgeChunkPreview>>(`/knowledge/versions/${versionId}/chunks?page=${page}&pageSize=10`),
  publish: (versionId: string) => post<unknown>(`/knowledge/versions/${versionId}/publish`, { contentReviewed: true }),
  revoke: (versionId: string, reason: string) => post<unknown>(`/knowledge/versions/${versionId}/revoke`, { reason }),
  remove: (versionId: string, reason: string) => data(api.delete<ApiSuccess<unknown>>(`/knowledge/versions/${versionId}`, { body: { reason } })),
};

/** 관리자 운영 정보. 문서 제목·본문, 질문, 답변은 응답에 없다. */
export const knowledgeAdminApi = {
  metrics: () => get<KnowledgeAdminMetrics>("/admin/knowledge/metrics"),
  jobs: (page: number) => get<Paged<KnowledgeAdminJob>>(`/admin/knowledge/jobs?page=${page}&pageSize=10`),
  models: () => get<KnowledgeModelsResponse>("/admin/knowledge/models"),
  permissions: () => get<KnowledgeMemberPermissionView[]>("/admin/knowledge/permissions"),
  setPermission: (membershipId: string, body: { canManage: boolean; canPublish: boolean }) =>
    data(api.put<ApiSuccess<KnowledgeMemberPermissionView>>(`/admin/knowledge/permissions/${membershipId}`, body)),
  rebuild: (modelId: string, key: string) => post<KnowledgeIndexView>("/admin/knowledge/indexes", { modelId }, key),
  activate: (id: string) => post<KnowledgeIndexView>(`/admin/knowledge/indexes/${id}/activate`),
};

export const knowledgeKeys = {
  access: (org: string) => ["knowledge-access", org] as const,
  documents: (org: string, page: number, category: string) => ["knowledge-documents", org, page, category] as const,
  allDocuments: (org: string) => ["knowledge-documents", org] as const,
  document: (org: string, id: string) => ["knowledge-document", org, id] as const,
  chunks: (org: string, versionId: string, page: number) => ["knowledge-chunks", org, versionId, page] as const,
  question: (org: string, id: string) => ["knowledge-question", org, id] as const,
  answer: (org: string, id: string) => ["knowledge-answer", org, id] as const,
  citation: (org: string, id: string) => ["knowledge-citation", org, id] as const,
  admin: (org: string, part: string, page = 1) => ["knowledge-admin", org, part, page] as const,
};

export const KNOWLEDGE_MAX_FILE_BYTES = 20 * 1024 * 1024;
const MIME_BY_EXTENSION: Record<string, string> = { pdf: "application/pdf", md: "text/markdown", markdown: "text/markdown", txt: "text/plain" };

/** 브라우저가 .md 형식을 비워 두는 경우가 있어 확장자로 정한다. 실제 내용은 서버가 다시 확인한다. */
export const knowledgeMimeType = (fileName: string): string | null => MIME_BY_EXTENSION[fileName.split(".").pop()?.toLowerCase() ?? ""] ?? null;

/** 업로드 URL 발급 → 저장소로 직접 전송 → 서버 검증(크기·SHA-256·형식). 파일 ID를 돌려준다. */
export async function uploadKnowledgeFile(file: File, onProgress: (ratio: number) => void, signal: AbortSignal): Promise<string> {
  const mimeType = knowledgeMimeType(file.name);
  if (!mimeType) throw new Error("FILE_TYPE");
  const intent = await post<FileUploadIntentResponse>("/files/upload-intent", {
    purpose: "RAG_DOCUMENT",
    fileName: file.name,
    mimeType,
    sizeBytes: file.size,
    sha256: await sha256Hex(file),
  });
  await putWithProgress(intent.uploadUrl, file, mimeType, onProgress, signal);
  await post<unknown>(`/files/${intent.fileId}/complete`);
  return intent.fileId;
}
