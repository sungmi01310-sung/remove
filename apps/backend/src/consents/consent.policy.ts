import { Injectable } from '@nestjs/common';
import type { ConsentType } from '@remove/shared-types';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * 기능별 동의 확인(단일 출처). 영상·음성·AI 처리 기능은 수집·처리 전에 이 정책을 거친다.
 * 철회(REVOKED) 이후에는 해당 목적의 신규 수집을 차단한다. 기존 데이터의 보존·삭제는 docs/16·32에 정의(자동 삭제 아님).
 * 현재 동의 문구는 프로토타입용이며 실제 의료기관의 법적 개인정보 처리 요건 충족을 의미하지 않는다.
 */
@Injectable()
export class ConsentPolicy {
  constructor(private readonly prisma: PrismaService) {}

  async hasActive(organizationId: string, patientId: string, type: ConsentType, tx?: Prisma.TransactionClient): Promise<boolean> {
    const db = tx ?? this.prisma;
    const row = await db.consent.findFirst({ where: { organizationId, patientId, consentType: type, status: 'GRANTED' }, select: { id: true } });
    return Boolean(row);
  }

  async allActive(organizationId: string, patientId: string, types: readonly ConsentType[], tx?: Prisma.TransactionClient): Promise<boolean> {
    for (const t of types) if (!(await this.hasActive(organizationId, patientId, t, tx))) return false;
    return true;
  }

  async assertActive(organizationId: string, patientId: string, types: ConsentType[], tx?: Prisma.TransactionClient): Promise<void> {
    for (const t of types) {
      if (!(await this.hasActive(organizationId, patientId, t, tx))) throw DomainErrors.consentRequired(t);
    }
  }
}
