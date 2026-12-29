import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PrismaService } from '../database/prisma.service.js';

const profileSelect = { id: true, email: true, displayName: true, status: true, createdAt: true, lastLoginAt: true, passwordChangedAt: true } as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(u: { id: string; email: string; displayName: string; status: string; createdAt: Date; lastLoginAt: Date | null; passwordChangedAt: Date | null }) {
    return { id: u.id, email: u.email, name: u.displayName, status: u.status, createdAt: u.createdAt.toISOString(), lastLoginAt: u.lastLoginAt?.toISOString() ?? null, passwordChangedAt: u.passwordChangedAt?.toISOString() ?? null };
  }

  async getProfile(ctx: AuthContext) {
    return this.view(await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: profileSelect }));
  }

  /** 허용 필드(name)만 명시적으로 매핑한다 — 요청 객체를 update에 그대로 넘기지 않는다 */
  async updateProfile(ctx: AuthContext, input: { name: string }, requestId?: string) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id: ctx.userId }, data: { displayName: input.name }, select: profileSelect });
      await this.audit.write(tx, { action: 'PROFILE_UPDATED', actorUserId: ctx.userId, organizationId: ctx.organizationId, resourceType: 'User', resourceId: ctx.userId, requestId, metadata: { fields: 'name' } });
      return u;
    });
    return this.view(updated);
  }
}
