import { Injectable, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { AppException } from '../../common/errors/app-exception.js';
import { AuthErrors } from '../../common/errors/auth-errors.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import type { AuthContext } from '../interfaces/auth-context.interface.js';

/**
 * 전역 인증 Guard: 기본 거부. @Public() 라우트만 인증 없이 통과한다.
 * 공개 라우트라도 유효한 Access Cookie가 있으면 req.auth를 채운다(CSRF 세션 결합·초대 수락에 사용).
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  private isPublic(context: ExecutionContext) {
    return this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]) === true;
  }

  override async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    if (this.isPublic(context)) {
      try {
        await super.canActivate(context);
      } catch {
        // 공개 라우트: 인증 실패는 무시(익명으로 처리)
      }
      return true;
    }
    return (await super.canActivate(context)) as boolean;
  }

  override handleRequest<T = AuthContext>(err: unknown, user: T | false, info: unknown, context: ExecutionContext): T {
    const req = context.switchToHttp().getRequest<Request>();
    if (err instanceof AppException) throw err;
    if (err || !user) {
      const name = info instanceof Error ? info.name : '';
      if (name === 'TokenExpiredError') throw AuthErrors.tokenExpired();
      throw AuthErrors.unauthorized();
    }
    req.auth = user as unknown as AuthContext;
    return user;
  }
}
