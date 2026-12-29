import { Module } from '@nestjs/common';
import { AiIntegrationModule } from '../integrations/ai/ai-integration.module.js';
import { AiCapabilitiesService } from './ai-capabilities.service.js';
import { AiJobsController, DevPipelineController } from './ai-jobs.controller.js';
import { AiJobsService } from './ai-jobs.service.js';

@Module({
  imports: [AiIntegrationModule],
  controllers: [AiJobsController, DevPipelineController],
  providers: [AiJobsService, AiCapabilitiesService],
  exports: [AiJobsService],
})
export class AiJobsModule {}
