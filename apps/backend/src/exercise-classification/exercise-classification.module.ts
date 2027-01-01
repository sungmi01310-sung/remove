import { Module } from '@nestjs/common';
import { AnalysisResultsModule } from '../analysis-results/analysis-results.module.js';
import { AiIntegrationModule } from '../integrations/ai/ai-integration.module.js';
import { ExerciseClassificationController } from './exercise-classification.controller.js';
import { ExerciseClassificationService } from './exercise-classification.service.js';

@Module({ imports: [AiIntegrationModule, AnalysisResultsModule], controllers: [ExerciseClassificationController], providers: [ExerciseClassificationService] })
export class ExerciseClassificationModule {}
