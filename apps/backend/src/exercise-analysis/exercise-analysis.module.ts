import { Module } from '@nestjs/common';
import { AnalysisResultsModule } from '../analysis-results/analysis-results.module.js';
import { ExerciseAnalysisController } from './exercise-analysis.controller.js';
import { ExerciseAnalysisService } from './exercise-analysis.service.js';

@Module({ imports: [AnalysisResultsModule], controllers: [ExerciseAnalysisController], providers: [ExerciseAnalysisService] })
export class ExerciseAnalysisModule {}
