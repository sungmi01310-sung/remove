import { Module } from '@nestjs/common';
import { AiJobsModule } from '../ai-jobs/ai-jobs.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { AiIntegrationModule } from '../integrations/ai/ai-integration.module.js';
import { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import { KnowledgeAdminService } from './knowledge-admin.service.js';
import { KnowledgeAiClient } from './knowledge-ai.client.js';
import { KnowledgeCorpusService } from './knowledge-corpus.service.js';
import { KnowledgeDocumentsService } from './knowledge-documents.service.js';
import { KnowledgeJobHandler } from './knowledge-job.handler.js';
import { KnowledgeQuestionsService } from './knowledge-questions.service.js';
import { KnowledgeRetrievalService } from './knowledge-retrieval.service.js';
import { KnowledgeSearchRepository } from './knowledge-search.repository.js';
import { KnowledgeSearchService } from './knowledge-search.service.js';
import { KnowledgeAdminController, KnowledgeController } from './knowledge.controller.js';

/** 검색 핵심(API와 Worker 공용). HTTP 컨트롤러·요청 제한에 의존하지 않는다. */
@Module({
  imports: [AiIntegrationModule],
  providers: [KnowledgeAccessPolicy, KnowledgeCorpusService, KnowledgeSearchRepository, KnowledgeAiClient, KnowledgeRetrievalService, KnowledgeJobHandler],
  exports: [KnowledgeAccessPolicy, KnowledgeCorpusService, KnowledgeSearchRepository, KnowledgeAiClient, KnowledgeRetrievalService, KnowledgeJobHandler],
})
export class KnowledgeCoreModule {}

@Module({
  imports: [KnowledgeCoreModule, AuthorizationModule, AiJobsModule],
  controllers: [KnowledgeController, KnowledgeAdminController],
  providers: [KnowledgeDocumentsService, KnowledgeSearchService, KnowledgeQuestionsService, KnowledgeAdminService],
})
export class KnowledgeModule {}
