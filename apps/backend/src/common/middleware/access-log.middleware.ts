import type { LoggerService } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/**
 * HTTP 접근 로그. 쿼리스트링·헤더·Body는 기록하지 않는다(민감정보 노출 방지).
 */
export function createAccessLogMiddleware(logger: LoggerService) {
  return (req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      const entry = {
        message: 'http_request',
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        statusCode: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10,
      };
      if (res.statusCode >= 500) logger.error(entry, 'HTTP');
      else if (res.statusCode >= 400) logger.warn(entry, 'HTTP');
      else logger.log(entry, 'HTTP');
    });
    next();
  };
}
