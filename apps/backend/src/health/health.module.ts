import { Module } from '@nestjs/common';
import { AiIntegrationModule } from '../integrations/ai/ai-integration.module.js';
import { DependencyChecks } from './dependency-checks.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

@Module({
  imports: [AiIntegrationModule],
  controllers: [HealthController],
  providers: [HealthService, DependencyChecks],
})
export class HealthModule {}
