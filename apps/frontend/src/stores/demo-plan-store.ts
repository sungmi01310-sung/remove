import { create } from "zustand";
import type { RehabPlanRecord } from "@/types/domain";

/**
 * 시연 모드에서 등록·수정한 재활 계획(메모리에만 존재, 새로고침 시 사라짐).
 * 실제 저장(POST/PATCH /rehab-plans)은 STEP 06에서 연결한다.
 */
interface DemoPlanState {
  created: RehabPlanRecord[];
  upsert: (plan: RehabPlanRecord) => void;
}

export const useDemoPlanStore = create<DemoPlanState>((set) => ({
  created: [],
  upsert: (plan) => set((s) => ({ created: [plan, ...s.created.filter((p) => p.id !== plan.id)] })),
}));
