import type {
  AcceptInvitationRequest,
  ApiSuccess,
  AuthSessionResponse,
  ChangePasswordRequest,
  CreateInvitationRequest,
  InvitationView,
  LoginRequest,
  RegisterRequest,
  SessionView,
  UserRole,
} from "@remove/shared-types";
import { api } from "@/lib/backend-api";

/** 실제 NestJS 인증·계정 API (STEP 05). 공통 응답 봉투 { success, data, requestId }에서 data만 꺼내 반환한다. */
export async function unwrap<T>(p: Promise<{ data: ApiSuccess<T> }>): Promise<T> {
  const envelope = (await p).data;
  return envelope.data;
}
const data = unwrap;

export interface ProfileView {
  id: string;
  email: string;
  name: string;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
}

export interface MemberRow {
  membershipId: string;
  role: UserRole;
  membershipStatus: "ACTIVE" | "INVITED" | "INACTIVE";
  joinedAt: string | null;
  userId: string;
  email: string;
  name: string;
  userStatus: string;
  lastLoginAt: string | null;
}

export interface AuditRow {
  id: string;
  action: string;
  result: "SUCCESS" | "FAILURE";
  resourceType: string;
  resourceId: string | null;
  requestId: string | null;
  createdAt: string;
  actorName: string | null;
}

export interface InvitationRow {
  id: string;
  email: string;
  role: "THERAPIST";
  expiresAt: string;
  createdAt: string;
  status: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
}

export interface OrganizationOverview {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  isDemo: boolean;
  memberCounts: Array<{ role: UserRole; status: string; count: number }>;
  activeSessions: number;
}

export interface AssignedPatient {
  id: string;
  patientCode: string;
  displayName: string;
  birthYear: number | null;
  assignedAt: string;
}

export interface InvitationPreview {
  organizationName: string;
  email: string;
  role: "THERAPIST" | "PATIENT";
  expiresAt: string;
  accountExists: boolean;
}

export const authApi = {
  me: () => data(api.get<ApiSuccess<AuthSessionResponse>>("/auth/me")),
  login: (body: LoginRequest) => data(api.post<ApiSuccess<AuthSessionResponse>>("/auth/login", body, { retryOnUnauthorized: false })),
  register: (body: RegisterRequest) => data(api.post<ApiSuccess<{ user: { id: string; email: string; name: string } }>>("/auth/register", body, { retryOnUnauthorized: false })),
  logout: () => data(api.post<ApiSuccess<{ revoked: boolean }>>("/auth/logout", {}, { retryOnUnauthorized: false })),
  logoutAll: () => data(api.post<ApiSuccess<{ revokedSessions: number }>>("/auth/logout-all")),
  sessions: () => data(api.get<ApiSuccess<SessionView[]>>("/auth/sessions")),
  revokeSession: (id: string) => data(api.delete<ApiSuccess<{ revoked: boolean; current: boolean }>>(`/auth/sessions/${id}`)),
  changePassword: (body: ChangePasswordRequest) => data(api.patch<ApiSuccess<{ reauthenticationRequired: true; revokedSessions: number }>>("/auth/password", body)),
  switchOrganization: (membershipId: string) => data(api.post<ApiSuccess<AuthSessionResponse>>("/auth/switch-organization", { membershipId })),
  previewInvitation: (token: string) => data(api.post<ApiSuccess<InvitationPreview>>("/auth/invitations/preview", { token }, { retryOnUnauthorized: false })),
  acceptInvitation: (body: AcceptInvitationRequest) =>
    data(api.post<ApiSuccess<{ organizationId: string; organizationName: string; role: "THERAPIST" | "PATIENT"; accountCreated: boolean }>>("/auth/invitations/accept", body, { retryOnUnauthorized: false })),
};

export const accountApi = {
  profile: () => data(api.get<ApiSuccess<ProfileView>>("/users/me")),
  updateProfile: (name: string) => data(api.patch<ApiSuccess<ProfileView>>("/users/me", { name })),
};

export const organizationApi = {
  overview: (orgId: string) => data(api.get<ApiSuccess<OrganizationOverview>>(`/organizations/${orgId}`)),
  members: (orgId: string) => data(api.get<ApiSuccess<MemberRow[]>>(`/organizations/${orgId}/members`)),
  setMemberStatus: (orgId: string, membershipId: string, status: "ACTIVE" | "INACTIVE") =>
    data(api.patch<ApiSuccess<{ membershipId: string; status: string; revokedSessions: number }>>(`/organizations/${orgId}/members/${membershipId}/status`, { status })),
  auditLogs: (orgId: string) => data(api.get<ApiSuccess<AuditRow[]>>(`/organizations/${orgId}/audit-logs`)),
  invitations: (orgId: string) => data(api.get<ApiSuccess<InvitationRow[]>>(`/organizations/${orgId}/invitations`)),
  createInvitation: (orgId: string, body: CreateInvitationRequest) => data(api.post<ApiSuccess<InvitationView>>(`/organizations/${orgId}/invitations`, body)),
};

export const careApi = {
  assignedPatients: () => data(api.get<ApiSuccess<AssignedPatient[]>>("/therapists/me/patients")),
  myPatientProfile: () => data(api.get<ApiSuccess<{ id: string; patientCode: string; displayName: string; birthYear: number | null; therapists: Array<{ id: string; displayName: string }> }>>("/patients/me")),
};

/** TanStack Query 키 — 기관 전환·로그아웃 시 queryClient.clear()로 모두 제거한다 */
export const authKeys = {
  me: ["auth", "me"] as const,
  sessions: ["auth", "sessions"] as const,
  profile: ["account", "profile"] as const,
  org: (orgId: string, part: string) => ["org", orgId, part] as const,
  assigned: ["care", "assigned"] as const,
  myPatient: ["care", "my-patient"] as const,
};
