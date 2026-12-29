import { Injectable } from '@nestjs/common';
import type { IsoWeekday, RehabPlanSnapshot } from '@remove/shared-types';
import { fromDbDate } from '../common/time/dates.js';
import type { Prisma } from '../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/**
 * 재활 계획 버전 스냅샷.
 * 활성화 시 v1, ACTIVE/PAUSED 중 변경마다 v+1을 append-only 테이블(rehab_plan_versions)에 남긴다.
 * 일정·세션은 당시 버전 ID를 참조하므로, 계획이 바뀌어도 과거 일정의 수행 대상·목표를 재현할 수 있다.
 * 스냅샷에는 운동 구성·목표값만 넣고 임상 원문(평가·메모)은 넣지 않는다.
 */
@Injectable()
export class RehabPlanVersionService {
  async buildSnapshot(tx: Tx, planId: string): Promise<RehabPlanSnapshot> {
    const plan = await tx.rehabPlan.findUniqueOrThrow({
      where: { id: planId },
      select: {
        title: true,
        startDate: true,
        endDate: true,
        items: {
          where: { removedAt: null },
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            sortOrder: true,
            exerciseTemplateId: true,
            targetType: true,
            targetSets: true,
            targetRepetitions: true,
            targetDurationSeconds: true,
            restDurationSeconds: true,
            scheduleDays: true,
            therapistInstruction: true,
            exerciseTemplate: { select: { name: true } },
          },
        },
      },
    });
    return {
      title: plan.title,
      startDate: plan.startDate ? fromDbDate(plan.startDate) : null,
      endDate: plan.endDate ? fromDbDate(plan.endDate) : null,
      exercises: plan.items.map((i) => ({
        itemId: i.id,
        orderIndex: i.sortOrder,
        exerciseVersionId: i.exerciseTemplateId,
        title: i.exerciseTemplate.name,
        targetType: i.targetType,
        targetSets: i.targetSets,
        targetRepetitions: i.targetRepetitions,
        targetDurationSeconds: i.targetDurationSeconds,
        restDurationSeconds: i.restDurationSeconds,
        scheduleDays: i.scheduleDays as IsoWeekday[],
        therapistInstruction: i.therapistInstruction,
      })),
    };
  }

  async createVersion(tx: Tx, input: { organizationId: string; planId: string; version: number; changeReason: string | null; membershipId: string }) {
    const snapshot = await this.buildSnapshot(tx, input.planId);
    const row = await tx.rehabPlanVersion.create({
      data: {
        organizationId: input.organizationId,
        rehabPlanId: input.planId,
        version: input.version,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        changeReason: input.changeReason,
        createdByMembershipId: input.membershipId,
      },
      select: { id: true, version: true },
    });
    return { ...row, snapshot };
  }

  async latest(tx: Tx, planId: string, version: number) {
    return tx.rehabPlanVersion.findUnique({ where: { rehabPlanId_version: { rehabPlanId: planId, version } }, select: { id: true, version: true, snapshot: true } });
  }
}
