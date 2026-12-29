import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import type { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AUTH_COOKIE } from '@remove/shared-types';
import { AppConfigService } from '../../config/app-config.service.js';
import type { AuthContext } from '../interfaces/auth-context.interface.js';
import type { JwtPayload } from '../interfaces/jwt-payload.interface.js';
import { SessionService } from '../services/session.service.js';
import { JWT_ALGORITHM } from '../services/token.service.js';

/** HttpOnly Cookie에서만 Access Token을 읽는다(Authorization Header 미지원 — 실제 인증 방식과 문서를 일치시킴). */
const fromAccessCookie = (req: Request): string | null => {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[AUTH_COOKIE.access];
  return typeof v === 'string' && v.length < 4096 ? v : null;
};

/**
 * passport-jwt: 서명(HS256만 허용 — none·RS256 등 다른 알고리즘 거부), exp, iss, aud 검증 →
 * validate()에서 DB 세션·사용자·Membership·기관 상태를 확인해 AuthContext를 만든다.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: AppConfigService,
    private readonly sessions: SessionService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([fromAccessCookie]),
      secretOrKey: config.jwtAccessSecret,
      algorithms: [JWT_ALGORITHM],
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
      ignoreExpiration: false,
    });
  }

  async validate(payload: JwtPayload): Promise<AuthContext> {
    return this.sessions.resolveContext(payload);
  }
}
