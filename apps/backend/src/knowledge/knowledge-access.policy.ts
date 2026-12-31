import { Injectable } from '@nestjs/common';
import type { KnowledgeAccessView } from '@remove/shared-types';
import { AuthErrors } from '../common/errors/auth-errors.js';
import { AiJobErrors } from '../ai-jobs/ai-job-errors.js';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { AppConfigService } from '../config/app-config.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { KnowledgeVisibility, Prisma } from '../generated/prisma/client.js';
import { KnowledgeErrors } from './knowledge-errors.js';

export interface KnowledgeGrants {
  canManage: boolean;
  canPublish: boolean;
  canPublishGlobal: boolean;
}
type Db = Prisma.TransactionClient | PrismaService;
const NONE: KnowledgeGrants = { canManage: false, canPublish: false, canPublishGlobal: false };

/**
 * 지식 문서 권한. 검색·질문은 치료사만, 등록과 공개는 따로 부여된 권한이 필요하다(등록했다고 공개할 수 있는 것은 아니다).
 * 기관 범위는 항상 인증 컨텍스트에서 정하며 요청 값으로 받지 않는다.
 */
@Injectable()
export class KnowledgeAccessPolicy {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  assertEnabled(): void {
    if (!this.config.knowledgeEnabled) throw AiJobErrors.featureDisabled();
  }

  async grantsOf(membershipId: string, organizationId: string, db: Db = this.prisma): Promise<KnowledgeGrants> {
    const m = await db.membership.findFirst({
      where: { id: membershipId, organizationId, role: 'THERAPIST', status: 'ACTIVE', user: { status: 'ACTIVE', deletedAt: null } },
      select: { knowledgePermission: { select: { canManage: true, canPublish: true, canPublishGlobal: true } } },
    });
    return m?.knowledgePermission ?? NONE;
  }

  async view(ctx: AuthContext): Promise<KnowledgeAccessView> {
    const g = this.config.knowledgeEnabled ? await this.grantsOf(ctx.membershipId, ctx.organizationId) : NONE;
    return { enabled: this.config.knowledgeEnabled, ...g, debugEnabled: this.config.knowledgeDebugEnabled };
  }

  async requireManage(ctx: AuthContext, db?: Db): Promise<KnowledgeGrants> {
    this.assertEnabled();
    if (ctx.role !== 'THERAPIST') throw AuthErrors.roleForbidden();
    const g = await this.grantsOf(ctx.membershipId, ctx.organizationId, db);
    if (!g.canManage) throw KnowledgeErrors.permissionRequired();
    return g;
  }

  /** 관리자 또는 공개 담당자(검토용 본문 미리보기·이력) */
  async requireReview(ctx: AuthContext): Promise<KnowledgeGrants> {
    this.assertEnabled();
    const g = await this.grantsOf(ctx.membershipId, ctx.organizationId);
    if (!g.canManage && !g.canPublish && !g.canPublishGlobal) throw KnowledgeErrors.permissionRequired();
    return g;
  }

  async requirePublish(ctx: AuthContext, visibility: KnowledgeVisibility, db?: Db): Promise<void> {
    this.assertEnabled();
    const g = await this.grantsOf(ctx.membershipId, ctx.organizationId, db);
    if (!(visibility === 'GLOBAL' ? g.canPublishGlobal : g.canPublish)) throw KnowledgeErrors.permissionRequired();
  }
}
