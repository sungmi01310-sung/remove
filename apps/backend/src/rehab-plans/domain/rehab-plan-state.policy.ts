import type { RehabPlanAction } from '@remove/shared-types';
import { DomainErrors } from '../../common/errors/domain-errors.js';

export type PlanStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED' | 'SUPERSEDED';

/**
 * 재활 프로그램 상태 전이 규칙(단일 출처). DB 트리거(remove_rehab_plan_transition)가 같은 규칙을 한 번 더 강제한다.
 *   DRAFT  → ACTIVE(activate) | CANCELLED(cancel)
 *   ACTIVE → PAUSED(pause) | COMPLETED(complete) | CANCELLED(cancel)
 *   PAUSED → ACTIVE(resume) | COMPLETED(complete) | CANCELLED(cancel)
 *   COMPLETED · CANCELLED · SUPERSEDED: 종료 상태 — 다시 활성화하지 않고 새 계획을 만든다.
 */
const TRANSITIONS: Record<PlanStatus, Partial<Record<RehabPlanAction, PlanStatus>>> = {
  DRAFT: { activate: 'ACTIVE', cancel: 'CANCELLED' },
  ACTIVE: { pause: 'PAUSED', complete: 'COMPLETED', cancel: 'CANCELLED' },
  PAUSED: { resume: 'ACTIVE', complete: 'COMPLETED', cancel: 'CANCELLED' },
  COMPLETED: {},
  CANCELLED: {},
  SUPERSEDED: {},
};

export const TERMINAL_PLAN_STATUSES: ReadonlySet<PlanStatus> = new Set(['COMPLETED', 'CANCELLED', 'SUPERSEDED']);

/** 활성 중 변경 시 새 버전을 남기는 상태 */
export const VERSIONED_PLAN_STATUSES: ReadonlySet<PlanStatus> = new Set(['ACTIVE', 'PAUSED']);

export const RehabPlanStatePolicy = {
  next(from: PlanStatus, action: RehabPlanAction): PlanStatus {
    const to = TRANSITIONS[from]?.[action];
    if (!to) throw DomainErrors.planTransition(from, action);
    return to;
  },
  allowedActions(from: PlanStatus): RehabPlanAction[] {
    return Object.keys(TRANSITIONS[from] ?? {}) as RehabPlanAction[];
  },
  isEditable(status: PlanStatus): boolean {
    return !TERMINAL_PLAN_STATUSES.has(status);
  },
};
