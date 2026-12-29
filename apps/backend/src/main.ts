import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { JsonLogger } from './common/logging/json-logger.js';
import { startMetricsServer } from './metrics/metrics-server.js';
import { MetricsService } from './metrics/metrics.service.js';
import { setupApp } from './setup-app.js';

async function bootstrap() {
  const logger = new JsonLogger('remove-backend', (process.env.LOG_LEVEL as 'info' | undefined) ?? 'info');
  const app = await NestFactory.create(AppModule, { logger, bufferLogs: true });
  app.useLogger(logger);

  const config = setupApp(app, logger);
  logger.setMinLevel(config.logLevel);

  await app.listen(config.port, '0.0.0.0');
  if (config.metricsPort) {
    const metrics = app.get(MetricsService);
    metrics.enableDefaultMetrics('remove_backend_');
    startMetricsServer(metrics, config.metricsHost, config.metricsPort);
  }
  logger.log(
    { message: 'backend_started', port: config.port, env: config.nodeEnv, swagger: config.swaggerEnabled },
    'Bootstrap',
  );
}

bootstrap().catch((error: unknown) => {
  // 설정 오류 등 기동 실패: 원인 메시지만 출력하고 종료한다(환경변수 값은 출력하지 않음).
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${JSON.stringify({ timestamp: new Date().toISOString(), service: 'remove-backend', level: 'error', message: 'bootstrap_failed', error: message })}\n`);
  process.exit(1);
});
