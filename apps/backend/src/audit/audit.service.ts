import { Injectable, Logger } from '@nestjs/common';
import type { AuditAction, AuditResult } from '@remove/shared-types';
import { redact } from '../common/logging/redact.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export interface AuditEvent {
  action: AuditAction;
  result?: AuditResult;
  actorUserId?: string | null;
  /** 행위 당시 Membership(STEP 06) */
  actorMembershipId?: string | null;
  organizationId?: string | null;
  resourceType: string;
  resourceId?: string | null;
  requestId?: string | null;
  /** 민감 값 금지: 비밀번호·토큰·Cookie·이메일 원문·환자 임상 정보 */
  metadata?: Record<string, string | number | boolean | null>;
}

type Tx = Prisma.TransactionClient;

/** 인증 컨텍스트에서 감사 로그 공통 필드(행위자·기관·요청 ID)를 만든다. */
export function auditActor(ctx: { userId: string; membershipId: string; organizationId: string }, requestId?: string | null) {
  return { actorUserId: ctx.userId, actorMembershipId: ctx.membershipId, organizationId: ctx.organizationId, requestId: requestId ?? null };
}

/**
 * 감사 로그 기록.
 * - write(): 상태 변경과 같은 트랜잭션에 넣는다(기록 실패 시 상태 변경도 롤백 → 기록 없는 변경이 없다).
 * - record(): 실패·거부 같은 관찰 이벤트용 best-effort 기록. 실패해도 요청 흐름은 유지하고 서버 로그에 남긴다.
 * metadata는 redact()를 거쳐 민감 키 이름이 있으면 [REDACTED]로 치환된다(이중 안전장치).
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(private readonly prisma: PrismaService) {}

  private toData(e: AuditEvent): Prisma.AuditLogUncheckedCreateInput {
    return {
      action: e.action,
      result: e.result ?? 'SUCCESS',
      actorUserId: e.actorUserId ?? null,
      actorMembershipId: e.actorMembershipId ?? null,
      organizationId: e.organizationId ?? null,
      resourceType: e.resourceType,
      resourceId: e.resourceId ?? null,
      requestId: e.requestId?.slice(0, 128) ?? null,
      metadata: e.metadata ? (redact(e.metadata) as Prisma.InputJsonValue) : undefined,
    };
  }

  async write(tx: Tx, e: AuditEvent): Promise<void> {
    await tx.auditLog.create({ data: this.toData(e) });
  }

  async record(e: AuditEvent): Promise<void> {
    try {
      await this.prisma.auditLog.create({ data: this.toData(e) });
    } catch (error) {
      this.logger.error({ message: 'audit_write_failed', action: e.action, resourceType: e.resourceType, error: error instanceof Error ? error.name : 'unknown' });
    }
  }
}
