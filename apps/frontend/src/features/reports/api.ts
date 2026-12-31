import type { AdminReportOperations, ApiFailure, ApiSuccess, CreateReportRequest, MyReport, Paged, ReportDetail, ReportKind, ReportReviewDecision, ReportSummary, ReportVersionDetail } from "@remove/shared-types";
import { unwrap } from "@/features/auth/api/auth.api";
import type { PeriodFilter } from "@/features/analytics/api";
import { ApiError } from "@/lib/api-client";
import { api } from "@/lib/backend-api";
import { requireApiBaseUrl } from "@/lib/env";

const get = <T,>(path: string) => unwrap(api.get<ApiSuccess<T>>(path));
const post = <T,>(path: string, body: unknown = {}) => unwrap(api.post<ApiSuccess<T>>(path, body, { timeoutMs: 30_000 }));
const qs = (o: object) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString();
const v = (id: string, version: number) => `/reports/${id}/versions/${version}`;

/** STEP 19 리포트 API. 받은 내용과 PDF는 브라우저 저장소에 남기지 않는다. */
export const reportsApi = {
  list: (q: { page: number; patientId?: string; kind?: ReportKind }) => get<Paged<ReportSummary>>(`/reports?${qs(q)}`),
  get: (id: string) => get<ReportDetail>(`/reports/${id}`),
  version: (id: string, version: number) => get<ReportVersionDetail>(v(id, version)),
  create: (body: CreateReportRequest) => post<ReportDetail>("/reports", body),
  newVersion: (id: string) => post<ReportDetail>(`/reports/${id}/versions`),
  saveComment: (id: string, version: number, body: { comment: string; contentHash: string }) => unwrap(api.patch<ApiSuccess<ReportVersionDetail>>(v(id, version), body)),
  submit: (id: string, version: number, contentHash: string) => post<ReportVersionDetail>(`${v(id, version)}/submit`, { contentHash }),
  review: (id: string, version: number, body: { decision: ReportReviewDecision; contentHash: string; snapshotHash: string; comment?: string }) => post<ReportVersionDetail>(`${v(id, version)}/review`, body),
  retry: (id: string, version: number) => post<ReportVersionDetail>(`${v(id, version)}/retry`),
  publish: (id: string, version: number) => post<ReportDetail>(`/reports/${id}/publish`, { version }),
  unpublish: (id: string) => post<ReportDetail>(`/reports/${id}/unpublish`),
  remove: (id: string) => unwrap(api.delete<ApiSuccess<{ id: string }>>(`/reports/${id}`)),
  mine: () => get<MyReport[]>("/patients/me/reports"),
  operations: (f: PeriodFilter) => get<AdminReportOperations>(`/admin/reports/operations?${qs(f)}`),
  /** 로그인 Cookie로 서버에서 직접 받는다(주소에 Token이 없다). 접속 시간이 지났으면 한 번 갱신하고 다시 받는다 */
  async download(path: string, fileName: string): Promise<void> {
    const load = () => fetch(`${requireApiBaseUrl()}${path}`, { credentials: "include", cache: "no-store" });
    let res = await load();
    if (res.status === 401) {
      await get("/auth/me");
      res = await load();
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as ApiFailure | null;
      throw new ApiError({ message: body?.error.message ?? "PDF를 받지 못했습니다.", code: body?.error.code ?? "INVALID_RESPONSE", status: res.status, requestId: null });
    }
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: fileName });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
};
export const reportKeys = {
  all: (org: string, member: string) => ["reports", org, member] as const,
};
