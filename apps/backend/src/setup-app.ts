import type { INestApplication, LoggerService } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { REQUEST_ID_HEADER } from '@remove/shared-types';
import { createAccessLogMiddleware } from './common/middleware/access-log.middleware.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { createValidationPipe } from './common/validation.js';
import { AppConfigService } from './config/app-config.service.js';

export const API_PREFIX = 'api/v1';

/** main.ts 와 e2e 테스트가 동일한 앱 구성을 사용하도록 분리한다. */
export function setupApp(app: INestApplication, logger: LoggerService) {
  const config = app.get(AppConfigService);

  app.use(requestIdMiddleware);
  app.use(createAccessLogMiddleware(logger));
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(createValidationPipe());

  app.enableCors({
    origin: config.corsOrigins, // 명시된 Origin만 허용(와일드카드 금지)
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', REQUEST_ID_HEADER],
    exposedHeaders: [REQUEST_ID_HEADER],
    maxAge: 600,
  });

  if (config.swaggerEnabled) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('RE:MOVE API')
        .setDescription('RE:MOVE NestJS API (STEP 02: health endpoints)')
        .setVersion(config.version)
        .build(),
    );
    SwaggerModule.setup('api/docs', app, document);
  }

  app.enableShutdownHooks();
  return config;
}
