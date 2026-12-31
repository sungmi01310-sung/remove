import { Module } from '@nestjs/common';
import { AiJobsModule } from '../ai-jobs/ai-jobs.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { AiIntegrationModule } from '../integrations/ai/ai-integration.module.js';
import { KnowledgeCoreModule } from '../knowledge/knowledge.module.js';
import { AgentAdminService } from './agent-admin.service.js';
import { AgentCoreModule } from './agent-core.module.js';
import { AgentGatewayController, AgentGatewayGuard } from './agent-gateway.controller.js';
import { AgentGatewayService } from './agent-gateway.service.js';
import { AgentRunsService } from './agent-runs.service.js';
import { AgentToolsService } from './agent-tools.service.js';
import { AgentTraceService } from './agent-trace.service.js';
import { AgentAdminController, AgentController } from './agent.controller.js';

/** STEP 17 AI Copilot: 치료사 API, 관리자 운영 정보, AI 서버 전용 조회 Gateway */
@Module({
  imports: [AgentCoreModule, KnowledgeCoreModule, AuthModule, AuthorizationModule, AiJobsModule, AiIntegrationModule],
  controllers: [AgentController, AgentAdminController, AgentGatewayController],
  providers: [AgentRunsService, AgentTraceService, AgentAdminService, AgentToolsService, AgentGatewayService, AgentGatewayGuard],
})
export class AgentModule {}
