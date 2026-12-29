import { Module } from '@nestjs/common';
import { ExerciseAnalysisController } from './exercise-analysis.controller.js';
import { ExerciseAnalysisService } from './exercise-analysis.service.js';

@Module({ controllers: [ExerciseAnalysisController], providers: [ExerciseAnalysisService] })
export class ExerciseAnalysisModule {}
