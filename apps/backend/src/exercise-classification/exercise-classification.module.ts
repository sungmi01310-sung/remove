import { Module } from '@nestjs/common';
import { AiIntegrationModule } from '../integrations/ai/ai-integration.module.js';
import { ExerciseClassificationController } from './exercise-classification.controller.js';
import { ExerciseClassificationService } from './exercise-classification.service.js';

@Module({ imports: [AiIntegrationModule], controllers: [ExerciseClassificationController], providers: [ExerciseClassificationService] })
export class ExerciseClassificationModule {}
