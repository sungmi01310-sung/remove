import type { MembershipStatus, UserRole, UserStatus } from './enums.js';
import type { IsoDateTime, Uuid } from './common.js';

/**
 * 인증 API DTO (STEP 05). 토큰은 HttpOnly Cookie로만 전달되며 응답 본문에 포함되지 않는다.
 * passwordHash·tokenHash 등 내부 보안 필드는 어떤 응답에도 없다.
 */
export interface AuthUserView {
  id: Uuid;
  email: string;
  name: string;
  status: UserStatus;
}

export interface AuthMembershipView {
  id: Uuid;
  organizationId: Uuid;
  organizationName: string;
  role: UserRole;
  status: MembershipStatus;
  /** 역할별 프로필 ID (PATIENT → patientId, THERAPIST → therapistId) */
  patientId: Uuid | null;
  therapistId: Uuid | null;
}

/** POST /auth/login, GET /auth/me, POST /auth/switch-organization */
export interface AuthSessionResponse {
  user: AuthUserView;
  activeMembership: AuthMembershipView;
  /** 전환 가능한 활성 Membership 목록 */
  memberships: AuthMembershipView[];
  session: { id: Uuid; expiresAt: IsoDateTime };
}

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
  agreeToTerms: true;
  agreeToPrivacy: true;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface UpdateProfileRequest {
  name: string;
}

export interface SwitchOrganizationRequest {
  membershipId: Uuid;
}

export interface SessionView {
  id: Uuid;
  /** User-Agent에서 만든 간단한 기기 설명 */
  device: string;
  createdAt: IsoDateTime;
  lastSeenAt: IsoDateTime;
  expiresAt: IsoDateTime;
  current: boolean;
  expired: boolean;
}

export interface CreateInvitationRequest {
  email: string;
  role: 'THERAPIST';
}

export interface InvitationView {
  id: Uuid;
  organizationId: Uuid;
  email: string;
  role: 'THERAPIST';
  expiresAt: IsoDateTime;
  /** 이메일 미연동 개발 환경에서만 포함(운영에서는 항상 없음) */
  devInvitationToken?: string;
}

export interface AcceptInvitationRequest {
  token: string;
  /** 신규 계정 생성 시 필수, 기존 계정(로그인 상태) 연결 시 생략 */
  name?: string;
  password?: string;
}

/** 비밀번호 정책 (서버·클라이언트 공통) */
export const PASSWORD_POLICY = {
  minLength: 15,
  maxLength: 128,
  /** UTF-8 바이트 상한 (해시 입력 상한) */
  maxBytes: 512,
} as const;

/** 인증 Cookie·Header 이름 (backend가 설정, frontend는 CSRF 값만 읽는다) */
export const AUTH_COOKIE = {
  access: 'remove_at',
  refresh: 'remove_rt',
  csrf: 'remove_csrf',
} as const;
export const CSRF_HEADER = 'x-csrf-token';
