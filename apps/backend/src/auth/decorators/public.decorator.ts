import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'remove:isPublic';
/**
 * 인증 없이 호출 가능한 라우트. 전역 JwtAuthGuard가 기본적으로 모든 API를 보호하므로
 * 공개가 필요한 곳(로그인·가입·CSRF 초기화·Refresh·로그아웃·초대 수락·Health)에만 명시한다.
 * 공개 라우트에서도 유효한 Access Cookie가 있으면 req.auth가 채워진다. CSRF 검사는 그대로 적용된다.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
