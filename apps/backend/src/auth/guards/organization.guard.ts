import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../../audit/audit.service.js';
import { AuthErrors } from '../../common/errors/auth-errors.js';

/**
 * :organizationId 경로 파라미터가 서버가 검증한 현재 Membership의 기관과 같은지 확인한다.
 * 파라미터는 "어느 기관을 요청하는가"일 뿐 권한 근거가 아니며, 서비스 계층의 조회는 항상 req.auth.organizationId를 사용한다.
 */
@Injectable()
export class OrganizationGuard implements CanActivate {
  constructor(private readonly audit: AuditService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.auth;
    if (!auth) throw AuthErrors.unauthorized();
    const requested = (req.params as Record<string, string | undefined>).organizationId;
    if (!requested) return true;
    if (requested !== auth.organizationId) {
      await this.audit.record({
        action: 'ACCESS_DENIED',
        result: 'FAILURE',
        actorUserId: auth.userId,
        organizationId: auth.organizationId,
        resourceType: 'Organization',
        resourceId: requested.slice(0, 64),
        requestId: req.requestId,
        metadata: { reason: 'ORGANIZATION' },
      });
      throw AuthErrors.organizationForbidden();
    }
    return true;
  }
}
