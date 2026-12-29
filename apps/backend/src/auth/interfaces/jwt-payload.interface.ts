import type { UserRole } from '@remove/shared-types';

/**
 * Access Token payload. role은 화면 편의용 정보이며 권한 판단에는 DB 값을 사용한다.
 * iss·aud·iat·exp는 서명 시 @nestjs/jwt가 추가하고 검증 시 확인한다.
 */
export interface JwtPayload {
  sub: string;
  sid: string;
  membershipId: string;
  organizationId: string;
  role: UserRole;
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string;
}
