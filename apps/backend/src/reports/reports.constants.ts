import type { ReportVersionStatus } from '@remove/shared-types';

/** 사용자에게 보여도 되는 문구만 */
export const REPORT_ERROR_MESSAGES: Record<string, string> = {
  REPORT_NOT_AVAILABLE: '리포트가 삭제되었거나 만들 수 없는 상태입니다.',
  REPORT_CONTENT_MISMATCH: '저장된 내용이 승인한 내용과 달라 PDF를 만들지 않았습니다.',
  REPORT_RENDERER_UNAVAILABLE: 'PDF를 만드는 브라우저를 실행하지 못했습니다.',
  REPORT_RENDER_TIMEOUT: 'PDF를 만드는 시간이 너무 오래 걸렸습니다.',
  REPORT_RENDER_FAILED: 'PDF를 만드는 중 오류가 발생했습니다.',
  REPORT_EXTERNAL_REQUEST_BLOCKED: '문서가 외부 주소를 불러오려 해 PDF를 만들지 않았습니다.',
  REPORT_TOO_LARGE: '문서가 너무 깁니다. 기간을 줄이거나 항목을 나눠 주세요.',
  REPORT_PDF_INVALID: '만든 PDF가 내용 확인을 통과하지 못했습니다.',
  REPORT_STORAGE_UNAVAILABLE: '파일 저장소를 사용할 수 없습니다.',
  REPORT_INTERRUPTED: 'PDF를 만드는 작업이 끝까지 실행되지 않았습니다.',
};
export const reportErrorMessage = (code: string): string => REPORT_ERROR_MESSAGES[code] ?? 'PDF를 만들지 못했습니다.';
export const RENDERING: ReportVersionStatus[] = ['QUEUED', 'GENERATING', 'VALIDATING'];
export const OPEN_STATUSES: ReportVersionStatus[] = ['DRAFT', 'WAITING_FOR_REVIEW', 'APPROVED', ...RENDERING];
