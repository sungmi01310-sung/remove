import { Module } from '@nestjs/common';
import { ExercisesModule } from '../exercises/exercises.module.js';
import { RehabPlanVersionService } from './rehab-plan-version.service.js';
import { RehabPlansController } from './rehab-plans.controller.js';
import { RehabPlansService } from './rehab-plans.service.js';
import { ScheduleSyncService } from './schedule-sync.service.js';

@Module({
  imports: [ExercisesModule],
  controllers: [RehabPlansController],
  providers: [RehabPlansService, RehabPlanVersionService, ScheduleSyncService],
  exports: [RehabPlansService, RehabPlanVersionService],
})
export class RehabPlansModule {}
