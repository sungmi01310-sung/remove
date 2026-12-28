import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger, type ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ApiFailure, ErrorCode } from '@remove/shared-types';
import { AppException } from '../errors/app-exception.js';

const STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_ERROR',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.METHOD_NOT_ALLOWED]: 'METHOD_NOT_ALLOWED',
  [HttpStatus.REQUEST_TIMEOUT]: 'REQUEST_TIMEOUT',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
  [HttpStatus.GATEWAY_TIMEOUT]: 'REQUEST_TIMEOUT',
};

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_ERROR: '요청 값이 올바르지 않습니다.',
  UNAUTHORIZED: '인증이 필요합니다.',
  FORBIDDEN: '이 작업을 수행할 권한이 없습니다.',
  NOT_FOUND: '요청한 리소스를 찾을 수 없습니다.',
  METHOD_NOT_ALLOWED: '허용되지 않은 요청 방식입니다.',
  PAYLOAD_TOO_LARGE: '요청 크기가 허용 범위를 초과했습니다.',
  TOO_MANY_REQUESTS: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
  INTERNAL_SERVER_ERROR: '서버 내부 오류가 발생했습니다.',
  SERVICE_UNAVAILABLE: '서비스를 일시적으로 사용할 수 없습니다.',
  AI_SERVER_UNAVAILABLE: 'AI 서버를 일시적으로 사용할 수 없습니다.',
  REQUEST_TIMEOUT: '요청 처리 시간이 초과되었습니다.',
};

/**
 * 전역 예외 필터: 모든 오류를 { success:false, error:{code,message,details?}, requestId } 형식으로 변환한다.
 * - 예상하지 못한 오류는 500 + 일반 메시지로 응답하고, 상세(스택)는 서버 로그에만 남긴다.
 * - Nest 기본 메시지(예: "Cannot GET /path")는 사용자에게 그대로 노출하지 않는다.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = req.requestId ?? 'unknown';

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = 'INTERNAL_SERVER_ERROR';
    let message = DEFAULT_MESSAGES.INTERNAL_SERVER_ERROR;
    let details: ApiFailure['error']['details'];

    if (exception instanceof AppException) {
      status = exception.getStatus();
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'VALIDATION_ERROR');
      message = DEFAULT_MESSAGES[code];
      // body-parser의 JSON 파싱 실패 등은 400으로 들어오며 메시지는 일반화한다.
    }

    if (status >= 500) {
      this.logger.error(
        {
          message: 'unhandled_exception',
          requestId,
          code,
          errorName: exception instanceof Error ? exception.name : typeof exception,
          errorMessage: exception instanceof Error ? exception.message : undefined,
        },
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    const body: ApiFailure = {
      success: false,
      error: { code, message, ...(details && details.length > 0 ? { details } : {}) },
      requestId,
    };
    res.status(status).json(body);
  }
}
