import { Module } from '@nestjs/common';
import { ExerciseSchedulesModule } from '../exercise-schedules/exercise-schedules.module.js';
import { FeedbackModule } from '../feedback/feedback.module.js';
import { ProgressController } from './progress.controller.js';
import { ProgressService } from './progress.service.js';

@Module({ imports: [ExerciseSchedulesModule, FeedbackModule], controllers: [ProgressController], providers: [ProgressService] })
export class ProgressModule {}
