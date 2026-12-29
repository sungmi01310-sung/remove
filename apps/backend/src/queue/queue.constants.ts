/** BullMQ 작업 이름 */
export const ANALYSIS_JOB_NAME = 'analysis.execute';

/**
 * Queue 작업 데이터 — 식별자만 둔다(환자 이름·이메일·비밀번호·JWT·Refresh Token·음성/영상·평가 내용·저장소 비밀 금지).
 * 실제 입력은 Worker가 PostgreSQL에서 다시 읽고 권한·동의를 재검증한 뒤 구성한다.
 */
export interface AnalysisQueuePayload {
  aiJobId: string;
  organizationId: string;
  /** 서비스 간 추적용 Request ID(원 요청) */
  requestId: string | null;
  schemaVersion: '1.0';
}

export const OUTBOX_EVENT_AI_JOB_REQUESTED = 'AI_JOB_REQUESTED';
/** 임대 만료·Queue 유실 복구 시 다시 발행 */
export const OUTBOX_EVENT_AI_JOB_REQUEUED = 'AI_JOB_REQUEUED';
