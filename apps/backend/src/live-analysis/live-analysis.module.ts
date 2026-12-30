import { Logger, Module } from '@nestjs/common';
import { AiJobsModule } from '../ai-jobs/ai-jobs.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { AppConfigService } from '../config/app-config.service.js';
import { ConsentsModule } from '../consents/consents.module.js';
import { LiveAnalysisController } from './live-analysis.controller.js';
import { LiveAnalysisGateway } from './live-analysis.gateway.js';
import { LiveSessionsService } from './live-sessions.service.js';
import { MemoryLiveStore, RedisLiveStore, type LiveStore } from './live-store.js';
import { LIVE_STORE } from './live-tokens.js';

@Module({
  imports: [AuthModule, AuthorizationModule, ConsentsModule, AiJobsModule],
  controllers: [LiveAnalysisController],
  providers: [
    {
      provide: LIVE_STORE,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): LiveStore => {
        if (config.liveStore === 'redis') return new RedisLiveStore(config.redisUrl);
        new Logger('LiveAnalysis').warn({ message: 'live_memory_store', note: '단일 인스턴스 전용 — 개발·테스트에서만 사용' });
        return new MemoryLiveStore();
      },
    },
    LiveSessionsService,
    LiveAnalysisGateway,
  ],
  exports: [LiveSessionsService],
})
export class LiveAnalysisModule {}
