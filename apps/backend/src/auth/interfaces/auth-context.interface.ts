import type { UserRole } from '@remove/shared-types';

/**
 * 서버가 DB(세션·사용자·Membership)로 검증해 만든 인증 컨텍스트.
 * JwtStrategy만 생성하며 클라이언트 입력으로 만들거나 덮어쓸 수 없다(req.auth는 Express 요청 객체의 서버 측 필드).
 * role은 JWT payload가 아니라 DB의 Membership.role 값이다.
 */
export interface AuthContext {
  userId: string;
  sessionId: string;
  membershipId: string;
  organizationId: string;
  organizationName: string;
  role: UserRole;
  /** PATIENT Membership이면 환자 프로필 ID */
  patientId: string | null;
  /** THERAPIST Membership이면 치료사 프로필 ID */
  therapistId: string | null;
  email: string;
  name: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}
