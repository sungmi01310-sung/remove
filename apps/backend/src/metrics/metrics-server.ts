import { createServer, type Server } from 'node:http';
import type { MetricsService } from './metrics.service.js';

/**
 * 별도 포트의 Prometheus 지표 리스너(GET /metrics만 응답). 공개 API 포트(4000)와 분리하고,
 * 기본 바인드 주소는 127.0.0.1이다. 컨테이너에서는 내부 네트워크에서만 접근하도록 포트를 publish하지 않는다.
 */
export function startMetricsServer(metrics: MetricsService, host: string, port: number, beforeCollect?: () => Promise<void>): Server {
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    void (async () => {
      try {
        await beforeCollect?.();
        const body = await metrics.registry.metrics();
        res.writeHead(200, { 'Content-Type': metrics.registry.contentType, 'Cache-Control': 'no-store' }).end(body);
      } catch {
        res.writeHead(500).end();
      }
    })();
  });
  server.listen(port, host);
  return server;
}
