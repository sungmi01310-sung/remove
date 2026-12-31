import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/app-config.module.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { PrismaModule } from '../database/prisma.module.js';
import { AiIntegrationModule } from '../integrations/ai/ai-integration.module.js';
import { MetricsModule } from '../metrics/metrics.module.js';
import { OutboxPublisher } from '../outbox/outbox.publisher.js';
import { KnowledgeCoreModule } from '../knowledge/knowledge.module.js';
import { AgentCoreModule } from '../agent/agent-core.module.js';
import { ReportCoreModule } from '../reports/reports.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { TimeModule } from '../common/time/time.module.js';
import { AnalysisProcessor } from './analysis.processor.js';
import { MaintenanceService } from './maintenance.service.js';
import { WorkerRuntime } from './worker-runtime.js';

/** Worker 프로세스 전용 모듈 — HTTP 컨트롤러를 포함하지 않는다(공개 포트 없음). */
@Module({
  imports: [AppConfigModule, PrismaModule, MetricsModule, StorageModule, TimeModule, AiIntegrationModule, KnowledgeCoreModule, AgentCoreModule, ReportCoreModule],
  providers: [ConsentPolicy, OutboxPublisher, AnalysisProcessor, MaintenanceService, WorkerRuntime],
  exports: [WorkerRuntime, OutboxPublisher, AnalysisProcessor, MaintenanceService],
})
export class WorkerModule {}
