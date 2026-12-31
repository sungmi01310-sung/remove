import { Module } from '@nestjs/common';
import { AiIntegrationModule } from '../integrations/ai/ai-integration.module.js';
import { AgentEvidenceService } from './agent-evidence.service.js';
import { AgentJobHandler } from './agent-job.handler.js';

/** Worker와 API가 함께 쓰는 부분. HTTP 컨트롤러·세션·감사 로그에 의존하지 않는다. */
@Module({
  imports: [AiIntegrationModule],
  providers: [AgentEvidenceService, AgentJobHandler],
  exports: [AgentEvidenceService, AgentJobHandler],
})
export class AgentCoreModule {}
