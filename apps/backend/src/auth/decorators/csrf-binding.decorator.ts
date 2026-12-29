import { SetMetadata } from '@nestjs/common';

export const CSRF_REFRESH_BINDING = 'remove:csrfRefreshBinding';
/**
 * Access Token이 만료되었을 수 있는 라우트(refresh·logout): CSRF 토큰의 세션 결합을
 * Refresh Cookie가 가리키는 세션으로 확인한다.
 */
export const CsrfBoundToRefreshSession = () => SetMetadata(CSRF_REFRESH_BINDING, true);
