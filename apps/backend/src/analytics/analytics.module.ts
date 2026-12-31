import { Module } from '@nestjs/common';
import { AnalyticsAdminService } from './analytics-admin.service.js';
import { AnalyticsAdminController, AnalyticsController } from './analytics.controller.js';
import { AnalyticsRepository } from './analytics.repository.js';
import { AnalyticsService } from './analytics.service.js';

/** STEP 18 기록 통계. AnalyticsService는 STEP 19 리포트가 그대로 쓴다. */
@Module({ controllers: [AnalyticsController, AnalyticsAdminController], providers: [AnalyticsService, AnalyticsAdminService, AnalyticsRepository], exports: [AnalyticsService] })
export class AnalyticsModule {}
