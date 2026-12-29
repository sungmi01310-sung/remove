import { HttpStatus } from '@nestjs/common';
import { AppException } from './app-exception.js';

/**
 * 인증·권한 표준 예외. 메시지는 사용자 안내용이며 내부 판단 근거(계정 존재 여부 등)를 드러내지 않는다.
 */
export const AuthErrors = {
  invalidCredentials: () => new AppException('AUTH_INVALID_CREDENTIALS', '이메일 또는 비밀번호를 확인해주세요.', HttpStatus.UNAUTHORIZED),
  unauthorized: () => new AppException('AUTH_UNAUTHORIZED', '로그인이 필요합니다.', HttpStatus.UNAUTHORIZED),
  tokenExpired: () => new AppException('AUTH_TOKEN_EXPIRED', '로그인 시간이 만료되었습니다.', HttpStatus.UNAUTHORIZED),
  sessionRevoked: () => new AppException('AUTH_SESSION_REVOKED', '세션이 종료되었습니다. 다시 로그인해주세요.', HttpStatus.UNAUTHORIZED),
  refreshInvalid: () => new AppException('AUTH_REFRESH_INVALID', '세션을 갱신할 수 없습니다. 다시 로그인해주세요.', HttpStatus.UNAUTHORIZED),
  refreshReused: () =>
    new AppException('AUTH_REFRESH_REUSED', '보안을 위해 세션이 종료되었습니다. 다시 로그인해주세요.', HttpStatus.UNAUTHORIZED),
  accountInactive: () => new AppException('AUTH_ACCOUNT_INACTIVE', '이용할 수 없는 계정입니다. 기관 관리자에게 문의해주세요.', HttpStatus.FORBIDDEN),
  forbidden: () => new AppException('AUTH_FORBIDDEN', '이 작업을 수행할 권한이 없습니다.', HttpStatus.FORBIDDEN),
  roleForbidden: () => new AppException('AUTH_ROLE_FORBIDDEN', '현재 역할로는 접근할 수 없습니다.', HttpStatus.FORBIDDEN),
  organizationForbidden: () => new AppException('AUTH_ORGANIZATION_FORBIDDEN', '소속 기관의 데이터만 접근할 수 있습니다.', HttpStatus.FORBIDDEN),
  /** 환자 리소스 접근 거부는 존재 여부를 숨기기 위해 404로 응답한다(docs/22). */
  patientNotFound: () => new AppException('RESOURCE_NOT_FOUND', '요청한 리소스를 찾을 수 없습니다.', HttpStatus.NOT_FOUND),
  notFound: () => new AppException('RESOURCE_NOT_FOUND', '요청한 리소스를 찾을 수 없습니다.', HttpStatus.NOT_FOUND),
  csrfInvalid: () => new AppException('AUTH_CSRF_INVALID', '요청을 확인할 수 없습니다. 페이지를 새로고침한 뒤 다시 시도해주세요.', HttpStatus.FORBIDDEN),
  rateLimited: () => new AppException('AUTH_RATE_LIMITED', '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.', HttpStatus.TOO_MANY_REQUESTS),
  invitationInvalid: () => new AppException('AUTH_INVITATION_INVALID', '유효하지 않거나 만료된 초대입니다.', HttpStatus.BAD_REQUEST),
  emailTaken: () => new AppException('AUTH_EMAIL_TAKEN', '이미 가입된 이메일입니다.', HttpStatus.CONFLICT),
  registrationDisabled: () => new AppException('AUTH_REGISTRATION_DISABLED', '현재 공개 회원가입을 이용할 수 없습니다.', HttpStatus.FORBIDDEN),
  rateLimitUnavailable: () =>
    new AppException('SERVICE_UNAVAILABLE', '보안 확인 서비스를 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도해주세요.', HttpStatus.SERVICE_UNAVAILABLE),
};
