import { Injectable } from '@nestjs/common';
import type { AnalysisContext, AnalysisType, ConsentType } from '@remove/shared-types';
import type { AuthContext } from '../auth/interfaces/auth-context.interface.js';
import { PatientAccessPolicy } from '../authorization/patient-access.policy.js';
import { DomainErrors } from '../common/errors/domain-errors.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaService } from '../database/prisma.service.js';

/** 분석 유형별 필요한 동의 */
export const REQUIRED_CONSENTS: Record<AnalysisType, ConsentType[]> = {
  POSTURE: ['CAMERA', 'AI_PROCESSING'],
  RANGE_OF_MOTION: ['CAMERA', 'AI_PROCESSING'],
  EXERCISE_MOTION: ['CAMERA', 'AI_PROCESSING'],
  GAIT: ['CAMERA', 'AI_PROCESSING'],
};

/**
 * 향후 AI 분석(STEP 08+)의 서버 측 컨텍스트 생성기. API로 노출하지 않으며(현재 분석 실행 없음),
 * 인증·권한·동의 검증 이후에만 컨텍스트를 만든다. Frontend가 보낸 organizationId·patientId를 신뢰하지 않고
 * 서버 AuthContext와 DB 관계(세션→계획 버전→운동 버전)로 값을 결정한다.
 * 비밀번호·토큰·이메일 등 계정 정보는 컨텍스트에 넣지 않는다(Python AI Server 전달 범위).
 */
@Injectable()
export class AnalysisContextFactory {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PatientAccessPolicy,
    private readonly consents: ConsentPolicy,
  ) {}

  async create(ctx: AuthContext, input: { analysisType: AnalysisType; exerciseSessionId?: string; rehabPlanItemId?: string; patientId?: string }, requestId: string): Promise<AnalysisContext> {
    let patientId: string;
    let rehabPlanId: string | null = null;
    let rehabPlanVersionId: string | null = null;
    let exerciseVersionId: string | null = null;
    if (input.exerciseSessionId) {
      const s = await this.prisma.exerciseSession.findFirst({ where: { id: input.exerciseSessionId, organizationId: ctx.organizationId }, select: { patientId: true, rehabPlanId: true, rehabPlanVersionId: true } });
      if (!s) throw DomainErrors.sessionInvalid('SESSION_NOT_FOUND', 'exerciseSessionId');
      patientId = s.patientId;
      rehabPlanId = s.rehabPlanId;
      rehabPlanVersionId = s.rehabPlanVersionId;
      if (input.rehabPlanItemId) {
        const item = await this.prisma.rehabPlanItem.findFirst({ where: { id: input.rehabPlanItemId, rehabPlanId: s.rehabPlanId }, select: { exerciseTemplateId: true } });
        if (!item) throw DomainErrors.sessionInvalid('ITEM_NOT_IN_PLAN', 'rehabPlanItemId');
        exerciseVersionId = item.exerciseTemplateId;
      }
    } else {
      patientId = input.patientId ?? ctx.patientId ?? '';
    }
    const action = ctx.role === 'PATIENT' ? 'WRITE_OWN_RECORDS' : 'WRITE_CLINICAL';
    const allowed = ctx.role === 'PATIENT' ? patientId === ctx.patientId : await this.policy.can(ctx, patientId, 'WRITE_CLINICAL');
    if (!patientId || !allowed) {
      await this.policy.deny(ctx, patientId || 'unknown', `ANALYSIS_${action}`, requestId);
      throw DomainErrors.sessionInvalid('ACCESS_DENIED', 'patientId');
    }
    await this.consents.assertActive(ctx.organizationId, patientId, REQUIRED_CONSENTS[input.analysisType]);
    return {
      organizationId: ctx.organizationId,
      patientId,
      rehabPlanId,
      rehabPlanVersionId,
      exerciseSessionId: input.exerciseSessionId ?? null,
      exerciseVersionId,
      analysisType: input.analysisType,
      requestedByMembershipId: ctx.membershipId,
      requestId,
    };
  }
}
