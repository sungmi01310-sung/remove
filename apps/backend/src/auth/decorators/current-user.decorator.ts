import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AuthErrors } from '../../common/errors/auth-errors.js';
import type { AuthContext } from '../interfaces/auth-context.interface.js';

function ctxOf(context: ExecutionContext): AuthContext {
  const auth = context.switchToHttp().getRequest<Request>().auth;
  if (!auth) throw AuthErrors.unauthorized();
  return auth;
}

/** 검증된 전체 인증 컨텍스트 */
export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext): AuthContext => ctxOf(context));
