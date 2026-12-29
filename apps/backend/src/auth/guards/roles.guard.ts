import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { UserRole } from '@remove/shared-types';
import { AuditService } from '../../audit/audit.service.js';
import { AuthErrors } from '../../common/errors/auth-errors.js';
import { ROLES_KEY } from '../decorators/roles.decorator.js';

/** @Roles() 선언과 서버 검증 Membership 역할 비교. 미인증 401, 역할 불일치 403(+ACCESS_DENIED 감사 로그). */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (!roles || roles.length === 0) return true;
    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.auth;
    if (!auth) throw AuthErrors.unauthorized();
    if (!roles.includes(auth.role)) {
      await this.audit.record({
        action: 'ACCESS_DENIED',
        result: 'FAILURE',
        actorUserId: auth.userId,
        organizationId: auth.organizationId,
        resourceType: 'Route',
        resourceId: `${req.method} ${req.route?.path ?? ''}`.slice(0, 64),
        requestId: req.requestId,
        metadata: { reason: 'ROLE', role: auth.role },
      });
      throw AuthErrors.roleForbidden();
    }
    return true;
  }
}
