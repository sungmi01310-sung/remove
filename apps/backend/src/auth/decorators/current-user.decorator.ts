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

/** 현재 활성 Membership */
export const CurrentMembership = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const a = ctxOf(context);
  return { id: a.membershipId, organizationId: a.organizationId, role: a.role, patientId: a.patientId, therapistId: a.therapistId };
});

/** 현재 기관 ID (서버 검증 값) */
export const CurrentOrganization = createParamDecorator((_: unknown, context: ExecutionContext): string => ctxOf(context).organizationId);
