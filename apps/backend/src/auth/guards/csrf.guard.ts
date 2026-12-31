import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AUTH_COOKIE, CSRF_HEADER } from '@remove/shared-types';
import { AuthErrors } from '../../common/errors/auth-errors.js';
import { AppConfigService } from '../../config/app-config.service.js';
import { IS_INTERNAL_SERVICE_KEY } from '../decorators/internal-service.decorator.js';
import { CSRF_REFRESH_BINDING } from '../decorators/csrf-binding.decorator.js';
import { ANONYMOUS_BINDING, CsrfService } from '../services/csrf.service.js';
import { SessionService } from '../services/session.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function originOf(req: Request): string | null {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin !== 'null') return origin;
  const referer = req.headers.referer;
  if (typeof referer === 'string') {
    try {
      return new URL(referer).origin;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 모든 상태 변경 요청(POST·PATCH·PUT·DELETE)에 적용되는 전역 CSRF Guard (JwtAuthGuard 다음에 실행).
 * 1) Origin(없으면 Referer)이 허용 Origin 목록에 있어야 한다 — 로그인·가입·Refresh·로그아웃 포함.
 * 2) X-CSRF-Token Header == remove_csrf Cookie, HMAC 유효, 결합 세션 == 현재 세션.
 * SameSite Cookie만으로 CSRF 보호를 대체하지 않는다.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly csrf: CsrfService,
    private readonly sessions: SessionService,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method.toUpperCase())) return true;

    // 서버 간 호출(Cookie를 쓰지 않고 전용 Token Guard가 인증하는 경로)만 제외한다
    if (this.reflector.getAllAndOverride<boolean>(IS_INTERNAL_SERVICE_KEY, [context.getHandler(), context.getClass()])) return true;

    const origin = originOf(req);
    if (!origin || !this.config.corsOrigins.includes(origin)) throw AuthErrors.csrfInvalid();

    const header = req.headers[CSRF_HEADER];
    const cookie = (req.cookies as Record<string, unknown> | undefined)?.[AUTH_COOKIE.csrf];
    if (typeof header !== 'string' || typeof cookie !== 'string' || !this.csrf.equal(header, cookie)) throw AuthErrors.csrfInvalid();
    const binding = this.csrf.parse(header);
    if (!binding) throw AuthErrors.csrfInvalid();

    let expected: string;
    if (req.auth) {
      expected = req.auth.sessionId;
    } else if (this.reflector.getAllAndOverride<boolean>(CSRF_REFRESH_BINDING, [context.getHandler(), context.getClass()])) {
      const refresh = (req.cookies as Record<string, unknown> | undefined)?.[AUTH_COOKIE.refresh];
      expected = (await this.sessions.sessionIdForRefreshToken(typeof refresh === 'string' ? refresh : undefined)) ?? ANONYMOUS_BINDING;
    } else {
      expected = ANONYMOUS_BINDING;
    }
    if (binding !== expected) throw AuthErrors.csrfInvalid();
    return true;
  }
}
