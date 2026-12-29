import { Module } from '@nestjs/common';
import { ExerciseSessionsController } from './exercise-sessions.controller.js';
import { ExerciseSessionsService } from './exercise-sessions.service.js';

@Module({ controllers: [ExerciseSessionsController], providers: [ExerciseSessionsService] })
export class ExerciseSessionsModule {}
