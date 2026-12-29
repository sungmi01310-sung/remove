import { Injectable } from '@nestjs/common';
import type { CookieOptions, Response } from 'express';
import { AUTH_COOKIE } from '@remove/shared-types';
import { AppConfigService } from '../../config/app-config.service.js';

/**
 * 인증 Cookie 설정·삭제를 한 곳에서 관리한다(삭제 시 설정과 같은 path·domain을 사용해야 실제로 지워진다).
 * - remove_at  (Access JWT)   HttpOnly, Path=/api, Max-Age=Access TTL
 * - remove_rt  (Refresh)      HttpOnly, Path=/api/v1/auth (refresh·logout·전환 요청에만 전송), Max-Age=세션 남은 시간
 * - remove_csrf (CSRF)        JS에서 읽어 X-CSRF-Token Header로 보내야 하므로 HttpOnly 아님, Path=/
 * Secure는 운영(HTTPS)에서 강제되고(env 검증), 로컬 HTTP 개발에서만 false다.
 */
@Injectable()
export class AuthCookieService {
  constructor(private readonly config: AppConfigService) {}

  private base(): CookieOptions {
    return { secure: this.config.cookieSecure, sameSite: this.config.cookieSameSite, domain: this.config.cookieDomain };
  }

  readonly paths = { access: '/api', refresh: '/api/v1/auth', csrf: '/' } as const;

  setAccess(res: Response, token: string) {
    res.cookie(AUTH_COOKIE.access, token, { ...this.base(), httpOnly: true, path: this.paths.access, maxAge: this.config.accessTokenTtlSeconds * 1000 });
  }

  setRefresh(res: Response, token: string, expiresAt: Date) {
    res.cookie(AUTH_COOKIE.refresh, token, { ...this.base(), httpOnly: true, path: this.paths.refresh, maxAge: Math.max(0, expiresAt.getTime() - Date.now()) });
  }

  setCsrf(res: Response, token: string) {
    res.cookie(AUTH_COOKIE.csrf, token, { ...this.base(), httpOnly: false, path: this.paths.csrf, maxAge: this.config.sessionTtlMs });
  }

  clearAuth(res: Response) {
    res.clearCookie(AUTH_COOKIE.access, { ...this.base(), httpOnly: true, path: this.paths.access });
    res.clearCookie(AUTH_COOKIE.refresh, { ...this.base(), httpOnly: true, path: this.paths.refresh });
  }

  clearCsrf(res: Response) {
    res.clearCookie(AUTH_COOKIE.csrf, { ...this.base(), httpOnly: false, path: this.paths.csrf });
  }
}
