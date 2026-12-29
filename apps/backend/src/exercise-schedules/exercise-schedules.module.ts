import { Module } from '@nestjs/common';
import { ExerciseSchedulesController } from './exercise-schedules.controller.js';
import { ExerciseSchedulesService } from './exercise-schedules.service.js';

@Module({ controllers: [ExerciseSchedulesController], providers: [ExerciseSchedulesService], exports: [ExerciseSchedulesService] })
export class ExerciseSchedulesModule {}
