import { Module } from '@nestjs/common';
import { AiJobsModule } from '../ai-jobs/ai-jobs.module.js';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { ConsentPolicy } from '../consents/consent.policy.js';
import { ReportJobHandler } from './report-job.handler.js';
import { ReportRenderer } from './report-renderer.service.js';
import { ReportSourcesService } from './report-sources.service.js';
import { ReportsAdminService } from './reports-admin.service.js';
import { MyReportsController, ReportsAdminController, ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/** Worker가 쓰는 부분. HTTP·세션에 의존하지 않는다. 브라우저는 첫 작업 때 연다(API 프로세스에서는 열리지 않는다). */
@Module({ providers: [ConsentPolicy, ReportRenderer, ReportJobHandler], exports: [ReportRenderer, ReportJobHandler] })
export class ReportCoreModule {}

/** STEP 19 임상 리포트: 만들기·검토·공개·내려받기와 관리자 운영 수치 */
@Module({
  imports: [AnalyticsModule, AuthModule, AuthorizationModule, AiJobsModule],
  controllers: [ReportsController, MyReportsController, ReportsAdminController],
  providers: [ConsentPolicy, ReportSourcesService, ReportsService, ReportsAdminService],
})
export class ReportsModule {}
