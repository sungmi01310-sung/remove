import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { JsonLogger } from './common/logging/json-logger.js';
import { AppConfigService } from './config/app-config.service.js';
import { WorkerModule } from './worker/worker.module.js';
import { WorkerRuntime } from './worker/worker-runtime.js';

/**
 * RE:MOVE AI Worker 프로세스 (STEP 07).
 * API 프로세스와 분리되어 Outbox 발행 → BullMQ 소비 → FastAPI 호출 → PostgreSQL 결과 저장을 담당한다.
 * HTTP API를 열지 않으며, METRICS_PORT가 설정되면 내부 지표 리스너만 연다.
 */
async function bootstrap() {
  const logger = new JsonLogger('remove-worker', (process.env.LOG_LEVEL as 'info' | undefined) ?? 'info');
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger, bufferLogs: true });
  app.useLogger(logger);
  logger.setMinLevel(app.get(AppConfigService).logLevel);
  app.enableShutdownHooks();
  await app.get(WorkerRuntime).start();
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${JSON.stringify({ timestamp: new Date().toISOString(), service: 'remove-worker', level: 'error', message: 'bootstrap_failed', error: message })}\n`);
  process.exit(1);
});
