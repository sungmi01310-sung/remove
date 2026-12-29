import type { NextFunction, Request, Response } from 'express';
import type { MetricsService } from './metrics.service.js';

/**
 * HTTP 지표. route label은 Express 라우트 템플릿(예: /api/v1/analysis/jobs/:jobId)만 사용한다 —
 * 실제 URL(ID 포함)·쿼리스트링은 label에 넣지 않는다. 매칭되지 않은 요청은 'unmatched'.
 */
export function createHttpMetricsMiddleware(metrics: MetricsService) {
  return (req: Request, res: Response, next: NextFunction) => {
    const end = metrics.httpDuration.startTimer();
    res.on('finish', () => {
      const template = (req.route as { path?: unknown } | undefined)?.path;
      const route = typeof template === 'string' ? `${req.baseUrl}${template}` : 'unmatched';
      const method = req.method;
      metrics.httpRequests.inc({ method, route, status_class: `${Math.floor(res.statusCode / 100)}xx` });
      end({ method, route });
    });
    next();
  };
}
