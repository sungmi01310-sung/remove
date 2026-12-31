import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/errors/app-exception.js';

const { CONFLICT, FORBIDDEN, SERVICE_UNAVAILABLE, UNPROCESSABLE_ENTITY } = HttpStatus;
export const ReportErrors = {
  noData: () => new AppException('REPORT_NO_DATA', '이 기간에 리포트에 넣을 확정된 기록이 없습니다. 기간이나 종류를 바꿔 주세요.', UNPROCESSABLE_ENTITY),
  invalidState: (status: string) => new AppException('REPORT_INVALID_STATE', '지금 상태에서는 처리할 수 없습니다. 화면을 새로고침해 주세요.', CONFLICT, [{ field: 'status', reason: status }]),
  reviewConflict: () => new AppException('REPORT_REVIEW_CONFLICT', '리포트 내용이 바뀌었습니다. 최신 내용을 확인한 뒤 다시 결정해 주세요.', CONFLICT),
  sourceChanged: (count: number) => new AppException('REPORT_SOURCE_CHANGED', '리포트를 만든 뒤 근거 기록이 바뀌었습니다. 새 버전을 만들어 주세요.', CONFLICT, [{ field: 'references', reason: `changed_${count}` }]),
  sourceWithdrawn: () => new AppException('REPORT_SOURCE_WITHDRAWN', '근거 기록이 제외되었거나 동의가 철회되어 볼 수 없는 리포트입니다.', FORBIDDEN),
  notReady: () => new AppException('REPORT_NOT_READY', '아직 PDF가 준비되지 않았습니다.', CONFLICT),
  fileUnavailable: () => new AppException('REPORT_FILE_UNAVAILABLE', '리포트 파일을 불러올 수 없습니다. 잠시 후 다시 시도해 주세요.', SERVICE_UNAVAILABLE),
};
