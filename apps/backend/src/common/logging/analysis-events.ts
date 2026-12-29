import type { Logger } from '@nestjs/common';

/**
 * STEP 07 분석 파이프라인 구조화 로그 이벤트(서비스 공통 필드).
 * 같은 requestId·jobId로 API → Outbox → Queue → Worker → FastAPI → 결과 저장까지 추적한다.
 * 입력 좌표·파일 내용·Token·서명 URL·전체 Payload는 넣지 않는다.
 */
export type AnalysisEvent =
  | 'ANALYSIS_REQUESTED'
  | 'ANALYSIS_ENQUEUED'
  | 'ANALYSIS_STARTED'
  | 'ANALYSIS_COMPLETED'
  | 'ANALYSIS_FAILED'
  | 'ANALYSIS_RETRY_SCHEDULED'
  | 'ANALYSIS_CANCELLED'
  | 'ANALYSIS_DUPLICATE_SKIPPED'
  | 'ANALYSIS_LATE_RESULT_DISCARDED'
  | 'AI_SERVER_UNAVAILABLE'
  | 'STORAGE_UPLOAD_STARTED'
  | 'STORAGE_UPLOAD_VERIFIED'
  | 'STORAGE_UPLOAD_REJECTED';

export interface AnalysisEventFields {
  requestId?: string | null;
  jobId?: string;
  attemptId?: string | null;
  attempt?: number;
  analysisType?: string;
  status?: string;
  durationMs?: number;
  errorCode?: string | null;
  fileId?: string;
  outboxEventId?: string;
}

export function logAnalysisEvent(logger: Logger, level: 'log' | 'warn' | 'error', event: AnalysisEvent, fields: AnalysisEventFields): void {
  logger[level]({ message: event.toLowerCase(), event, ...fields });
}
