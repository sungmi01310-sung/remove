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
    | { type: 'KnowledgeQuestion'; id: Uuid }
    | { type: 'KnowledgeEmbeddingIndex'; id: Uuid }
    | { type: 'AIReport'; id: Uuid };
  createdAt: IsoDateTime;
  startedAt: IsoDateTime | null;
  finishedAt: IsoDateTime | null;
  error: { code: string; retryable: boolean } | null;
}

/** 허용되는 상태 전이 (DB 트리거 ai_jobs_transition_guard 와 동일 — STEP 07 확장) */
export const AI_JOB_TRANSITIONS: Record<AIJobStatus, readonly AIJobStatus[]> = {
  PENDING: ['QUEUED', 'CANCELLED', 'FAILED'],
  QUEUED: ['RUNNING', 'CANCELLED', 'FAILED'],
  RUNNING: ['SUCCEEDED', 'FAILED', 'RETRYING', 'CANCEL_REQUESTED'],
  RETRYING: ['RUNNING', 'CANCELLED', 'FAILED'],
  CANCEL_REQUESTED: ['CANCELLED'],
  FAILED: ['QUEUED'],
  SUCCEEDED: [],
  CANCELLED: [],
};

/** 종료 상태: 더 이상 변경되지 않으며 Frontend 폴링을 멈춘다 */
export const AI_JOB_TERMINAL_STATUSES: readonly AIJobStatus[] = ['SUCCEEDED', 'FAILED', 'CANCELLED'];
/** 진행 중 상태(취소 요청 가능) */
export const AI_JOB_ACTIVE_STATUSES: readonly AIJobStatus[] = ['PENDING', 'QUEUED', 'RUNNING', 'RETRYING', 'CANCEL_REQUESTED'];
