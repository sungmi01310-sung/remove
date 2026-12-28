import type { AIJobStatus, AIJobType } from './enums.js';
import type { IsoDateTime, Uuid } from './common.js';

/** GET /api/v1/ai-jobs/:id — 결과 본문·환자 정보는 포함하지 않는다(대상 ID만) */
export interface AIJobView {
  id: Uuid;
  jobType: AIJobType;
  status: AIJobStatus;
  progress: number;
  target:
    | { type: 'Assessment'; id: Uuid }
    | { type: 'MotionSession'; id: Uuid }
    | { type: 'Consultation'; id: Uuid }
    | { type: 'KnowledgeDocument'; id: Uuid }
    | { type: 'AIReport'; id: Uuid };
  createdAt: IsoDateTime;
  startedAt: IsoDateTime | null;
  finishedAt: IsoDateTime | null;
  error: { code: string; retryable: boolean } | null;
}

/** 허용되는 상태 전이 (DB 트리거 ai_jobs_transition_guard 와 동일) */
export const AI_JOB_TRANSITIONS: Record<AIJobStatus, readonly AIJobStatus[]> = {
  QUEUED: ['RUNNING', 'CANCELLED'],
  RUNNING: ['SUCCEEDED', 'FAILED'],
  FAILED: ['QUEUED'],
  SUCCEEDED: [],
  CANCELLED: [],
};
