import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { SessionService } from '../auth/services/session.service.js';
import { LiveBus } from '../live-analysis/live-bus.js';
import { AppException } from '../common/errors/app-exception.js';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { PrismaService } from '../database/prisma.service.js';

/**
 * 기관 관리(ADMIN). 모든 조회·변경은 서버 검증 컨텍스트의 organizationId로 범위를 제한한다(경로 파라미터 사용 안 함).
 * 반환 정보는 계정 메타데이터뿐이며 측정값·상담·치료 기록 등 임상 데이터는 포함하지 않는다.
 */
@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
    @Optional() private readonly liveBus?: LiveBus,
  ) {}

  async overview(ctx: AuthContext) {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { id: true, name: true, slug: true, isActive: true, isDemo: true, createdAt: true } });
    const grouped = await this.prisma.membership.groupBy({ by: ['role', 'status'], where: { organizationId: ctx.organizationId }, _count: { _all: true } });
    const activeSessions = await this.prisma.authSession.count({ where: { revokedAt: null, expiresAt: { gt: new Date() }, membership: { organizationId: ctx.organizationId } } });
    return {
      ...org,
      createdAt: org.createdAt.toISOString(),
      memberCounts: grouped.map((g) => ({ role: g.role, status: g.status, count: g._count._all })),
      activeSessions,
    };
  }

  async members(ctx: AuthContext) {
    const rows = await this.prisma.membership.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, role: true, status: true, joinedAt: true, user: { select: { id: true, email: true, displayName: true, status: true, lastLoginAt: true } } },
    });
    return rows.map((m) => ({
      membershipId: m.id,
      role: m.role,
      membershipStatus: m.status,
      joinedAt: m.joinedAt?.toISOString() ?? null,
      userId: m.user.id,
      email: m.user.email,
      name: m.user.displayName,
      userStatus: m.user.status,
      lastLoginAt: m.user.lastLoginAt?.toISOString() ?? null,
    }));
  }

  /** Membership 활성/비활성. 본인 변경 불가, 다른 기관 Membership은 404. 비활성화 시 그 Membership 세션을 폐기한다. */
  async setMembershipStatus(ctx: AuthContext, membershipId: string, status: 'ACTIVE' | 'INACTIVE', requestId?: string) {
    const target = await this.prisma.membership.findFirst({ where: { id: membershipId, organizationId: ctx.organizationId }, select: { id: true, userId: true, status: true, role: true } });
    if (!target) throw AuthErrors.notFound();
    if (target.id === ctx.membershipId) throw new AppException('AUTH_FORBIDDEN', '자신의 기관 권한은 변경할 수 없습니다.', HttpStatus.FORBIDDEN);
    if (target.status === status) return { membershipId, status, revokedSessions: 0 };
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.membership.update({ where: { id: target.id }, data: { status } });
      let revoked = 0;
      if (status === 'INACTIVE') {
        const sessions = await tx.authSession.findMany({ where: { membershipId: target.id, revokedAt: null }, select: { id: true } });
        for (const s of sessions) if (await this.sessions.revokeSession(s.id, 'MEMBERSHIP_CHANGED', tx)) revoked += 1;
      }
      await this.audit.write(tx, {
        action: 'MEMBERSHIP_CHANGED',
        actorUserId: ctx.userId,
        organizationId: ctx.organizationId,
        resourceType: 'Membership',
        resourceId: target.id,
        requestId,
        metadata: { from: target.status, to: status, role: target.role, revokedSessions: revoked },
      });
      return { membershipId, status, revokedSessions: revoked };
    });
    this.liveBus?.publish({ kind: 'MEMBERSHIP_CHANGED', membershipId: target.id });
    return result;
  }

  /** 기관 감사 로그(최근 100건). 메타데이터는 기록 시점에 민감 정보가 제거되어 있다. */
  async auditLogs(ctx: AuthContext) {
    const rows = await this.prisma.auditLog.findMany({
      where: { organizationId: ctx.organizationId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, action: true, result: true, resourceType: true, resourceId: true, requestId: true, createdAt: true, actor: { select: { displayName: true } } },
    });
    return rows.map((r) => ({ ...r, actorName: r.actor?.displayName ?? null, actor: undefined, createdAt: r.createdAt.toISOString() }));
  }
}
