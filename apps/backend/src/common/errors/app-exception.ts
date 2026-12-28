import { HttpException, HttpStatus } from '@nestjs/common';
import type { ApiErrorBody, ErrorCode } from '@remove/shared-types';

/** 애플리케이션 표준 예외: 오류 코드 + 사용자용 메시지 + 제한된 상세 정보 */
export class AppException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    status: HttpStatus,
    readonly details?: ApiErrorBody['details'],
  ) {
    super({ code, message, details }, status);
  }
}
