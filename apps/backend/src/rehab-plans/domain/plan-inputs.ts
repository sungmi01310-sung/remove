import type { IsoWeekday } from '@remove/shared-types';
import { DomainErrors } from '../../common/errors/domain-errors.js';

const ALL_DAYS: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];

/** 정규화된 계획(템플릿) 항목 입력 */
export interface ItemInput {
  itemId?: string;
  exerciseVersionId: string;
  targetType: 'REPETITION' | 'DURATION' | 'MANUAL';
  targetSets: number | null;
  targetRepetitions: number | null;
  targetDurationSeconds: number | null;
  restDurationSeconds: number | null;
  scheduleDays: number[];
  therapistInstruction: string | null;
}

export interface PlanExerciseInputLike {
  itemId?: string;
  exerciseVersionId: string;
  orderIndex?: number;
  targetType?: ItemInput['targetType'];
  targetSets?: number | null;
  targetRepetitions?: number | null;
  targetDurationSeconds?: number | null;
  restDurationSeconds?: number | null;
  scheduleDays?: number[];
  therapistInstruction?: string | null;
}

/**
 * 항목 입력 정규화(계획·템플릿 공통): orderIndex로 정렬 후 0..n-1로 재번호, 목표 유형 추론·일관성 검증,
 * 수행 요일 기본값(매일). 수치는 치료사 입력값이며 범위 검증은 DTO·DB CHECK가 담당한다.
 */
export function normalizePlanExerciseInputs(list: Array<PlanExerciseInputLike>): ItemInput[] {
  const sorted = list.map((x, idx) => ({ x, key: 'orderIndex' in x && typeof x.orderIndex === 'number' ? x.orderIndex : idx, idx })).sort((a, b) => a.key - b.key || a.idx - b.idx);
  const ids = new Set<string>();
  return sorted.map(({ x }, n) => {
    if (x.itemId) {
      if (ids.has(x.itemId)) throw DomainErrors.validation(`exercises.${n}.itemId`, 'duplicate');
      ids.add(x.itemId);
    }
    const reps = x.targetRepetitions ?? null;
    const duration = x.targetDurationSeconds ?? null;
    const targetType = x.targetType ?? (reps ? 'REPETITION' : duration ? 'DURATION' : 'MANUAL');
    if (targetType === 'REPETITION' && !reps) throw DomainErrors.validation(`exercises.${n}.targetRepetitions`, 'requiredForRepetition', '횟수 기반 운동은 목표 횟수가 필요합니다.');
    if (targetType === 'DURATION' && !duration) throw DomainErrors.validation(`exercises.${n}.targetDurationSeconds`, 'requiredForDuration', '시간 기반 운동은 목표 시간이 필요합니다.');
    const days = x.scheduleDays && x.scheduleDays.length ? [...new Set(x.scheduleDays)].sort((a, b) => a - b) : ALL_DAYS;
    return {
      itemId: x.itemId,
      exerciseVersionId: x.exerciseVersionId,
      targetType,
      targetSets: x.targetSets ?? null,
      targetRepetitions: reps,
      targetDurationSeconds: duration,
      restDurationSeconds: x.restDurationSeconds ?? null,
      scheduleDays: days,
      therapistInstruction: x.therapistInstruction ?? null,
    };
  });
}
