import type {
  ApiSuccess,
  ConsentType,
  ConsentView,
  ConsultationRecordingView,
  ConsultationView,
  CreateRevisionRequest,
  FileUploadIntentResponse,
  ReviewedConsultationTranscriptInput,
  ConsultationTherapyNotesView,
  TherapyNoteDetail,
  TherapyNoteRevisionView,
  TherapyNoteSections,
  TranscriptRevisionView,
  TranscriptView,
} from "@remove/shared-types";
import { unwrap as data } from "@/features/auth/api/auth.api";
import { api } from "@/lib/backend-api";
import { requireApiBaseUrl } from "@/lib/env";

const get = <T,>(path: string) => data(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}) => data(api.post<ApiSuccess<T>>(path, body));
const patch = <T,>(path: string, body: unknown = {}) => data(api.patch<ApiSuccess<T>>(path, body));
const del = <T,>(path: string) => data(api.delete<ApiSuccess<T>>(path));

export const AUDIO_CONSENT_POLICY_VERSION = "step14-audio-2026-12";

/** STEP 14 상담 녹음·전사 API. 음성은 사전 서명 URL로 저장소에 직접 PUT(Base64 JSON 업로드 없음) */
export const consultationApi = {
  list: (patientId: string) => get<ConsultationView[]>(`/patients/${patientId}/consultations`),
  create: (patientId: string, title?: string) => post<ConsultationView>(`/patients/${patientId}/consultations`, title ? { title } : {}),
  get: (id: string) => get<ConsultationView>(`/consultations/${id}`),
  createRecording: (consultationId: string) => post<ConsultationRecordingView>(`/consultations/${consultationId}/recordings`, { participantsConfirmed: true }),
  recording: (id: string) => get<ConsultationRecordingView>(`/consultation-recordings/${id}`),
  uploadIntent: (id: string, body: { mimeType: string; sizeBytes: number; sha256: string; durationMs: number }) =>
    post<FileUploadIntentResponse>(`/consultation-recordings/${id}/upload`, body),
  finalize: (id: string) => post<ConsultationRecordingView>(`/consultation-recordings/${id}/finalize`),
  transcribe: (id: string, body: { language?: "ko" | "en" | "auto"; domainPrompt?: boolean; retranscribe?: boolean } = {}) =>
    post<{ aiJobId: string; replayed: boolean; modelId: string; modelRevision: string }>(`/consultation-recordings/${id}/transcriptions`, body),
  remove: (id: string, includeTranscripts: boolean) => del<ConsultationRecordingView>(`/consultation-recordings/${id}?includeTranscripts=${includeTranscripts}`),
  transcript: (id: string) => get<TranscriptView>(`/transcriptions/${id}`),
  revisions: (id: string) => get<TranscriptRevisionView[]>(`/transcriptions/${id}/revisions`),
  revise: (id: string, body: CreateRevisionRequest) => post<TranscriptView>(`/transcriptions/${id}/revisions`, body),
  finalizeTranscript: (id: string, baseRevision: number) => post<TranscriptView>(`/transcriptions/${id}/finalize`, { baseRevision, criticalTermsReviewed: true }),
  reviewedInput: (id: string) => get<ReviewedConsultationTranscriptInput>(`/transcriptions/${id}/reviewed-input`),
  patientConsents: (patientId: string) => get<ConsentView[]>(`/patients/${patientId}/consents`),
  myConsents: () => get<ConsentView[]>("/patients/me/consents"),
  grant: (consentType: ConsentType) => post<ConsentView[]>("/patients/me/consents", { consentType, policyVersion: AUDIO_CONSENT_POLICY_VERSION }),
  revoke: (consentType: ConsentType) => post<ConsentView[]>(`/patients/me/consents/${consentType}/revoke`),
  /** 원본 음성: 인증 Cookie로 서버 경유 스트림을 받아 Blob URL로 재생(사전 서명 URL을 쓰지 않음). 호출자가 URL을 해제한다 */
  async audioBlobUrl(id: string, signal?: AbortSignal): Promise<string> {
    const res = await fetch(`${requireApiBaseUrl()}/consultation-recordings/${id}/audio`, { credentials: "include", signal });
    if (!res.ok) throw new Error(`AUDIO_${res.status}`);
    return URL.createObjectURL(await res.blob());
  },
};

/** STEP 15 AI 치료 일지 초안 API(로컬 LLM — 서버가 모델·주소를 고정하며 화면에서 바꿀 수 없음) */
export const therapyNoteApi = {
  list: (consultationId: string) => get<ConsultationTherapyNotesView>(`/consultations/${consultationId}/therapy-notes`),
  generate: (consultationId: string, transcriptId: string, regenerate = false) =>
    post<{ aiJobId: string; replayed: boolean; noteId: string | null; modelId: string; promptVersion: string }>(`/consultations/${consultationId}/therapy-notes/generate`, { transcriptId, regenerate }),
  get: (id: string) => get<TherapyNoteDetail>(`/therapy-notes/${id}`),
  revisions: (id: string) => get<TherapyNoteRevisionView[]>(`/therapy-notes/${id}/revisions`),
  edit: (id: string, baseRevision: number, sections: TherapyNoteSections, reason?: string) => patch<TherapyNoteDetail>(`/therapy-notes/${id}`, { baseRevision, sections, ...(reason ? { reason } : {}) }),
  approve: (id: string, baseRevision: number, comment?: string) => post<TherapyNoteDetail>(`/therapy-notes/${id}/approve`, { baseRevision, evidenceReviewed: true, ...(comment ? { comment } : {}) }),
  reject: (id: string, baseRevision: number, reason: string) => post<TherapyNoteDetail>(`/therapy-notes/${id}/reject`, { baseRevision, reason }),
};

export const consultationKeys = {
  notes: (org: string, consultationId: string) => ["therapy-notes", org, consultationId] as const,
  note: (org: string, id: string) => ["therapy-note", org, id] as const,
  noteRevisions: (org: string, id: string) => ["therapy-note-revisions", org, id] as const,
  list: (org: string, patientId: string) => ["consultations", org, patientId] as const,
  one: (org: string, id: string) => ["consultation", org, id] as const,
  recording: (org: string, id: string) => ["consultation-recording", org, id] as const,
  transcript: (org: string, id: string) => ["transcript", org, id] as const,
  revisions: (org: string, id: string) => ["transcript-revisions", org, id] as const,
  consents: (org: string, patientId: string) => ["consultation-consents", org, patientId] as const,
};

/** XHR PUT(진행률·취소). 저장소 주소로 직접 업로드하고 인증 Cookie는 보내지 않는다 */
export function putWithProgress(url: string, blob: Blob, contentType: string, onProgress: (ratio: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`UPLOAD_${xhr.status}`)));
    xhr.onerror = () => reject(new Error("UPLOAD_NETWORK_ERROR"));
    xhr.onabort = () => reject(new Error("UPLOAD_CANCELLED"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(blob);
  });
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
