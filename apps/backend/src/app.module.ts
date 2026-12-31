import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AuthorizationModule } from './authorization/authorization.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor.js';
import { AppConfigModule } from './config/app-config.module.js';
import { PrismaModule } from './database/prisma.module.js';
import { HealthModule } from './health/health.module.js';
import { AiIntegrationModule } from './integrations/ai/ai-integration.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { PatientsModule } from './patients/patients.module.js';
import { ExercisesModule } from './exercises/exercises.module.js';
import { RehabPlansModule } from './rehab-plans/rehab-plans.module.js';
import { AnalysisModule } from './analysis/analysis.module.js';
import { AssessmentsModule } from './assessments/assessments.module.js';
import { CareAssignmentsModule } from './care-assignments/care-assignments.module.js';
import { ConsentsModule } from './consents/consents.module.js';
import { ExerciseSchedulesModule } from './exercise-schedules/exercise-schedules.module.js';
import { ExerciseSessionsModule } from './exercise-sessions/exercise-sessions.module.js';
import { FeedbackModule } from './feedback/feedback.module.js';
import { PatientCheckInsModule } from './patient-check-ins/patient-check-ins.module.js';
import { ProgressModule } from './progress/progress.module.js';
import { RehabGoalsModule } from './rehab-goals/rehab-goals.module.js';
import { RehabPlanTemplatesModule } from './rehab-plan-templates/rehab-plan-templates.module.js';
import { TimeModule } from './common/time/time.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { UsersModule } from './users/users.module.js';
import { AiJobsModule } from './ai-jobs/ai-jobs.module.js';
import { FilesModule } from './files/files.module.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { StorageModule } from './storage/storage.module.js';
import { PoseSessionsModule } from './pose-sessions/pose-sessions.module.js';
import { PostureResultsModule } from './posture-results/posture-results.module.js';
import { ExerciseAnalysisModule } from './exercise-analysis/exercise-analysis.module.js';
import { ExerciseClassificationModule } from './exercise-classification/exercise-classification.module.js';
import { GaitAnalysisModule } from './gait-analysis/gait-analysis.module.js';
import { LiveAnalysisModule } from './live-analysis/live-analysis.module.js';
import { LiveBusModule } from './live-analysis/live-bus.js';
import { ConsultationsModule } from './consultations/consultations.module.js';
import { TherapyNotesModule } from './therapy-notes/therapy-notes.module.js';
import { AgentModule } from './agent/agent.module.js';
import { KnowledgeModule } from './knowledge/knowledge.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { ReportsModule } from './reports/reports.module.js';

@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    AuditModule,
    RateLimitModule,
    AuthModule,
    AuthorizationModule,
    UsersModule,
    OrganizationsModule,
    PatientsModule,
    TimeModule,
    ExercisesModule,
    RehabPlansModule,
    RehabPlanTemplatesModule,
    CareAssignmentsModule,
    AssessmentsModule,
    RehabGoalsModule,
    ExerciseSchedulesModule,
    ExerciseSessionsModule,
    PatientCheckInsModule,
    FeedbackModule,
    ProgressModule,
    ConsentsModule,
    AnalysisModule,
    HealthModule,
    AiIntegrationModule,
    // STEP 07 비동기 AI 파이프라인 (API 프로세스: 작업 생성·조회·취소, 파일). Queue 소비는 worker.main.ts
    MetricsModule,
    StorageModule,
    AiJobsModule,
    FilesModule,
    // STEP 08 실시간 Pose 좌표 기록
    PoseSessionsModule,
    // STEP 09 자세 측정 결과(검토·공개·비교)
    PostureResultsModule,
    ExerciseAnalysisModule,
    ExerciseClassificationModule,
    GaitAnalysisModule,
    LiveBusModule,
    LiveAnalysisModule,
    ConsultationsModule,
    TherapyNotesModule,
    // STEP 16 지식 문서 검색·근거 기반 답변
    KnowledgeModule,
    // STEP 17 LangGraph AI Copilot
    AgentModule,
    // STEP 18 기록 통계
    AnalyticsModule,
    ReportsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
  ],
})
export class AppModule {}
